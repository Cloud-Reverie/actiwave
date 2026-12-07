#!/usr/bin/env bash
# 在生产服务器上以 root 运行:安装 Mac 导出用的 Developer ID 证书与公证密钥(ADR-069)。
#   sudo bash /opt/actiwave/src/scripts/install-apple-signing.sh <证书.p12> <AuthKey_XXXXXXXXXX.p8>
# 两个文件先用 scp 传到服务器(例如 /root/);脚本会交互询问 .p12 密码、Issuer ID、Key ID。
# 产出(仅 root 可读):/opt/actiwave/apple-signing/{devid.p12,devid.pass,notary.json},
# 并在 /opt/actiwave/.env 写入三个容器内路径,然后重建 builder。任何密钥内容都不会打印。
set -euo pipefail

REMOTE_DIR=/opt/actiwave
DEST="$REMOTE_DIR/apple-signing"
ENV_FILE="$REMOTE_DIR/.env"
IN_CONTAINER=/run/secrets/apple

[[ $EUID -eq 0 ]] || { echo "请用 root 运行(sudo)" >&2; exit 1; }
[[ $# -eq 2 ]] || { echo "用法: $0 <证书.p12> <AuthKey_XXXXXXXXXX.p8>" >&2; exit 1; }
P12_SRC=$1
P8_SRC=$2
[[ -f $P12_SRC ]] || { echo "找不到 $P12_SRC" >&2; exit 1; }
[[ -f $P8_SRC ]] || { echo "找不到 $P8_SRC" >&2; exit 1; }
[[ -f $ENV_FILE ]] || { echo "找不到 $ENV_FILE" >&2; exit 1; }
grep -q 'BEGIN PRIVATE KEY' "$P8_SRC" || { echo "$P8_SRC 不像 App Store Connect 的 .p8 私钥" >&2; exit 1; }

umask 077
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

read -r -s -p ".p12 导出时设置的密码(输入不显示): " P12_PASS; echo
printf '%s' "$P12_PASS" > "$WORK/devid.pass"
unset P12_PASS

# 校验密码并读出证书名称(只打印证书主题,不打印密钥);macOS 钥匙串导出的 .p12 在 OpenSSL 3 下可能需要 -legacy
subject=""
for extra in "" "-legacy"; do
  # shellcheck disable=SC2086
  if subject=$(openssl pkcs12 $extra -in "$P12_SRC" -passin "file:$WORK/devid.pass" -nokeys -clcerts 2>/dev/null \
      | openssl x509 -noout -subject 2>/dev/null); then
    [[ -n $subject ]] && break
  fi
  subject=""
done
[[ -n $subject ]] || { echo "打不开 .p12:密码不对,或文件不是带私钥的证书导出" >&2; exit 1; }
echo "证书: $subject"
if [[ $subject != *"Developer ID Application"* ]]; then
  echo "这不是 Developer ID Application 证书(公证只认这一种),已停止" >&2
  exit 1
fi

key_guess=$(basename "$P8_SRC" | sed -n 's/^AuthKey_\([A-Z0-9]*\)\.p8$/\1/p')
read -r -p "Issuer ID(App Store Connect → 用户和访问 → 集成 页面顶部): " ISSUER_ID
read -r -p "Key ID${key_guess:+ [默认 $key_guess]}: " KEY_ID
KEY_ID=${KEY_ID:-$key_guess}
[[ $ISSUER_ID =~ ^[0-9a-fA-F-]{36}$ ]] || { echo "Issuer ID 格式不对(应为 36 位 UUID)" >&2; exit 1; }
[[ $KEY_ID =~ ^[A-Z0-9]{10}$ ]] || { echo "Key ID 格式不对(应为 10 位大写字母数字)" >&2; exit 1; }

# 与 rcodesign encode-app-store-connect-api-key 生成的格式相同
python3 - "$ISSUER_ID" "$KEY_ID" "$P8_SRC" "$WORK/notary.json" <<'PY'
import json, sys
issuer, key_id, p8, out = sys.argv[1:]
body = "".join(l.strip() for l in open(p8) if l.strip() and not l.startswith("-----"))
json.dump({"issuer_id": issuer, "key_id": key_id, "private_key": body}, open(out, "w"))
PY

mkdir -p "$DEST"
chmod 700 "$DEST"
install -m 600 "$P12_SRC" "$DEST/devid.p12"
install -m 600 "$WORK/devid.pass" "$DEST/devid.pass"
install -m 600 "$WORK/notary.json" "$DEST/notary.json"
echo "已写入 $DEST(仅 root 可读)"

set_env() {
  if grep -q "^$1=" "$ENV_FILE"; then sed -i "s#^$1=.*#$1=$2#" "$ENV_FILE"; else printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"; fi
}
set_env APPLE_SIGN_P12_FILE "$IN_CONTAINER/devid.p12"
set_env APPLE_SIGN_P12_PASSWORD_FILE "$IN_CONTAINER/devid.pass"
set_env APPLE_NOTARY_API_KEY_FILE "$IN_CONTAINER/notary.json"
echo "已更新 $ENV_FILE"

cd "$REMOTE_DIR/src"
grep -q APPLE_SIGN_P12_FILE docker/docker-compose.prod.yml \
  || { echo "服务器上的 compose 还没有签名配置:先合并并部署 ADR-069 的改动,再重跑本脚本" >&2; exit 1; }
docker compose -f docker/docker-compose.prod.yml --env-file "$ENV_FILE" up -d builder
sleep 5
docker compose -f docker/docker-compose.prod.yml --env-file "$ENV_FILE" logs --tail 50 builder | grep -E 'Mac 导出|签名' || true
echo
echo "完成。确认上面出现「Mac 导出使用 Developer ID 签名 + 公证」后,删除上传的原始文件:"
echo "  rm -f '$P12_SRC' '$P8_SRC'"
