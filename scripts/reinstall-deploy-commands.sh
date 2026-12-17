#!/usr/bin/env bash
# 从自己的电脑上重装服务器上的两条部署命令(ADR-079;分镜改版首批上线之前要做一次):
#   ./scripts/reinstall-deploy-commands.sh --server=root@<服务器地址> [--port=<SSH端口>]
# 装的是 origin 上 integration/storyboard-rework 最新的那一版:脚本先 fetch 这条分支,
# 本地这三份(deploy-images.sh、actiwave-launch.sh、install-deploy-commands.sh)和它不一样就拒绝,不会装上过时或改过的本地文件。
# 传到服务器的临时目录,以 root 安装后删掉临时目录;再核对服务器上装好的两份和本地的指纹,然后各跑一次查状态
# (此时应答「没有进行中的上线」)。不经过对话,不碰任何密钥,不动服务和数据库。
# 装上之后、上线之前,至少要成功做一次平常的 Deploy,而且它得是上线前的最后一次部署(它会存下「正在运行的这一版」)。
# 之后如果又从 main 跑了 scripts/deploy.sh、scripts/setup-ci-deploy.sh 或 scripts/install-toolbox.sh,
# 服务器上的这份会被装回旧版:再跑一次本脚本,再成功做一次平常的 Deploy。
# 要在 macOS 自带的 bash 3.2 上能跑:不用 mapfile、关联数组这些新写法。
set -euo pipefail
BRANCH=integration/storyboard-rework
FILES="deploy-images.sh actiwave-launch.sh install-deploy-commands.sh"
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
die() { echo "$*" >&2; exit 1; }
sha_of() { # 标准输入的 sha256(macOS 用 shasum,Linux 用 sha256sum)
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 | cut -d' ' -f1; else sha256sum | cut -d' ' -f1; fi
}

echo "== 取 origin 上的 $BRANCH"
git -C "$ROOT" fetch -q origin "$BRANCH" || die "取不到 origin 上的 $BRANCH(网络或权限)"
REF=$(git -C "$ROOT" rev-parse FETCH_HEAD)
for f in $FILES; do
  want=$(git -C "$ROOT" show "$REF:scripts/$f" | sha_of) || die "origin 上的 $BRANCH 里没有 scripts/$f"
  have=$(sha_of <"$ROOT/scripts/$f")
  [[ "$want" == "$have" ]] || die "本地的 scripts/$f 和 origin 上的 $BRANCH(${REF:0:7})不一样(本地改过,或者不是最新):先 git stash 或丢掉改动,git checkout $BRANCH && git pull --ff-only,再重试"
  bash -n "$ROOT/scripts/$f"
done
echo "   要装的是 ${REF:0:7}($(git -C "$ROOT" log -1 --format=%s "$REF"))"

TMP=$(ssh -p "$PORT" "$HOST" 'mktemp -d /root/actiwave-deploy-commands.XXXXXX')
[[ "$TMP" =~ ^/root/actiwave-deploy-commands\.[A-Za-z0-9]+$ ]] || die "服务器上没建出临时目录"
scp -q -P "$PORT" "$ROOT/scripts/deploy-images.sh" "$ROOT/scripts/actiwave-launch.sh" "$ROOT/scripts/install-deploy-commands.sh" "$HOST:$TMP/"
ssh -p "$PORT" "$HOST" "bash $TMP/install-deploy-commands.sh $TMP; rc=\$?; rm -rf $TMP; exit \$rc" || die "安装没成功,见上面的输出"

echo "== 核对服务器上装好的两份和本地的指纹"
remote=$(ssh -p "$PORT" "$HOST" 'sha256sum /usr/local/sbin/actiwave-deploy-images /usr/local/sbin/actiwave-launch') || die "读不到服务器上两份的指纹"
check() { # 本地文件 服务器路径
  local want got
  want=$(sha_of <"$ROOT/scripts/$1")
  got=$(printf '%s\n' "$remote" | awk -v p="$2" '$2 == p { print $1 }')
  [[ -n "$got" && "$got" == "$want" ]] || die "服务器上的 $2 和本地的 scripts/$1 不一样(服务器 ${got:-没有},本地 $want)"
  printf '   %s 一致 %s\n' "$2" "${want:0:12}"
}
check deploy-images.sh /usr/local/sbin/actiwave-deploy-images
check actiwave-launch.sh /usr/local/sbin/actiwave-launch

echo "== 查状态(两条路各一次)"
ssh -p "$PORT" "$HOST" 'rc=0; /usr/local/sbin/actiwave-deploy-images status || rc=1; /usr/local/sbin/actiwave-launch status || rc=1; exit $rc' \
  || die "有一条查状态没答上来,见上面的输出"
echo "✓ 重装完成(${REF:0:7})。上线之前还要成功做一次平常的 Deploy,而且它得是上线前的最后一次部署"
