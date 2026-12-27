#!/usr/bin/env bash
# 用一个安卓通用壳出一个样品包,再用安卓官方工具验一遍(ADR-099)。Shell Release 每次都跑;本机装了 Android SDK 也能跑:
#   apps/builder/scripts/check-android-shell.sh <通用壳 APK>
# 签名用当场生成、用完就删的密钥,和线上那把无关。
set -euo pipefail

[[ $# -eq 1 && -f $1 ]] || { echo "用法: $0 <通用壳 APK>" >&2; exit 1; }
shell=$(realpath "$1")
tools=$(find "${ANDROID_HOME:?要先装 Android SDK 并设好 ANDROID_HOME}/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n 1)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
apk="$work/sample.apk"

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=sample" -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
cat "$work/key.pem" "$work/cert.pem" > "$work/signing.pem"
cd "$(dirname "$0")/.."
ANDROID_SIGN_PEM_FILE="$work/signing.pem" pnpm exec tsx scripts/pack-android-sample.ts "$shell" "$apk"

"$tools/apksigner" verify --min-sdk-version 24 "$apk"
"$tools/zipalign" -c -P 16 4 "$apk"
badging=$("$tools/aapt2" dump badging "$apk")
for want in "package: name='ai.actiwave.work.w0000000000004000800000000000000a' versionCode='7' versionName='7'" \
  "application: label='样品 & <测试>' icon='res/mipmap-anydpi-v26/work_icon.xml'" "native-code: 'arm64-v8a' 'armeabi-v7a'"; do
  grep -qF -- "$want" <<<"$badging" || { echo "样品包的清单里没有:$want" >&2; echo "$badging" | grep -v application-label >&2; exit 1; }
done
# 包名、权限、内容提供者在手机上必须唯一;只有主界面的类名可以还是通用壳的
if left=$("$tools/aapt2" dump xmltree --file AndroidManifest.xml "$apk" | grep -F 'ai.actiwave.player' | grep -vF 'ai.actiwave.player.MainActivity'); then
  echo "样品包里还有写死的通用壳标识,装第二部作品会被系统拒绝:$left" >&2
  exit 1
fi
echo "安卓通用壳检查通过"
