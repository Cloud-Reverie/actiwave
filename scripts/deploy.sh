#!/usr/bin/env bash
#
# 凌波部署脚本:rsync 源码 → 服务器构建镜像 → compose up → 迁移/seed
#   → nginx 配置 → 健康验证(Host 头,不依赖 DNS)
#
# 用法: ./scripts/deploy.sh          (默认 root@198.44.55.217)
#       DEPLOY_HOST=root@x.x.x.x ./scripts/deploy.sh
#
set -euo pipefail

HOST="${DEPLOY_HOST:-root@198.44.55.217}"
REMOTE_DIR="/opt/actiwave"
DOMAIN="actiwave.ai"
COMPOSE="docker compose -f docker/docker-compose.prod.yml --env-file $REMOTE_DIR/.env"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "== 1/6 同步源码 → $HOST:$REMOTE_DIR/src"
ssh "$HOST" "mkdir -p $REMOTE_DIR"
rsync -az --delete \
  --exclude node_modules --exclude .git --exclude dist --exclude .next \
  --exclude .turbo --exclude tmp --exclude coverage \
  ./ "$HOST:$REMOTE_DIR/src/"

echo "== 2/6 确保服务器 .env(首次生成随机密钥)"
ssh "$HOST" "test -f $REMOTE_DIR/.env || (umask 077; printf 'PGPASSWORD=%s\nJWT_SECRET=%s\nSEED_ADMIN_PASSWORD=%s\nJWT_EXPIRES_IN=7d\n' \"\$(openssl rand -hex 16)\" \"\$(openssl rand -hex 32)\" \"\$(openssl rand -hex 8)\" > $REMOTE_DIR/.env; echo '   已生成 .env(随机 PGPASSWORD / JWT_SECRET / SEED_ADMIN_PASSWORD)')"

echo "== 3/6 服务器构建镜像"
ssh "$HOST" "cd $REMOTE_DIR/src && $COMPOSE build"

echo "== 4/6 数据库迁移 + seed(先于服务启动;幂等)"
ssh "$HOST" "cd $REMOTE_DIR/src && $COMPOSE run --rm server node scripts/migrate.mjs && $COMPOSE run --rm server node scripts/seed.mjs"

echo "== 4.5/6 启动服务"
ssh "$HOST" "cd $REMOTE_DIR/src && $COMPOSE up -d"

echo "== 5/6 nginx 配置 + 重载 + 验证"
ssh "$HOST" "cp $REMOTE_DIR/src/scripts/nginx-actiwave.conf /etc/nginx/sites-available/actiwave.conf && ln -sf /etc/nginx/sites-available/actiwave.conf /etc/nginx/sites-enabled/actiwave.conf && nginx -t >/dev/null && systemctl reload nginx && echo '   nginx 已重载'"
ssh "$HOST" "curl -sf -H 'Host: $DOMAIN' http://127.0.0.1/api/health && echo '   ← server OK'; curl -sf -o /dev/null -H 'Host: $DOMAIN' http://127.0.0.1/ && echo '   ← web OK'"

echo ""
echo "✓ 部署完成 → https://$DOMAIN"
