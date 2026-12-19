# shellcheck shell=bash
# 切换、恢复、回滚共用的几段操作(ADR-079)。先引用 common.sh,再引用本文件;调用前设好 REC(这次上线的记录目录)。
# 每一段都按「上一次可能只做了一半」来写,可以重复执行。

copy_dir() { printf '%s/src\n' "$REC"; }
prev_dir() { printf '%s/previous/src\n' "$REC"; }
launch_ids() { record_get "$REC" migrations; }

# 把默认镜像标签指回上线前的镜像,把服务器源码目录换回上线前的那一份
restore_previous_tags_and_src() {
  local svc id ok=0
  for svc in "${APP_SERVICES[@]}"; do
    id=$(record_get "$REC" "previous_image_$svc")
    if [[ -z "$id" ]]; then warn "   记录里没有 $svc 上线前的镜像 id"; ok=1; continue; fi
    docker image tag "$id" "$(default_image_ref "$svc")" || { warn "   $svc 的镜像标签没能指回上线前"; ok=1; }
  done
  if [[ -f "$(prev_dir)/docker/docker-compose.prod.yml" ]]; then
    rsync -a --delete "$(prev_dir)/" "$LIVE_SRC/" || { warn "   源码目录没能换回上线前"; ok=1; }
  else
    warn "   记录里没有上线前的源码目录"; ok=1
  fi
  (( ok == 0 )) && say "   镜像标签和源码目录已换回上线前(${PREV_SHORT:-$(record_get "$REC" previous_commit | cut -c1-7)})"
  return $ok
}

# 停掉应用服务(四个各有镜像的,加上小秘书 worker;按编排标签找容器,不依赖哪一份编排文件);工具箱和数据库不动
stop_app_services() {
  local svc ids=()
  for svc in "${APP_SERVICES[@]}" "${EXTRA_SERVICES[@]}"; do
    local cid; cid=$(service_container "$svc" running)
    [[ -n "$cid" ]] && ids+=("$cid")
  done
  (( ${#ids[@]} == 0 )) && return 0
  docker stop -t 60 "${ids[@]}" >/dev/null
}

remove_migration_container() {
  docker rm -f "$MIGRATION_CONTAINER" >/dev/null 2>&1 || true
  if docker ps -aq --filter "name=^${MIGRATION_CONTAINER}$" | grep -q .; then
    warn "   迁移容器 $MIGRATION_CONTAINER 还在,删不掉"; return 1
  fi
}

# 本机直接探 server 的深度健康检查,不经过 nginx;第二个参数 opened 时还要求已开放
probe_server() {
  local limit=$1 want=${2:-up} deadline body
  deadline=$((SECONDS + limit))
  while (( SECONDS < deadline )); do
    if body=$(curl -sf -m 3 http://127.0.0.1:3001/api/health/deep 2>/dev/null); then
      [[ "$want" != opened || "$body" == *'"opened":true'* ]] && return 0
    fi
    sleep "$POLL_SEC"
  done
  return 1
}

# 用上线前那一版的镜像、编排文件和源码目录启动旧服务(那一版的编排文件里有哪些就起哪些)
start_previous_services() {
  local svcs
  mapfile -t svcs < <(run_services_of "$(prev_dir)")
  compose_in "$(prev_dir)" up -d --no-build --no-deps "${svcs[@]}" || return 1
  if probe_server "$LIMIT_SERVER"; then say "   旧版本的 server 已通过健康检查"; else warn "   旧版本的 server 在 ${LIMIT_SERVER} 秒内没有通过健康检查,请用状态命令再看"; return 1; fi
}

drop_keep_db() {
  local keep; keep=$(record_get "$REC" keep_db)
  [[ -z "$keep" ]] && return 0
  safe_ident "$keep" || { warn "   记录里的留底库名不对:$keep"; return 1; }
  if db_exists "$keep"; then
    terminate_sessions "$keep" && psql_in "$MAINT_DB" "drop database $keep" >/dev/null || { warn "   留底库 $keep 没删掉"; return 1; }
    say "   已删掉留底库 $keep"
  fi
}

# 库里还没有这次上线的完成记录:库没变过,把上线前那一版原样启动回来,删掉留底库
old_version_back() {
  local ok=0
  restore_previous_tags_and_src || ok=1
  start_previous_services || ok=1
  drop_keep_db || ok=1
  return $ok
}

# 一个事务里:断开两个库上的连接,业务库改名放到一边,留底库改回业务库的名字(连 postgres 库执行)
swap_databases() {
  local outcome=$1 keep swapped
  keep=$(record_get "$REC" keep_db)
  safe_ident "$keep" || { warn "   记录里没有可用的留底库名"; return 1; }
  db_exists "$keep" || { warn "   留底库 $keep 不在了,换不回去"; return 1; }
  swapped="${DB_NAME}_swapped_$(date -u +%Y%m%d%H%M%S)"
  record_set "$REC" swapped_db_pending "$swapped"
  psql_in "$MAINT_DB" "begin;
select count(pg_terminate_backend(pid)) from pg_stat_activity where datname in ('$DB_NAME', '$keep') and pid <> pg_backend_pid();
alter database $DB_NAME rename to $swapped;
alter database $keep rename to $DB_NAME;
commit;" >/dev/null || { warn "   换库没成功(两次改名要么都成、要么都不成)"; return 1; }
  record_set "$REC" swapped_db "$swapped"
  record_set "$REC" swapped_outcome "$outcome"
  record_set "$REC" swapped_at "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  record_set "$REC" keep_db_used "$keep"
  say "   已换库:转过的库改名为 $swapped 留着备查,留底库改回 $DB_NAME"
}

# 开放之前自动换回:停新服务,换库,用上线前那一版启动旧服务。自己失败时停在原地,不启动任何服务
swap_back() {
  local state
  state=$(launch_migration_state "$(launch_ids)") || { warn "   读不到完成记录,不敢换库:停在原地"; return 1; }
  if [[ "$state" == opened ]]; then warn "   库已经开放,不自动换回"; return 1; fi
  stop_app_services || { warn "   新服务没停下来:停在原地"; return 1; }
  remove_migration_container || return 1
  swap_databases before-open || return 1
  restore_previous_tags_and_src || return 1
  start_previous_services || return 1
}

# nginx 这一头:到 server 的健康检查、到网页服务(这页不调接口,未开放时也能渲染)
check_nginx() {
  curl -sf -m 5 -o /dev/null -H "Host: $DOMAIN" http://127.0.0.1/api/health || { warn "   nginx → server 不通"; return 1; }
  curl -sf -m 15 -o /dev/null -H "Host: $DOMAIN" http://127.0.0.1/privacy || { warn "   nginx → 网页服务不通"; return 1; }
  say "   nginx → server、nginx → 网页服务都通"
}

# agent、导出服务和小秘书 worker(这次上线的编排文件里有的):容器在运行、没有重启过、心跳是 since 之后写的并且状态是 want
workers_confirmed() {
  local since=$1 want=$2 svc cid st row
  for svc in $(worker_services_of "$(copy_dir)"); do
    cid=$(service_container "$svc" running)
    [[ -n "$cid" ]] || return 1
    st=$(docker inspect -f '{{.State.Running}} {{.RestartCount}}' "$cid" 2>/dev/null) || return 1
    [[ "$st" == "true 0" ]] || return 1
    row=$(psql_in "$DB_NAME" "select state from service_heartbeats where app = '$svc' and instance = '$svc' and seen_at > '$since'::timestamptz" 2>/dev/null) || return 1
    [[ "$row" == "$want" ]] || return 1
  done
}

wait_workers() {
  local since=$1 want=$2 limit=$3 deadline
  deadline=$((SECONDS + limit))
  while (( SECONDS < deadline )); do
    workers_confirmed "$since" "$want" && return 0
    sleep "$POLL_SEC"
  done
  return 1
}

# 启动新服务并确认,确认了才写开放标记。返回:0 已开放且都确认;10 开放之前没确认下来(调用方换回);
# 20 已经开放,但之后的确认没过(不自动回头);30 写标记之后读不到完成记录,判断不了
confirm_and_open() {
  local since state
  since=$(psql_in "$DB_NAME" "select clock_timestamp()::text") || { warn "   读不到数据库时间"; return 10; }
  step "启动新版本的 server 和网页服务(不带依赖,不动数据库容器)"
  compose_in "$(copy_dir)" up -d --no-build --no-deps server web || { warn "   新服务没启动起来"; return 10; }
  step "本机探 server 的深度健康检查(每 ${POLL_SEC} 秒,上限 ${LIMIT_SERVER} 秒)"
  probe_server "$LIMIT_SERVER" || { warn "   新版本的 server 在上限内没有通过"; return 10; }
  say "   server 通过"
  step "启动 agent、导出服务和小秘书 worker 并确认(在运行、没重启、这次启动之后的心跳、状态「等待开放」)"
  local workers
  mapfile -t workers < <(worker_services_of "$(copy_dir)")
  compose_in "$(copy_dir)" up -d --no-build --no-deps "${workers[@]}" || { warn "   ${workers[*]} 没启动起来"; return 10; }
  wait_workers "$since" waiting "$LIMIT_WORKERS" || { warn "   ${workers[*]} 在上限内没确认下来"; return 10; }
  say "   ${workers[*]} 都在等待开放"
  step "从 nginx 这一头验两段"
  check_nginx || return 10
  [[ -n "${REC:-}" ]] && set_phase "$REC" opening
  step "写开放标记"
  compose_in "$(copy_dir)" run --rm --no-deps -T server node scripts/content-migrate.mjs open || warn "   写开放标记的命令报错,查一下库里写上没有"
  state=$(launch_migration_state "$(launch_ids)") || { warn "   读不到完成记录"; return 30; }
  case "$state" in
    opened) ;;
    completed) warn "   开放标记没写上"; return 10 ;;
    *) warn "   库里没有这次上线的完成记录"; return 30 ;;
  esac
  return 0
}

# 开放之后:等 server 和各个 worker 都报已开放,再经过 nginx 读一个真实的接口
verify_opened() {
  local since=$1 deadline ok=0
  step "等 server、agent、导出服务、小秘书 worker 都报「已开放」(上限 ${LIMIT_OPENED} 秒)"
  probe_server "$LIMIT_OPENED" opened || { warn "   server 没报已开放"; ok=1; }
  wait_workers "$since" open "$LIMIT_OPENED" || { warn "   $(worker_services_of "$(copy_dir)" | tr '\n' ' ')里有没报已开放的"; ok=1; }
  (( ok == 0 )) || return 1
  step "经过 nginx 读一个真实的接口"
  deadline=$((SECONDS + 15))
  until curl -sf -m 10 -o /dev/null -H "Host: $DOMAIN" "http://127.0.0.1/api/works?limit=1"; do
    (( SECONDS < deadline )) || { warn "   /api/works 读不通"; return 1; }
    sleep "$POLL_SEC"
  done
  say "   已开放,四个服务都在接活"
}

# 上线成功收场:删掉指向上线前镜像的回滚标签(按镜像 id 打的上线专用标签留着),存「正在运行的这一版」
finish_successful_launch() {
  local svc commit
  commit=$(record_get "$REC" commit)
  for svc in "${APP_SERVICES[@]}"; do docker image rm "actiwave-rollback/$svc:previous" >/dev/null 2>&1 || true; done
  save_running_version "$(copy_dir)" "$commit"
  printf '%s\n' "$commit" >"$ACTIWAVE_DIR/RELEASE_COMMIT"
}
