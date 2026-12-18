#!/usr/bin/env bash
# 部署的切换段(ADR-079):装在服务器上的部署脚本同步源码、加载镜像之后转交到这里;手动部署(scripts/deploy.sh)带 --manual 调同一段。
#   switch.sh <commit>          Deploy 用:库里没有内容迁移待跑时走平常的切换;有待跑的就走上线流程
#   switch.sh --manual          手动部署用:只走平常的切换,有内容迁移待跑就拒绝(上线只走 Deploy)
#
# 平常的切换:部署前备份 → SQL 迁移 → seed → 重建容器 → 源站验证。
# 上线流程,停服之前都在前台跑(这一段被打断是安全的,装在服务器上的部署脚本退出时把镜像标签和源码目录恢复成正在运行的那一版):
#   部署前备份(上线这份不参加轮换)→ SQL 迁移(只增不删)→ seed → 迁移记录核对 → 只读试转 → 等在途生成结束
#   → 建这次上线的记录(源码副本 + 上线前那一版 + 「切换没有收场」记号)→ 核对「正在运行的这一版」和四个正在运行的镜像
#   → 给正在运行的镜像打上这次上线专用的标签 → 磁盘空间
# 从停服开始交给一个独立的系统任务(switch-run.sh,从这次上线的源码副本运行),SSH 断开、作业取消都不打断它;
# 这里只跟着看它的日志和状态,最后取结果。
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=common.sh
source "$HERE/common.sh"
SRC=$(cd "$HERE/../.." && pwd)
# 收到终止、挂断信号时等正在执行的那条命令返回再退出(只设退出清理的话,bash 收到信号立刻开始清理,
# 而子命令还在跑;退出后装在服务器上的部署脚本还要接着恢复镜像标签和源码目录)
trap 'exit 143' TERM
trap 'exit 129' HUP
trap 'exit 130' INT

MANUAL=false
COMMIT=""
for arg in "$@"; do
  case "$arg" in
    --manual) MANUAL=true ;;
    *) [[ "$arg" =~ ^[0-9a-f]{7,40}$ ]] || { warn "不认识的参数:$arg"; exit 2; }; COMMIT=$arg ;;
  esac
done
[[ "$MANUAL" == true || -n "$COMMIT" ]] || { warn "用法:switch.sh <commit> | switch.sh --manual"; exit 2; }
RESTORE_FILE="${ACTIWAVE_RESTORE_FILE:-}"

run_server() { compose_in "$SRC" run --rm --no-deps -T server "$@"; }

step "看库里的内容迁移(这版源码认识的 vs 库里完成的)"
PRE_GATE=$(gate_of "$SRC") || { warn "查不了库,停在这里;什么都没动"; exit 6; }
say "   $PRE_GATE"
case "$PRE_GATE" in
  open) ;;
  pending)
    if [[ "$MANUAL" == true ]]; then warn "有内容迁移待跑:上线只走 Deploy(GitHub Actions),手动部署不做。这次什么都没动"; exit 6; fi ;;
  sealed) warn "库里的内容迁移已完成但还没有开放:先用 actiwave-launch status 看清楚,按运维文档处理(多半是先跑 actiwave-launch recover)。这次什么都没动"; exit 6 ;;
  *) warn "库里有这版代码不认识的内容迁移(库比代码新):不部署。这次什么都没动"; exit 6 ;;
esac

BACKUP_MODE=predeploy
[[ "$PRE_GATE" == pending ]] && BACKUP_MODE=launch
step "部署前备份($BACKUP_MODE)"
"$SRC/scripts/backup.sh" "$BACKUP_MODE"

step "SQL 迁移(只增不删;待跑的内容迁移留到停服之后)"
run_server node scripts/migrate.mjs --sql-only
step "seed"
run_server node scripts/seed.mjs

GATE=$(run_server node scripts/content-migrate.mjs gate | tail -n 1)
[[ "$GATE" == "$PRE_GATE" ]] || { warn "闸门状态前后对不上(开头 $PRE_GATE,SQL 迁移之后 $GATE),停在这里"; exit 6; }

if [[ "$GATE" == open ]]; then
  [[ -n "$RESTORE_FILE" ]] && rm -f "$RESTORE_FILE"   # 从这里起重建容器,退出时不再恢复
  step "切换服务"
  compose_in "$SRC" up -d --no-build --wait
  step "验证"
  curl -sf -H "Host: $DOMAIN" http://127.0.0.1/api/health/deep >/dev/null
  say "   源站 80 OK(deep)"
  exit 0
fi

# ---------------- 上线流程(有内容迁移待跑) ----------------
[[ -n "$RESTORE_FILE" && -f "$RESTORE_FILE" ]] || { warn "上线只能经装在服务器上的部署脚本(它负责退出时的恢复)"; exit 6; }
KNOWN=$(known_migrations "$SRC")
COMPLETED=$(completed_migrations)
PENDING=""
for id in $KNOWN; do grep -q "^$id|" <<<"$COMPLETED" || PENDING+="${PENDING:+ }$id"; done

step "核对 SQL 迁移记录(行数要等于迁移日志的条数,P-42)"
run_server node scripts/content-migrate.mjs journal
step "只读试转(在只读事务里转换并严格校验,不写库)"
run_server node scripts/content-migrate.mjs dry-run
step "等在途的生成结束(上限 ${LIMIT_IN_FLIGHT} 秒)"
run_server node scripts/content-migrate.mjs wait-in-flight "$LIMIT_IN_FLIGHT"

step "核对「正在运行的这一版」和四个正在运行的镜像"
PREV=$(cat "$RUNNING_POINTER" 2>/dev/null || true)
[[ -n "$PREV" && -f "$PREV/COMMIT" && -f "$PREV/src/docker/docker-compose.prod.yml" ]] || {
  warn "没有「正在运行的这一版」(或它不完整):重装部署命令之后要先成功做一次平常的 Deploy,并且它是上线前的最后一次部署。没停服"; exit 6; }
PREV_COMMIT=$(cat "$PREV/COMMIT")
PREV_SHORT=${PREV_COMMIT:0:7}
declare -A PREV_IMAGE
for svc in "${APP_SERVICES[@]}"; do
  cid=$(service_container "$svc" running)
  [[ -n "$cid" ]] || { warn "$svc 没在运行。没停服"; exit 6; }
  running=$(docker inspect -f '{{.Image}}' "$cid")
  tagged=$(image_id "actiwave-prod-$svc:$PREV_SHORT") || tagged=""
  [[ -n "$tagged" && "$running" == "$tagged" ]] || {
    warn "$svc 正在运行的镜像不是「正在运行的这一版」($PREV_SHORT)构建的:上线前最后一次部署要是一次成功的平常 Deploy。没停服"; exit 6; }
  PREV_IMAGE[$svc]=$running
done
say "   上线前那一版:$PREV_SHORT,四个服务的镜像都对得上"

step "检查数据库的库一级设置"
DB_ACL=$(psql_in "$MAINT_DB" "select coalesce(array_length(datacl, 1), 0) from pg_database where datname = '$DB_NAME'")
[[ "$DB_ACL" == 0 ]] || { warn "业务库上有库一级的授权,整库复制不带它们,脚本也不补:按运维文档处理后再上线。没停服"; exit 6; }

# ---- 建这次上线的记录 ----
NAME="$(date -u +%Y%m%dT%H%M%SZ)-${COMMIT:0:7}"
LAST=$(latest_record)
if [[ -n "$LAST" && ( "$NAME" == "$LAST" || "$(printf '%s\n%s\n' "$LAST" "$NAME" | LC_ALL=C sort | tail -n 1)" != "$NAME" ) ]]; then
  warn "这次上线记录的名字 $NAME 排不到已有的 $LAST 后面(服务器时间不对?),不开始。没停服"; exit 6
fi
step "建上线记录 $NAME(源码副本、上线前那一版、「切换没有收场」记号)"
install -d -m 700 "$LAUNCHES_DIR"
find "$LAUNCHES_DIR" -mindepth 1 -maxdepth 1 -name '.tmp-*' -exec rm -rf {} +
TMP="$LAUNCHES_DIR/.tmp-$NAME"
mkdir -m 700 "$TMP"
cp -a "$SRC" "$TMP/src"
mkdir "$TMP/previous"
cp -a "$PREV/src" "$TMP/previous/src"
cp "$PREV/COMMIT" "$TMP/previous/COMMIT"
{
  printf 'name=%s\n' "$NAME"
  printf 'started_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf 'commit=%s\n' "$COMMIT"
  printf 'migrations=%s\n' "$PENDING"
  printf 'previous_commit=%s\n' "$PREV_COMMIT"
  for svc in "${APP_SERVICES[@]}"; do printf 'previous_image_%s=%s\n' "$svc" "${PREV_IMAGE[$svc]}"; done
  printf 'prelaunch_tag=%s\n' "$NAME"
} >"$TMP/record"
printf 'created\n' >"$TMP/phase"
: >"$TMP/$MARKER_NAME"
mv "$TMP" "$LAUNCHES_DIR/$NAME"
REC="$LAUNCHES_DIR/$NAME"
say "   上线记录:$REC"

HANDED_OVER=false
on_prestop_exit() {
  local rc=$?
  if [[ "$HANDED_OVER" == false ]]; then
    set_phase "$REC" stopped-before-stop 2>/dev/null || true
    record_set "$REC" outcome "停服之前就停下了,什么都没动(退出码 $rc)" 2>/dev/null || true
    clear_marker "$REC"
  fi
}
trap on_prestop_exit EXIT
set_phase "$REC" checks

step "给正在运行的镜像打上这次上线专用的标签"
for svc in "${APP_SERVICES[@]}"; do
  docker image tag "${PREV_IMAGE[$svc]}" "actiwave-prelaunch/$svc:$NAME"
done

step "磁盘空间(留底是整库的一份复制,迁移还要重写分镜和快照)"
DB_BYTES=$(psql_in "$MAINT_DB" "select pg_database_size('$DB_NAME')")
DOCKER_ROOT=$(docker info -f '{{.DockerRootDir}}')
FREE_BYTES=$(df -B1 --output=avail "$DOCKER_ROOT" | tail -n 1 | tr -d ' ')
NEED_BYTES=$(( DB_BYTES * 3 ))
MIN_BYTES="${ACTIWAVE_LAUNCH_MIN_FREE_BYTES:-2147483648}"
(( NEED_BYTES > MIN_BYTES )) || NEED_BYTES=$MIN_BYTES
say "   库 $((DB_BYTES / 1048576)) MiB,剩余 $((FREE_BYTES / 1048576)) MiB,至少要 $((NEED_BYTES / 1048576)) MiB"
(( FREE_BYTES >= NEED_BYTES )) || { warn "磁盘剩余空间不够(P-48)。没停服"; exit 6; }

# ---------------- 从停服开始交给独立的系统任务 ----------------
UNIT="actiwave-switch-$NAME"
set_phase "$REC" handed-over
record_set "$REC" unit "$UNIT"
# 从这里起退出时的恢复归系统任务管:先把恢复的记号交出去,任务没起来再收回
mv -f "$RESTORE_FILE" "$RESTORE_FILE.handed-over"
SETENV=()
for var in ACTIWAVE_PATH_PREFIX ACTIWAVE_DIR ACTIWAVE_DB_NAME ACTIWAVE_MAINT_DB ACTIWAVE_LIMIT_IN_FLIGHT ACTIWAVE_LIMIT_SERVER \
  ACTIWAVE_LIMIT_WORKERS ACTIWAVE_LIMIT_OPENED ACTIWAVE_POLL_SEC; do
  [[ -n "${!var:-}" ]] && SETENV+=("--setenv=$var=${!var}")
done
step "切换交给系统任务 $UNIT(日志 $REC/switch.log)"
if ! systemd-run --unit="$UNIT" --collect --quiet \
  -p TimeoutStopSec=900 -p KillMode=mixed -p WorkingDirectory="$REC/src" \
  -p StandardOutput="append:$REC/switch.log" -p StandardError="append:$REC/switch.log" \
  "${SETENV[@]}" /usr/bin/env bash "$REC/src/scripts/launch/switch-run.sh" "$REC"; then
  mv -f "$RESTORE_FILE.handed-over" "$RESTORE_FILE"
  warn "系统任务没启动起来。没停服"
  exit 6
fi
HANDED_OVER=true
trap - EXIT

# 跟日志,同时看任务还在不在;SSH 断开、作业取消时这里直接退出,切换照常跑完
offset=0
quiet_since=$SECONDS
while :; do
  size=$(stat -c %s "$REC/switch.log" 2>/dev/null || echo 0)
  if (( size > offset )); then
    # 先截到量好的长度再跳过已经打印的:反过来写时 head 读够就关管道,日志恰好又长了的话 tail 写不进去报错,
    # pipefail 加 set -e 让这里提前退出(切换照常跑完,但 Deploy 作业看起来失败了;CI 偶发,P-135)
    head -c "$size" "$REC/switch.log" | tail -c +"$((offset + 1))"
    offset=$size
    quiet_since=$SECONDS
  fi
  state=$(systemctl show -p ActiveState --value "$UNIT" 2>/dev/null || true)
  case "$state" in active|activating|deactivating|reloading) ;; *) break ;; esac
  if (( SECONDS - quiet_since >= 30 )); then
    say "   ……切换还在进行(阶段:$(cat "$REC/phase" 2>/dev/null))"
    quiet_since=$SECONDS
  fi
  sleep 2
done
size=$(stat -c %s "$REC/switch.log" 2>/dev/null || echo 0)
(( size > offset )) && tail -c +"$((offset + 1))" "$REC/switch.log"
RESULT=$(cat "$REC/result" 2>/dev/null || true)
if [[ ! "$RESULT" =~ ^[0-9]+$ ]]; then
  warn "切换任务已经不在了,没有写下结果;停在:$(cat "$REC/phase" 2>/dev/null)。在服务器上用 actiwave-launch status 查看,必要时 actiwave-launch recover"
  exit 7
fi
exit "$RESULT"
