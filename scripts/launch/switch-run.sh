#!/usr/bin/env bash
# 上线切换里从停服开始的那一段(ADR-079)。由 switch.sh 用 systemd-run 作为独立的系统任务启动,从这次上线的源码副本运行:
#   switch-run.sh <上线记录目录>
# SSH 断开、Deploy 作业取消或超时都不打断它;输出写进记录里的 switch.log,结束时把退出码写进 result。
#
# 顺序:拿切换锁 → 停 server 和小秘书 worker → 再等在途生成 → 停 agent、导出服务 → 确认库上没有别的连接 → 留底(整库复制)
#   → 迁移任务(一个事务:转换、校验、改列名、完成记录)→ 启动新服务并确认 → nginx 两段 → 写开放标记
#   → 等四个服务(server、agent、导出服务、小秘书 worker)报已开放 → 经 nginx 读真实接口 → 删回滚标签、存「正在运行的这一版」。
# 出问题时按所在阶段收场(收到终止信号也一样,等正在执行的那条命令返回之后才开始):
#   停服之前:把镜像标签和源码目录换回上线前,清掉记号。
#   停服之后、迁移提交之前:先确认迁移容器已经退出、断开业务库上其余连接,再读完成记录;
#     没有记录 → 把旧服务原样启动回来,删掉留底库;有记录 → 按下一条换回。
#   迁移提交之后、开放之前:自动换回(停新服务,一个事务里两次改库名,用上线前那一版启动旧服务);换回自己失败就停在原地。
#   开放之后:不动数据库,报失败并写明状态,由人决定修好重发还是用回滚脚本。
set -uo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=common.sh
source "$HERE/common.sh"
# shellcheck source=steps.sh
source "$HERE/steps.sh"

REC=${1:?用法:switch-run.sh <上线记录目录>}
[[ -f "$REC/record" ]] || { warn "不是上线记录:$REC"; exit 2; }
NAME=$(basename "$REC")
PREV_SHORT=$(record_get "$REC" previous_commit | cut -c1-7)
PHASE=prestop
FINISHED=false

finish() {
  local rc=$1 outcome=$2
  FINISHED=true
  record_set "$REC" outcome "$outcome"
  record_set "$REC" finished_at "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  step "切换结束:$outcome"
  printf '%s\n' "$rc" >"$REC/result"
  exit "$rc"
}

# 停服之前、或者停服之后库还没动过:旧服务原样启动回来
abort_before_migration() {
  local why=$1
  step "收场:$why"
  if [[ "$PHASE" == prestop ]]; then
    restore_previous_tags_and_src
    clear_marker "$REC"
    set_phase "$REC" stopped-before-stop
    finish 1 "停服之前就停下了:$why;镜像标签和源码目录已换回上线前,网站没受影响"
  fi
  migration_failed "$why"
}

# 停服之后、迁移提交之前出问题:先确认迁移停了、断开连接,再读完成记录
migration_failed() {
  local why=$1 state
  step "收场(停服之后、开放之前):$why;先确认迁移停了,再看库有没有转过"
  remove_migration_container || { set_phase "$REC" stuck; finish 1 "$why;迁移容器删不掉,停在原地,网站不可用:按运维文档处理"; }
  terminate_sessions "$DB_NAME" || true
  if ! state=$(launch_migration_state "$(launch_ids)"); then
    set_phase "$REC" stuck
    finish 1 "$why;读不到完成记录,判断不了库有没有转过:停在原地,网站不可用,用 actiwave-launch recover 处理"
  fi
  if [[ "$state" == none ]]; then
    set_phase "$REC" restoring-old
    if old_version_back; then
      clear_marker "$REC"
      set_phase "$REC" restored-old
      finish 1 "$why;库没有动过,旧服务已恢复,留底库已删"
    fi
    set_phase "$REC" stuck
    finish 1 "$why;库没有动过,但旧服务没有完整恢复:用 actiwave-launch status 查看,再跑 actiwave-launch recover"
  fi
  PHASE=committed
  swap_back_and_finish "$why(迁移已经提交)"
}

swap_back_and_finish() {
  local why=$1
  step "自动换回(还没开放,没有人在新版本上写过东西):$why"
  set_phase "$REC" swapping-back
  if swap_back; then
    clear_marker "$REC"
    set_phase "$REC" swapped-back
    finish 1 "$why;已自动换回上线前的版本和留底库,被换下的库 $(record_get "$REC" swapped_db) 留着备查"
  fi
  set_phase "$REC" swap-back-failed
  finish 1 "$why;自动换回没有成功,停在原地,网站不可用:用 actiwave-launch status 查看,按运维文档处理"
}

abort() {
  local why=$1
  trap '' TERM HUP INT
  [[ "$FINISHED" == true ]] && exit 1
  case "$PHASE" in
    prestop|stopping) abort_before_migration "$why" ;;
    migrating) migration_failed "$why" ;;
    committed) swap_back_and_finish "$why" ;;
    opened) finish 1 "$why;库已经开放,脚本不动数据库:由人决定在新版本上修好重发,还是用 actiwave-launch rollback" ;;
  esac
}
trap 'abort "收到终止信号"' TERM HUP INT

step "切换开始(上线记录 $NAME;上线前那一版 $PREV_SHORT,要上线 $(record_get "$REC" commit | cut -c1-7))"
exec 8>>"$SWITCH_LOCK"
if ! flock -n 8; then
  # 部署开头的检查本来就拦着这种情况;万一撞上,另一次切换在动镜像和源码目录,这里什么都不碰
  clear_marker "$REC"
  set_phase "$REC" stopped-before-stop
  finish 1 "另一次切换还在跑,这次什么都没做"
fi
set_phase "$REC" stopping-server

for svc in "${APP_SERVICES[@]}" "${EXTRA_SERVICES[@]}"; do record_set "$REC" "old_container_$svc" "$(service_container "$svc")"; done

PHASE=stopping
# 小秘书 worker 和 server 一起停:它不停的话还会接着跑对话、发起新的模型调用,在途的生成等不完。
# 它停的时候正在跑的轮次走完当前这一步就回到队列,上线开放之后新版本接着跑(ADR-090)
step "停 server 和小秘书 worker(不再有新的生成任务进来)"
mapfile -t FIRST_STOP < <(run_services_of "$(copy_dir)" | grep -vxE 'web|agent|builder')
compose_in "$(copy_dir)" stop "${FIRST_STOP[@]}" || abort "${FIRST_STOP[*]} 没停下来"
step "再等一次在途的生成(上限 ${LIMIT_IN_FLIGHT} 秒)"
compose_in "$(copy_dir)" run --rm --no-deps -T server node scripts/content-migrate.mjs wait-in-flight "$LIMIT_IN_FLIGHT" \
  || abort "在途的生成在上限内没有结束"
step "停 agent 和导出服务(网页服务不连数据库,先不停;工具箱不动)"
set_phase "$REC" stopping-workers
compose_in "$(copy_dir)" stop agent builder || abort "agent / 导出服务没停下来"

step "确认业务库上没有别的连接(隔 2 秒连查 4 次,同一个连接出现两次以上才算)"
seen=""
for i in 1 2 3 4; do
  pids=$(psql_in "$MAINT_DB" "select pid from pg_stat_activity where datname = '$DB_NAME' and backend_type = 'client backend' and pid <> pg_backend_pid()") \
    || abort "查不了数据库上的连接"
  for pid in $pids; do
    if grep -qx "$pid" <<<"$seen"; then
      abort "业务库上还有别的连接(没停干净的服务或者正在跑的备份):$(psql_in "$MAINT_DB" "select coalesce(application_name, '') || ' ' || coalesce(client_addr::text, 'local') from pg_stat_activity where pid = $pid" | tr '\n' ' ')"
    fi
  done
  seen+=$'\n'"$pids"
  (( i < 4 )) && sleep 2
done
say "   没有"

IDS=$(launch_ids)
LAST_ID=${IDS##* }
KEEP="${DB_NAME}_keep_${LAST_ID//-/_}_$(date -u +%Y%m%d%H%M%S)"
safe_ident "$KEEP" || abort "留底库名不合规:$KEEP"
record_set "$REC" keep_db "$KEEP"
set_phase "$REC" keep-db
step "留底:把业务库整库复制成 $KEEP(停服那一刻的数据)"
psql_in "$MAINT_DB" "create database $KEEP template $DB_NAME" >/dev/null || abort "留底没成功"
psql_in "$MAINT_DB" "select format('alter database %I set %I = %L', '$KEEP', split_part(c, '=', 1), substr(c, strpos(c, '=') + 1)) from pg_db_role_setting s
  join pg_database d on d.oid = s.setdatabase, unnest(s.setconfig) c where d.datname = '$DB_NAME' and s.setrole = 0" |
  while IFS= read -r stmt; do
    if [[ -n "$stmt" ]]; then psql_in "$MAINT_DB" "$stmt" >/dev/null || exit 1; fi
  done ||
  abort "库一级的参数没能补到留底库上"

PHASE=migrating
set_phase "$REC" migrating
step "迁移任务(一个事务:转换、全量严格校验、改列名、写完成记录)"
compose_in "$(copy_dir)" run --rm --no-deps -T --name "$MIGRATION_CONTAINER" server node scripts/content-migrate.mjs run \
  || abort "迁移任务没通过"
STATE=$(launch_migration_state "$IDS") || abort "迁移之后读不到完成记录"
[[ "$STATE" == completed ]] || abort "迁移任务说成功了,库里却没有这次的完成记录"
PHASE=committed
set_phase "$REC" migrated
say "   迁移已提交(还没开放)"

set_phase "$REC" confirming
SINCE=$(psql_in "$DB_NAME" "select clock_timestamp()::text") || abort "读不到数据库时间"
confirm_and_open
rc=$?
case "$rc" in
  0) ;;
  10) abort "开放之前新服务没确认下来" ;;
  *) set_phase "$REC" stuck; finish 1 "写开放标记之后读不到完成记录:停在原地,用 actiwave-launch status 查看" ;;
esac
PHASE=opened
record_set "$REC" opened_at "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
clear_marker "$REC"
set_phase "$REC" opened

verify_opened "$SINCE"
verified=$?
# 已经开放:不管之后的确认过没过,正在跑的都是新版本,回滚标签都不能再留
step "收尾:删掉指向上线前镜像的回滚标签,存「正在运行的这一版」"
finish_successful_launch
if (( verified != 0 )); then
  set_phase "$REC" opened-unconfirmed
  finish 1 "已经开放,但之后的确认没过:脚本不动数据库,由人决定修好重发还是用 actiwave-launch rollback"
fi
set_phase "$REC" done
finish 0 "上线完成:已开放,四个服务都在接活"
