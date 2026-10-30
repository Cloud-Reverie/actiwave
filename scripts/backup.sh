#!/usr/bin/env bash
# 一致数据库快照 + 不可变文件增量池 + 受控密钥副本;失败必须阻断部署。
set -euo pipefail
umask 077
MODE="${1:-daily}"
case "$MODE" in daily|weekly|predeploy) ;; *) echo '用法: backup.sh [daily|weekly|predeploy]' >&2; exit 1 ;; esac
REMOTE_DIR="${ACTIWAVE_DIR:-/opt/actiwave}"
BACKUP_DIR="${BACKUP_DIR:-$REMOTE_DIR/backups}"
COMPOSE=(docker compose -f "$REMOTE_DIR/src/docker/docker-compose.prod.yml" --env-file "$REMOTE_DIR/.env")
if [[ -f "$REMOTE_DIR/backup.env" ]]; then source "$REMOTE_DIR/backup.env"; fi
# 用户暂缓备份:默认不创建目录、不连接数据库、不复制文件。
# 重新启用须明确设置BACKUP_ENABLED=1;跳过备份不能被当作迁移前备份成功。
if [[ "${BACKUP_ENABLED:-0}" != 1 ]]; then
  if [[ "$MODE" == predeploy ]]; then
    echo '备份已暂缓,自动迁移停止;恢复备份后再部署。' >&2
    exit 78
  fi
  echo '备份已暂缓,未执行数据库或文件备份。'
  exit 0
fi
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
RUN_ID="$(date -u +%Y-%m-%dT%H-%M-%SZ)-$MODE-$$"
STAGE="$BACKUP_DIR/.partial/$RUN_ID"
RUNNER=("${COMPOSE[@]}" run --rm --no-deps -T --entrypoint node
  -v "$REMOTE_DIR/src/apps/server/scripts/backup-runner.mjs:/repo/apps/server/scripts/backup-runner.mjs:ro"
  -v "$BACKUP_DIR:/backup-work" -v "$REMOTE_DIR/.env:/backup-config/.env:ro"
  -e BACKUP_DIR=/backup-work -e STORAGE_DIR=/repo/var/storage
  -e BACKUP_CONFIG_FILE=/backup-config/.env -e BACKUP_RUN_ID="$RUN_ID" server scripts/backup-runner.mjs)
helper_pid=''
cleanup() {
  if [[ -n "$helper_pid" ]]; then
    mkdir -p "$STAGE"
    touch "$STAGE/dump.failed"
    kill "$helper_pid" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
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
if [[ -n "${BACKUP_SSH_HOST:-}" && -n "${BACKUP_SSH_PATH:-}" ]]; then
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
echo "备份完成: $RUN_ID"
