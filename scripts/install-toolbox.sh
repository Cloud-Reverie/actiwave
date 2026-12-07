#!/usr/bin/env bash
# 工具箱服务一次性启用(ADR-070),在生产服务器上以 root 执行:
#   sudo bash /opt/actiwave/src/scripts/install-toolbox.sh
# 前提:含工具箱的版本已经通过 Deploy 部署过一次(源码已同步到 /opt/actiwave/src)。
# 做三件事:装上新版 CI 部署脚本(以后 Deploy 会按版本号自动构建、启动工具箱)→ 构建工具箱镜像 → 启动它。
# 可重复执行;不碰数据库、不重启其他服务。
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
[[ $EUID -eq 0 ]] || { echo "请用 sudo 运行" >&2; exit 1; }

REMOTE_DIR=/opt/actiwave
cd "$REMOTE_DIR/src"
test -f apps/toolbox/VERSION || { echo "源码里还没有 apps/toolbox,先跑一次 Deploy" >&2; exit 2; }
COMPOSE="docker compose -f docker/docker-compose.prod.yml --env-file $REMOTE_DIR/.env --profile toolbox"

echo "== 1/3 安装 CI 部署脚本"
install -m 755 -o root -g root scripts/deploy-images.sh /usr/local/sbin/actiwave-deploy-images

TOOLBOX_VERSION=$(tr -dc '0-9A-Za-z._-' < apps/toolbox/VERSION)
echo "== 2/3 构建工具箱 v$TOOLBOX_VERSION(约半分钟)"
if ! docker image inspect "actiwave-toolbox:v$TOOLBOX_VERSION" >/dev/null 2>&1; then
  docker build -t "actiwave-toolbox:v$TOOLBOX_VERSION" apps/toolbox
fi
docker image tag "actiwave-toolbox:v$TOOLBOX_VERSION" actiwave-toolbox:current

echo "== 3/3 启动工具箱并检查"
$COMPOSE up -d --no-build --wait toolbox
$COMPOSE exec -T server node -e "fetch('http://toolbox:8090/health').then(r=>{console.log('   server → toolbox:', r.status);process.exit(r.ok?0:1)}).catch(e=>{console.error(e.message);process.exit(1)})"
echo "完成。之后分镜缩略图会在创作者打开画布时陆续换成视频首帧。"
