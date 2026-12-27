#!/usr/bin/env bash
# 在生产服务器上以 root 运行:准备安卓导出用的签名密钥(ADR-099)。
#   sudo bash /opt/actiwave/src/scripts/install-android-signing.sh                 第一次:生成密钥
#   sudo bash /opt/actiwave/src/scripts/install-android-signing.sh <备份的 PEM>     换服务器后:用备份恢复
# 所有作品共用这一把密钥,手机只认同一把密钥签的新版本。密钥丢了或换了,已经装出去的作品就不能再更新,
# 所以已有密钥时本脚本绝不覆盖,生成以后一定要把文件存进密码库。
# 产出(仅 root 可读):/opt/actiwave/android-signing/signing.pem(私钥和证书在同一个文件里),
# 并在 /opt/actiwave/.env 写入容器内路径,然后重建 builder。私钥内容不会打印。
set -euo pipefail

REMOTE_DIR=/opt/actiwave
DEST="$REMOTE_DIR/android-signing"
PEM="$DEST/signing.pem"
ENV_FILE="$REMOTE_DIR/.env"
COMPOSE="$REMOTE_DIR/src/docker/docker-compose.prod.yml"

die() { echo "$1" >&2; exit 1; }
[[ $EUID -eq 0 ]] || die "请用 root 运行(sudo)"
[[ $# -le 1 ]] || die "用法: $0 [备份的 PEM]"
[[ -f $ENV_FILE ]] || die "找不到 $ENV_FILE"
grep -q ANDROID_SIGN_PEM_FILE "$COMPOSE" || die "服务器上的 compose 还没有安卓签名配置:先部署带 ADR-099 的版本,再运行本脚本"

umask 077
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# 和 builder 启动日志里的写法一样:小写、不带冒号
fingerprint() { openssl x509 -in "$1" -noout -fingerprint -sha256 2>/dev/null | cut -d= -f2 | tr -d ':' | tr 'A-F' 'a-f'; }
# 文件里要有一对对得上的 RSA 私钥和证书
check_pem() {
  local key cert
  key=$(openssl rsa -in "$1" -passin pass: -pubout 2>/dev/null) && cert=$(openssl x509 -in "$1" -noout -pubkey 2>/dev/null) \
    && [[ -n $key && $key == "$cert" ]]
}

if [[ $# -eq 1 ]]; then
  [[ -f $1 ]] || die "找不到 $1"
  check_pem "$1" || die "$1 里没有对得上的 RSA 私钥和证书"
  if [[ -f $PEM && $(fingerprint "$PEM") != $(fingerprint "$1") ]]; then
    die "服务器上已经有另一把密钥(指纹 $(fingerprint "$PEM")),没有覆盖。确认要换的话,先自己把 $PEM 移走"
  fi
  cp "$1" "$WORK/signing.pem"
elif [[ ! -f $PEM ]]; then
  echo "这台服务器上还没有安卓签名密钥。"
  echo "如果以前导出过安卓版(比如换了服务器),先别生成新的:用密码库里的备份恢复,否则玩家装过的作品都不能再更新。"
  read -r -p "确认是第一次,输入 yes 生成一把新的: " answer
  [[ $answer == yes ]] || die "已停止,什么都没改"
  openssl req -x509 -newkey rsa:4096 -sha256 -nodes -days 36500 -subj "/CN=ActiWave" \
    -keyout "$WORK/key.pem" -out "$WORK/cert.pem" 2>/dev/null
  cat "$WORK/key.pem" "$WORK/cert.pem" > "$WORK/signing.pem"
  check_pem "$WORK/signing.pem" || die "生成的密钥检查不通过,已停止"
fi
mkdir -p "$DEST"
chmod 700 "$DEST"
[[ ! -f $WORK/signing.pem ]] || install -m 600 "$WORK/signing.pem" "$PEM"
check_pem "$PEM" || die "$PEM 里没有对得上的 RSA 私钥和证书"

if grep -q '^ANDROID_SIGN_PEM_FILE=' "$ENV_FILE"; then
  sed -i 's#^ANDROID_SIGN_PEM_FILE=.*#ANDROID_SIGN_PEM_FILE=/run/secrets/android/signing.pem#' "$ENV_FILE"
else
  printf 'ANDROID_SIGN_PEM_FILE=/run/secrets/android/signing.pem\n' >> "$ENV_FILE"
fi
docker compose -f "$COMPOSE" --env-file "$ENV_FILE" up -d builder
sleep 5
docker compose -f "$COMPOSE" --env-file "$ENV_FILE" logs --tail 50 builder | grep '安卓' || true
echo
echo "证书指纹(SHA-256,公开信息): $(fingerprint "$PEM")"
echo "现在就把 $PEM 存进密码库(整个文件当附件),连同上面的指纹。丢了它,装出去的安卓作品再也不能更新。"
