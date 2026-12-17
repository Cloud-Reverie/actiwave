#!/usr/bin/env bash
# 从自己的电脑上重装服务器上的两条部署命令(ADR-079;分镜改版首批上线之前要做一次):
#   git fetch origin integration/storyboard-rework && git checkout integration/storyboard-rework
#   ./scripts/reinstall-deploy-commands.sh --server=root@<服务器地址> [--port=<SSH端口>]
# 把本地仓库里的 deploy-images.sh、actiwave-launch.sh 和安装脚本传到服务器的临时目录,以 root 安装后删掉临时目录,
# 然后各跑一次查状态(此时应答「没有进行中的上线」)。不经过对话,不碰任何密钥,不动服务和数据库。
# 装上之后、上线之前,至少要成功做一次平常的 Deploy,而且它得是上线前的最后一次部署(它会存下「正在运行的这一版」)。
# 之后如果又从 main 跑了 scripts/deploy.sh、scripts/setup-ci-deploy.sh 或 scripts/install-toolbox.sh,
# 服务器上的这份会被装回旧版:再跑一次本脚本,再成功做一次平常的 Deploy。
set -euo pipefail
HOST="" PORT=22
for arg in "$@"; do
  case "$arg" in
    --server=*) HOST="${arg#--server=}" ;;
    --port=*) PORT="${arg#--port=}" ;;
    *) echo "未知参数: $arg" >&2; exit 2 ;;
  esac
done
[[ -n "$HOST" ]] || { echo "用法: $0 --server=root@<地址> [--port=22]" >&2; exit 2; }
if ! [[ "$PORT" =~ ^[1-9][0-9]{0,4}$ ]] || (( PORT > 65535 )); then echo 'SSH 端口必须是 1 到 65535 的整数' >&2; exit 2; fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
for f in deploy-images.sh actiwave-launch.sh install-deploy-commands.sh; do
  bash -n "$ROOT/scripts/$f"
done
echo "== 本地版本:$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo 未知)"
TMP=$(ssh -p "$PORT" "$HOST" 'mktemp -d /root/actiwave-deploy-commands.XXXXXX')
[[ "$TMP" =~ ^/root/actiwave-deploy-commands\.[A-Za-z0-9]+$ ]] || { echo "服务器上没建出临时目录" >&2; exit 1; }
scp -q -P "$PORT" "$ROOT/scripts/deploy-images.sh" "$ROOT/scripts/actiwave-launch.sh" "$ROOT/scripts/install-deploy-commands.sh" "$HOST:$TMP/"
ssh -p "$PORT" "$HOST" "bash $TMP/install-deploy-commands.sh $TMP; rc=\$?; rm -rf $TMP; exit \$rc"
echo "== 查状态(两条路各一次)"
ssh -p "$PORT" "$HOST" '/usr/local/sbin/actiwave-deploy-images status; /usr/local/sbin/actiwave-launch status'
echo "== 本地两份的指纹(应与上面安装输出里的一致)"
for f in deploy-images.sh actiwave-launch.sh; do printf '   %s %s\n' "$f" "$(shasum -a 256 "$ROOT/scripts/$f" 2>/dev/null | cut -c1-12 || sha256sum "$ROOT/scripts/$f" | cut -c1-12)"; done
echo "✓ 重装完成。上线之前还要成功做一次平常的 Deploy,而且它得是上线前的最后一次部署"
