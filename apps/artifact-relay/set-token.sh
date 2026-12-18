#!/bin/sh
# 把中转令牌写进 .env(ADR-081)。令牌从键盘读,不回显,不进命令历史,也不出现在进程列表里。
# 用法(在中转机上):sudo /opt/artifact-relay/set-token.sh   然后粘贴令牌、回车
# 换令牌也用它:旧的那行会被替换,其它行和文件权限不变。改完要重启中转:docker compose up -d --force-recreate
set -eu

ENV_FILE="${1:-/opt/artifact-relay/.env}"

if [ "$(id -u)" -ne 0 ]; then
  echo "要用 sudo 运行:sudo $0" >&2
  exit 1
fi
if [ ! -f "$ENV_FILE" ]; then
  echo "找不到 $ENV_FILE,什么都没改" >&2
  exit 1
fi

printf '粘贴令牌后回车(屏幕上不会显示): ' >&2
stty -echo 2>/dev/null || true
TOKEN=""
IFS= read -r TOKEN || true
stty echo 2>/dev/null || true
printf '\n' >&2

# 去掉粘贴时可能带进来的空白和回车
TOKEN=$(printf '%s' "$TOKEN" | tr -d '[:space:]')
case "$TOKEN" in
  "")
    echo "没有读到令牌,什么都没改" >&2
    exit 1
    ;;
  *[!A-Za-z0-9]*)
    echo "令牌只能是字母和数字(读到的长度 ${#TOKEN}),什么都没改" >&2
    exit 1
    ;;
esac

TMP=$(mktemp "$ENV_FILE.XXXXXX")
trap 'rm -f "$TMP"' EXIT
grep -v '^RELAY_TOKEN=' "$ENV_FILE" > "$TMP" || true
printf 'RELAY_TOKEN=%s\n' "$TOKEN" >> "$TMP"
chown root:root "$TMP"
chmod 600 "$TMP"
mv "$TMP" "$ENV_FILE"
trap - EXIT

echo "已写入 $ENV_FILE,令牌长度 ${#TOKEN}(密码库里生成的是 48)"
