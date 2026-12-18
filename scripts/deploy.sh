#!/usr/bin/env bash
#
# 凌波 ActiWave 手动部署:rsync 源码到服务器的暂存目录 → 部署前检查 → 同步进源码目录 → 服务器构建镜像
#   → 切换段(scripts/launch/switch.sh --manual:备份、SQL 迁移、seed、重建容器)→ 安装宿主 nginx 配置 → 端到端验证
# 内容迁移(ADR-079)的上线只走 Deploy(GitHub Actions):库里有内容迁移待跑时,手动部署在开头的检查就停下;
# 上一次切换还在跑、或者没有收场时也一样。上线当天不要从本地执行手动部署。
#
# 拓扑:Cloudflare 代理 actiwave.ai → 源机(地址见 memory/production-server.md);
#   宿主 nginx 监听 80/443(LE 证书,acme.sh DNS-01 自动续期)→ 反代 127.0.0.1 容器端口。
# 服务器引导(一次性,见 docs/operations/deploy.md「新服务器初始化」):dnf install nginx;firewalld 放行 http/https;
#   setsebool -P httpd_can_network_connect on;acme.sh 签发证书。
# 用法: ./scripts/deploy.sh --server=root@x.x.x.x [--port=<SSH端口>]   (推荐;地址是环境知识,见 memory/production-server.md)
#       DEPLOY_HOST=root@x.x.x.x ./scripts/deploy.sh(环境变量等价;--server 优先)
# 脚本不内嵌任何服务器地址。
#
set -euo pipefail

SERVER_ARG=""
PORT="${DEPLOY_SSH_PORT:-}"
INITIAL_DEPLOYMENT=false
for arg in "$@"; do
  case "$arg" in
    --initial-deployment) INITIAL_DEPLOYMENT=true ;;
    --port=*)   PORT="${arg#--port=}" ;;
    --server=*) SERVER_ARG="${arg#*=}" ;;
    *)          echo "未知参数: $arg"; echo "用法: ./scripts/deploy.sh --server=user@host [--port=<端口>]"; exit 1 ;;
  esac
done
HOST="${SERVER_ARG:-${DEPLOY_HOST:-}}"
if [[ -z "$HOST" ]]; then
  echo "✗ 未指定目标服务器:用 --server=user@host 或 DEPLOY_HOST 环境变量。"
  echo "  当前生产地址见 memory/production-server.md(本脚本不内嵌,属环境知识)。"
  exit 1
fi

ssh_cmd=(ssh)
if [[ -n "$PORT" ]]; then
  if ! [[ "$PORT" =~ ^[1-9][0-9]{0,4}$ ]] || (( PORT > 65535 )); then
    echo 'SSH 端口必须是 1 到 65535 的整数' >&2
    exit 2
  fi
  ssh_cmd+=(-p "$PORT")
  export RSYNC_RSH="ssh -p $PORT"
fi

REMOTE_DIR="/opt/actiwave"
DOMAIN="actiwave.ai"
COMPOSE="docker compose -f docker/docker-compose.prod.yml --env-file $REMOTE_DIR/.env --profile toolbox"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "== 0/6 下载通用壳(builder 镜像内置,ADR-048;需本机已登录 gh)"
SHELL_VERSION=$(node -p "require('./apps/shell/src-tauri/tauri.conf.json').version")
mkdir -p apps/builder/shell-assets
gh release download "shell-v$SHELL_VERSION" -R Cloud-Reverie/actiwave -D apps/builder/shell-assets --clobber

EXCLUDES=(--exclude node_modules --exclude .git --exclude dist --exclude .next --exclude .next-dev
  --exclude .turbo --exclude tmp --exclude coverage --exclude '**/.env' --exclude '**/.env.*')
STAGING="$REMOTE_DIR/manual-release/src"

echo "== 1/6 上传源码 → $HOST:$STAGING(暂存,检查通过才同步进源码目录)"
"${ssh_cmd[@]}" "$HOST" "mkdir -p $STAGING"
rsync -az --delete "${EXCLUDES[@]}" ./ "$HOST:$STAGING/"

if [[ "$INITIAL_DEPLOYMENT" == true ]]; then
  echo "== 1.5/6 首次部署:确认数据库卷不存在"
  "${ssh_cmd[@]}" "$HOST" "set -eu; docker info >/dev/null; existing=\$(docker volume ls --filter 'name=^actiwave-prod_pgdata$' --format '{{.Name}}'); test -z \"\$existing\" || { echo '拒绝按首次部署处理:数据库卷已经存在' >&2; exit 1; }"
else
  echo "== 1.5/6 部署前检查(同步进源码目录之前)"
  "${ssh_cmd[@]}" "$HOST" "bash $STAGING/scripts/launch/precheck.sh --manual"
fi
"${ssh_cmd[@]}" "$HOST" "rsync -a --delete $(printf "%q " "${EXCLUDES[@]}")$STAGING/ $REMOTE_DIR/src/"

echo "== 2/6 确保服务器 .env(首次生成随机密钥)"
"${ssh_cmd[@]}" "$HOST" "test -f $REMOTE_DIR/.env || (umask 077; printf 'PGPASSWORD=%s\nJWT_SECRET=%s\nAPP_SECRET=%s\nSEED_ADMIN_PASSWORD=%s\nJWT_EXPIRES_IN=7d\n' \"\$(openssl rand -hex 16)\" \"\$(openssl rand -hex 32)\" \"\$(openssl rand -hex 32)\" \"\$(openssl rand -hex 8)\" > $REMOTE_DIR/.env; echo '   已生成 .env(随机 PGPASSWORD / JWT_SECRET / APP_SECRET / SEED_ADMIN_PASSWORD)')"

echo "== 3/6 构建镜像(增量)"
# 给运行中旧镜像保留稳定标签,避免构建覆盖标签后被 prune 当悬空镜像删掉。
"${ssh_cmd[@]}" "$HOST" "set -eu; cd $REMOTE_DIR/src; for service in server web agent builder; do image=\$($COMPOSE images -q \"\$service\"); if [ -n \"\$image\" ]; then docker image tag \"\$image\" \"actiwave-rollback/\$service:previous\"; fi; done; $COMPOSE build"

if [[ "$INITIAL_DEPLOYMENT" == true ]]; then
  echo "== 4/6 首次部署:起数据库 → SQL 迁移 + 内容迁移并开放 → seed → 启动服务"
  "${ssh_cmd[@]}" "$HOST" "set -eu; cd $REMOTE_DIR/src; $COMPOSE up -d --wait postgres; $COMPOSE run --rm server node scripts/migrate.mjs --content; $COMPOSE run --rm server node scripts/seed.mjs; $COMPOSE up -d --no-build"
else
  # 切换段和 Deploy 用的是同一份:可选备份(关闭时跳过,开启后失败就停)→ SQL 迁移 → seed → 重建容器 → 源站验证
  echo "== 4/6 切换(备份、迁移、seed、重建容器)"
  "${ssh_cmd[@]}" "$HOST" "cd $REMOTE_DIR/src && bash scripts/launch/switch.sh --manual"
fi

echo "== 5/6 宿主 nginx 配置 + 维护计划 + 重载"
# 单独一次 ssh:nginx 没真正加载新配置要让部署失败(reload 返回 0 也可能被拒,见 nginx-reload-checked.sh)
"${ssh_cmd[@]}" "$HOST" "set -e; cp $REMOTE_DIR/src/scripts/nginx-actiwave.conf /etc/nginx/conf.d/actiwave.conf; nginx -t >/dev/null; bash $REMOTE_DIR/src/scripts/nginx-reload-checked.sh; echo '   nginx 已就绪(新配置已加载)'"
"${ssh_cmd[@]}" "$HOST" "cp $REMOTE_DIR/src/scripts/actiwave-backup.cron /etc/cron.d/actiwave-backup && chmod 644 /etc/cron.d/actiwave-backup && echo '   维护计划已安装(每日备份由 backup.env 的 BACKUP_ENABLED 控制;清理临时文件)'; if id deploy >/dev/null 2>&1; then bash $REMOTE_DIR/src/scripts/install-deploy-commands.sh $REMOTE_DIR/src/scripts && echo '   CI 部署命令已同步'; fi"

echo "== 6/6 验证"
"${ssh_cmd[@]}" "$HOST" "set -eu; curl -sf -H 'Host: $DOMAIN' http://127.0.0.1/api/health/deep >/dev/null; echo '   ← 源站 80 OK(deep)'; curl -skf -H 'Host: $DOMAIN' https://127.0.0.1/api/health/deep >/dev/null; echo '   ← 源站 443 OK(deep)'"
curl -sf "https://$DOMAIN/api/health/deep"
echo "   ← https://$DOMAIN 端到端 OK(deep)"

# 仅清理悬空构建缓存,保留上一版本镜像以便回滚;必须在健康检查通过后执行。
"${ssh_cmd[@]}" "$HOST" "docker image prune -f >/dev/null; df -h /"

echo ""
echo "✓ 部署完成 → https://$DOMAIN"
