#!/usr/bin/env bash
# 可选的一致快照备份;关闭时跳过,开启后失败必须阻断部署。
set -euo pipefail
umask 077
MODE="${1:-daily}"
# launch:内容迁移上线那次 Deploy 的部署前备份(ADR-079),不参加轮换,确认新版本稳定后由人删
case "$MODE" in daily|weekly|predeploy|launch) ;; *) echo '用法: backup.sh [daily|weekly|predeploy|launch]' >&2; exit 1 ;; esac
REMOTE_DIR="${ACTIWAVE_DIR:-/opt/actiwave}"
BACKUP_DIR="${BACKUP_DIR:-$REMOTE_DIR/backups}"
COMPOSE=(docker compose -f "$REMOTE_DIR/src/docker/docker-compose.prod.yml" --env-file "$REMOTE_DIR/.env")
if [[ -f "$REMOTE_DIR/backup.env" ]]; then source "$REMOTE_DIR/backup.env"; fi
# 可选心跳(推送式监控,如 Moonwell):只有每日备份上报,部署前/每周备份不报。
# backup.env 里的 BACKUP_PUSH_URL 为空就跳过;成功 GET 该地址,失败或备份被关掉时 GET 地址/fail?msg=原因。
# 地址算半个密钥:不进命令行参数(经 stdin 交给 curl -K -),不打印,curl 报错只留退出码;
# 心跳失败只记一行日志,不改变备份本身的退出码。
heartbeat() {
  local result=$1 reason=${2:-} url="${BACKUP_PUSH_URL:-}" rc=0
  local url_pattern='^https?://[^[:space:]"\\]+$'
  [[ "$MODE" == daily && -n "$url" ]] || return 0
  if [[ ! "$url" =~ $url_pattern ]]; then
    echo '心跳未上报:BACKUP_PUSH_URL 格式不对(须为 http(s):// 开头、不含空白/引号/反斜杠;值不打印)' >&2
    return 0
  fi
  url="${url%/}"
  if [[ "$result" == ok ]]; then
    printf 'url = "%s"\n' "$url" | curl -fs -m 10 --retry 3 -o /dev/null -K - 2>/dev/null || rc=$?
  else
    printf 'url = "%s/fail"\n' "$url" | curl -fs -m 10 --retry 3 -o /dev/null -K - --get --data-urlencode "msg=$reason" 2>/dev/null || rc=$?
  fi
  if (( rc == 0 )); then echo "心跳已上报: $result"; else echo "心跳上报失败(curl 退出码 $rc),不影响备份结果" >&2; fi
}
# 用户暂缓备份:默认不创建目录、不连接数据库、不复制文件。
# 重新启用须明确设置BACKUP_ENABLED=1;关闭备份不影响自动数据库迁移。
if [[ "${BACKUP_ENABLED:-0}" != 1 ]]; then
  echo '备份已暂缓,按配置跳过(未生成备份),不影响后续数据库迁移。'
  # 配了心跳却关了备份:如实报失败,免得监控以为每天都备份成功了。
  heartbeat fail 'backup disabled: BACKUP_ENABLED is not 1'
  exit 0
fi
helper_pid=''
backup_done=0
cleanup() {
  if [[ -n "$helper_pid" ]]; then
    mkdir -p "$STAGE"
    touch "$STAGE/dump.failed"
    kill "$helper_pid" 2>/dev/null || true
  fi
}
on_exit() {
  local status=$?
  cleanup
  if [[ "$backup_done" == 1 ]]; then heartbeat ok; else heartbeat fail "$MODE backup failed: exit $status"; fi
}
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
RUN_ID="$(date -u +%Y-%m-%dT%H-%M-%SZ)-$MODE-$$"
STAGE="$BACKUP_DIR/.partial/$RUN_ID"
RUNNER=("${COMPOSE[@]}" run --rm --no-deps -T --entrypoint node
  -v "$REMOTE_DIR/src/apps/server/scripts/backup-runner.mjs:/repo/apps/server/scripts/backup-runner.mjs:ro"
  -v "$BACKUP_DIR:/backup-work" -v "$REMOTE_DIR/.env:/backup-config/.env:ro"
  -e BACKUP_DIR=/backup-work -e STORAGE_DIR=/repo/var/storage
  -e BACKUP_CONFIG_FILE=/backup-config/.env -e BACKUP_RUN_ID="$RUN_ID"
  -e BACKUP_KEEP_DAILY="${BACKUP_KEEP_DAILY:-7}" -e BACKUP_KEEP_WEEKLY="${BACKUP_KEEP_WEEKLY:-4}"
  -e BACKUP_KEEP_PREDEPLOY="${BACKUP_KEEP_PREDEPLOY:-2}" server scripts/backup-runner.mjs)
"${RUNNER[@]}" create "$MODE" &
helper_pid=$!
for ((waits=0; waits<600; waits++)); do
  [[ -f "$STAGE/dump.snapshot" ]] && break
  kill -0 "$helper_pid" 2>/dev/null || { wait "$helper_pid"; exit 1; }
  sleep 0.2
done
[[ -f "$STAGE/dump.snapshot" ]] || { echo '备份协调器超时' >&2; exit 1; }
SNAPSHOT="$(cat "$STAGE/dump.snapshot")"
[[ "$SNAPSHOT" =~ ^[0-9A-Fa-f]+-[0-9A-Fa-f]+-[0-9]+$ ]] || { echo '非法数据库快照ID' >&2; exit 1; }
"${COMPOSE[@]}" exec -T postgres pg_dump -U actiwave -d actiwave --no-owner --no-privileges --snapshot="$SNAPSHOT" | gzip > "$STAGE/database.sql.gz.partial"
mv "$STAGE/database.sql.gz.partial" "$STAGE/database.sql.gz"
touch "$STAGE/dump.complete"
wait "$helper_pid"
helper_pid=''
offsite_fail() {
  "${RUNNER[@]}" offsite failed
  echo "$1" >&2
  exit 1
}
if [[ -n "${BACKUP_RCLONE_REMOTE:-}" && -n "${BACKUP_SSH_HOST:-}${BACKUP_SSH_PATH:-}" ]]; then
  offsite_fail '异机配置只能二选一:BACKUP_RCLONE_REMOTE 或 BACKUP_SSH_HOST/BACKUP_SSH_PATH'
fi
if [[ -n "${BACKUP_RCLONE_REMOTE:-}" ]]; then
  # 对象存储(如 Cloudflare R2):rclone 跑在官方容器里,宿主无需安装;凭据只在 root 管理的 rclone.conf。
  RCLONE_CONFIG_DIR="${BACKUP_RCLONE_CONFIG_DIR:-$REMOTE_DIR/rclone}"
  RCLONE_IMAGE="${BACKUP_RCLONE_IMAGE:-rclone/rclone:1.76}"
  [[ "$BACKUP_RCLONE_REMOTE" =~ ^[A-Za-z0-9_-]+:[A-Za-z0-9_./-]+$ && "$BACKUP_RCLONE_REMOTE" != *..* && "$BACKUP_RCLONE_REMOTE" != */ ]] || offsite_fail '非法对象存储配置:BACKUP_RCLONE_REMOTE 须形如 r2:桶名/目录'
  [[ -f "$RCLONE_CONFIG_DIR/rclone.conf" ]] || offsite_fail "缺少 $RCLONE_CONFIG_DIR/rclone.conf"
  RCLONE=(docker run --rm --network host -v "$BACKUP_DIR:/data:ro" -v "$RCLONE_CONFIG_DIR:/config/rclone:ro" "$RCLONE_IMAGE")
  EXCLUDES=(--exclude '.actiwave-backup-target' --exclude '.partial/**' --exclude '*.partial' --exclude 'status.json' --exclude 'restore-status.json')
  # 与 SSH 目的地同一约定:目标须为空或带本工具标记,防止 sync 删掉别人的数据。
  if listing="$("${RCLONE[@]}" lsf --max-depth 1 "$BACKUP_RCLONE_REMOTE" 2>/dev/null)" &&
    { grep -qx '.actiwave-backup-target' <<<"$listing" || [[ -z "$listing" ]]; } &&
    "${RCLONE[@]}" touch "$BACKUP_RCLONE_REMOTE/.actiwave-backup-target" &&
    # 先传对象池再同步快照,远端任何时刻出现的快照引用的内容都已存在;sync 默认传完才删。
    { [[ ! -d "$BACKUP_DIR/blobs" ]] || "${RCLONE[@]}" copy --checksum /data/blobs "$BACKUP_RCLONE_REMOTE/blobs" --exclude '*.partial'; } &&
    "${RCLONE[@]}" sync --checksum "${EXCLUDES[@]}" /data "$BACKUP_RCLONE_REMOTE"; then
    "${RUNNER[@]}" offsite ok
  else
    offsite_fail '对象存储复制失败(或目标非空且不是本工具目录),本地快照保留,部署必须停止'
  fi
elif [[ -n "${BACKUP_SSH_HOST:-}" && -n "${BACKUP_SSH_PATH:-}" ]]; then
  [[ "$BACKUP_SSH_HOST" =~ ^[A-Za-z0-9_@.-]+$ && "$BACKUP_SSH_PATH" =~ ^/[A-Za-z0-9_./-]+$ && "$BACKUP_SSH_PATH" != *..* && "$BACKUP_SSH_PATH" != / ]] || { echo '非法异机备份配置' >&2; exit 1; }
  if ssh -o BatchMode=yes "$BACKUP_SSH_HOST" "umask 077; mkdir -p '$BACKUP_SSH_PATH'; test -f '$BACKUP_SSH_PATH/.actiwave-backup-target' || test -z \"\$(ls -A '$BACKUP_SSH_PATH')\" || exit 1; touch '$BACKUP_SSH_PATH/.actiwave-backup-target'; chmod 700 '$BACKUP_SSH_PATH'" &&
    rsync -a --partial --delay-updates --delete-delay --exclude '.actiwave-backup-target' --exclude '.partial' --exclude 'status.json' --exclude 'restore-status.json' "$BACKUP_DIR/" "$BACKUP_SSH_HOST:$BACKUP_SSH_PATH/"; then
    "${RUNNER[@]}" offsite ok
  else
    "${RUNNER[@]}" offsite failed
    echo '异机复制失败,本地快照保留,部署必须停止' >&2
    exit 1
  fi
elif [[ -n "${BACKUP_SSH_HOST:-}${BACKUP_SSH_PATH:-}" ]]; then
  "${RUNNER[@]}" offsite failed
  echo '异机配置必须同时提供SSH主机与专用目录' >&2
  exit 1
else
  "${RUNNER[@]}" offsite unconfigured
  echo '异机目的地未配置;当前只有本机备份。'
fi
backup_done=1
echo "备份完成: $RUN_ID"
