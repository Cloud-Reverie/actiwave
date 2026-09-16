#!/usr/bin/env bash
#
# 凌波 ActiWave 数据库备份(上线简版,ADR-041):
#   服务器上执行;每日一份固定文件名(永远只留最新 1 份)+ 部署前快照(只留 1 份)。
#   真实上线后升级为规范流程(多份滚动/异地/对象存储),见
#   memory/research/launch-hardening-plan-2026-09.md 与 scaling-service-division 阶段 1。
#
# 用法(服务器 crontab,每日 03:30):
#   30 3 * * * root /opt/actiwave/src/scripts/backup.sh daily >> /var/log/actiwave-backup.log 2>&1
# 手动/部署前快照(固定另一文件名,同样只留 1 份):
#   /opt/actiwave/src/scripts/backup.sh predeploy
#
set -euo pipefail

MODE="${1:-daily}"
REMOTE_DIR="/opt/actiwave"
BACKUP_DIR="$REMOTE_DIR/backups"
COMPOSE="docker compose -f $REMOTE_DIR/src/docker/docker-compose.prod.yml --env-file $REMOTE_DIR/.env"

mkdir -p "$BACKUP_DIR"
umask 077  # 备份含全部业务数据,权限收紧

case "$MODE" in
  daily)     OUT="$BACKUP_DIR/db-latest.sql.gz" ;;
  predeploy) OUT="$BACKUP_DIR/db-predeploy.sql.gz" ;;
  *) echo "用法: $0 [daily|predeploy]"; exit 1 ;;
esac

TMP="$OUT.partial"
# pg_dump 走容器内本地连接(免密);失败即退出,不留半个文件被误当可用备份
if $COMPOSE exec -T postgres pg_dump -U actiwave actiwave | gzip > "$TMP"; then
  mv "$TMP" "$OUT"
  echo "$(date -Is) $MODE → $OUT ($(du -h "$OUT" | cut -f1))"
else
  rm -f "$TMP"
  echo "$(date -Is) $MODE 备份失败!" >&2
  exit 1
fi
