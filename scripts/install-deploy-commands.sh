#!/usr/bin/env bash
# 在服务器上以 root 安装部署的两条命令(ADR-046、ADR-079),三个入口共用:
#   scripts/deploy.sh(手动部署)、scripts/setup-ci-deploy.sh(建 deploy 账号/换部署密钥)、scripts/install-toolbox.sh,
#   以及从自己电脑上重装用的 scripts/reinstall-deploy-commands.sh。
#   bash install-deploy-commands.sh <含 deploy-images.sh 和 actiwave-launch.sh 的目录>
# 装两样:
#   /usr/local/sbin/actiwave-deploy-images  root 所有,755;deploy 账号经 sudo 免密执行它(授权由 setup-ci-deploy.sh 写)
#   /usr/local/sbin/actiwave-launch         root 所有,700;不进免密授权,只能由人登录服务器后执行
# 并建好上线要用的目录和切换锁文件(锁文件建一次就不再替换:状态脚本按 inode 认锁)。可重复执行。
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
[[ $EUID -eq 0 ]] || { echo "请以 root 运行" >&2; exit 1; }
FROM="${1:?用法: install-deploy-commands.sh <脚本所在目录>}"
REMOTE_DIR=/opt/actiwave
test -f "$FROM/deploy-images.sh" && test -f "$FROM/actiwave-launch.sh" || { echo "$FROM 里缺 deploy-images.sh 或 actiwave-launch.sh" >&2; exit 2; }
bash -n "$FROM/deploy-images.sh" && bash -n "$FROM/actiwave-launch.sh"

[[ -d "$REMOTE_DIR" ]] || install -d -m 755 -o root -g root "$REMOTE_DIR"
install -d -m 700 -o root -g root "$REMOTE_DIR/launches" "$REMOTE_DIR/running"
[[ -e "$REMOTE_DIR/launch-switch.lock" ]] || install -m 600 -o root -g root /dev/null "$REMOTE_DIR/launch-switch.lock"
install -m 755 -o root -g root "$FROM/deploy-images.sh" /usr/local/sbin/actiwave-deploy-images
install -m 700 -o root -g root "$FROM/actiwave-launch.sh" /usr/local/sbin/actiwave-launch
restorecon /usr/local/sbin/actiwave-deploy-images /usr/local/sbin/actiwave-launch 2>/dev/null || true
echo "   已安装 actiwave-deploy-images($(sha256sum /usr/local/sbin/actiwave-deploy-images | cut -c1-12))和 actiwave-launch($(sha256sum /usr/local/sbin/actiwave-launch | cut -c1-12))"
