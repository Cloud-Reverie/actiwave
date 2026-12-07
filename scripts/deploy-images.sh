#!/usr/bin/env bash
# CI 部署的服务器端入口(ADR-046):由 GitHub Actions 以 deploy 账号经 sudo 调用。
#   CI 先把源码上传到 /home/deploy/release/src/、把构建好的镜像存成 /home/deploy/release/images.tar.gz,
#   再执行 `sudo /usr/local/sbin/actiwave-deploy-images <commit>`。
# 本脚本以 root 安装到 /usr/local/sbin/actiwave-deploy-images(root 所有、deploy 不可写),
# 由 scripts/deploy.sh 第 5 步同步;改动本文件后需走一次 deploy.sh 或手动安装才生效。
# 服务器不再编译:同步源码(compose 文件与迁移脚本所需)→ 加载镜像 → 迁移/seed → 切换 → 验证。
# nginx 配置与维护计划仍由 scripts/deploy.sh(root)负责。
set -euo pipefail
# sudo 的 secure_path 不含 /usr/local/bin,而本机 docker 装在那里
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

COMMIT="${1:?用法: actiwave-deploy-images <commit-sha>}"
[[ "$COMMIT" =~ ^[0-9a-f]{7,40}$ ]] || { echo "非法提交号: $COMMIT" >&2; exit 2; }

INCOMING=/home/deploy/release
REMOTE_DIR=/opt/actiwave
DOMAIN=actiwave.ai
COMPOSE="docker compose -f docker/docker-compose.prod.yml --env-file $REMOTE_DIR/.env --profile toolbox"

exec 9>"$REMOTE_DIR/ci-deploy.lock"
flock -n 9 || { echo "已有部署在进行" >&2; exit 3; }

test -f "$INCOMING/images.tar.gz" || { echo "缺少 $INCOMING/images.tar.gz" >&2; exit 4; }
test -f "$INCOMING/src/docker/docker-compose.prod.yml" || { echo "缺少上传的源码" >&2; exit 4; }

step() { echo "== [$(date +%T)] $*"; }

step "同步源码 → $REMOTE_DIR/src"
rsync -a --delete --no-owner --no-group "$INCOMING/src/" "$REMOTE_DIR/src/"
cd "$REMOTE_DIR/src"

step "保留回滚标签"
for service in server web agent builder; do
  image=$($COMPOSE images -q "$service" 2>/dev/null || true)
  if [[ -n "$image" ]]; then docker image tag "$image" "actiwave-rollback/$service:previous"; fi
done

step "加载镜像"
gunzip -c "$INCOMING/images.tar.gz" | docker load

# 工具箱(ADR-070)不随 CI 打包上传:版本号(apps/toolbox/VERSION)变了才在本机构建一次,
# 旧版本标签保留(prune -f 只清悬空镜像),回滚时把 current 指回旧版本即可
TOOLBOX_VERSION=$(tr -dc '0-9A-Za-z._-' < apps/toolbox/VERSION)
if ! docker image inspect "actiwave-toolbox:v$TOOLBOX_VERSION" >/dev/null 2>&1; then
  step "构建工具箱 v$TOOLBOX_VERSION(版本变化才建)"
  docker build -t "actiwave-toolbox:v$TOOLBOX_VERSION" apps/toolbox
fi
docker image tag "actiwave-toolbox:v$TOOLBOX_VERSION" actiwave-toolbox:current

step "可选备份 + 迁移 + seed"
"$REMOTE_DIR/src/scripts/backup.sh" predeploy
$COMPOSE run --rm server node scripts/migrate.mjs
$COMPOSE run --rm server node scripts/seed.mjs

step "切换服务"
$COMPOSE up -d --no-build --wait

step "验证"
curl -sf -H "Host: $DOMAIN" http://127.0.0.1/api/health/deep >/dev/null
echo "   源站 80 OK(deep)"

echo "$COMMIT" > "$REMOTE_DIR/RELEASE_COMMIT"
rm -f "$INCOMING/images.tar.gz"
docker image prune -f >/dev/null
step "完成 $COMMIT"
