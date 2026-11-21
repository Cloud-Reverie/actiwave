#!/usr/bin/env bash
# 一次性:为 GitHub Actions 部署(ADR-046)在服务器上建 deploy 账号,并把专用密钥存进 GitHub Secrets。
# 在本机(能以 root 免密 SSH 到服务器、gh 已登录且有仓库 admin 权限)执行:
#   ./scripts/setup-ci-deploy.sh --server=root@<服务器地址> [--port=22] [--repo=Cloud-Reverie/actiwave]
# 做的事:
#   1. 本地临时生成 ed25519 专用密钥(不落在工作区,结束即删除私钥)。
#   2. 服务器:建 deploy 账号(锁定密码,只能密钥登录);安装 root 所有的
#      /usr/local/sbin/actiwave-deploy-images;sudoers 只允许 deploy 免密执行这一个脚本。
#   3. 写入仓库 Secrets:DEPLOY_HOST、DEPLOY_SSH_KEY、DEPLOY_KNOWN_HOSTS。
#   4. 用 deploy 账号试登录,确认 sudo 只开放了这一个命令。
# 可重复执行:重跑会换一把新密钥并覆盖旧的公钥与 Secret。
set -euo pipefail

HOST=""
PORT=22
REPO="Cloud-Reverie/actiwave"
for arg in "$@"; do
  case "$arg" in
    --server=*) HOST="${arg#--server=}" ;;
    --port=*) PORT="${arg#--port=}" ;;
    --repo=*) REPO="${arg#--repo=}" ;;
    *) echo "未知参数: $arg" >&2; exit 2 ;;
  esac
done
[[ -n "$HOST" ]] || { echo "用法: $0 --server=root@<地址> [--port=22] [--repo=owner/name]" >&2; exit 2; }
if ! [[ "$PORT" =~ ^[1-9][0-9]{0,4}$ ]] || (( PORT > 65535 )); then
  echo 'SSH 端口必须是 1 到 65535 的整数' >&2; exit 2
fi
ADDR="${HOST#*@}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ssh-keygen -q -t ed25519 -N "" -C "github-actions-deploy@$REPO" -f "$TMP/key"
PUB="$(cat "$TMP/key.pub")"

echo "== 服务器:deploy 账号 + 部署脚本 + 受限 sudo"
scp -q -P "$PORT" "$ROOT/scripts/deploy-images.sh" "$HOST:/tmp/actiwave-deploy-images"
ssh -p "$PORT" "$HOST" "PUB='$PUB' bash -s" <<'REMOTE'
set -euo pipefail
id deploy >/dev/null 2>&1 || useradd -m -s /bin/bash deploy
passwd -l deploy >/dev/null
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh /home/deploy/release
printf '%s\n' "$PUB" > /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys
restorecon -R /home/deploy/.ssh 2>/dev/null || true
install -m 755 -o root -g root /tmp/actiwave-deploy-images /usr/local/sbin/actiwave-deploy-images
rm -f /tmp/actiwave-deploy-images
printf 'Defaults:deploy !requiretty\ndeploy ALL=(root) NOPASSWD: /usr/local/sbin/actiwave-deploy-images *\n' > /etc/sudoers.d/actiwave-deploy
chmod 440 /etc/sudoers.d/actiwave-deploy
visudo -cf /etc/sudoers.d/actiwave-deploy >/dev/null
echo "   deploy 账号就绪"
REMOTE

echo "== 试登录 deploy，核对服务器公钥"
host_key=$(ssh -p "$PORT" -o StrictHostKeyChecking=yes "$HOST" 'cat /etc/ssh/ssh_host_ed25519_key.pub')
known_name="$ADDR"
if [[ "$PORT" != 22 ]]; then known_name="[$ADDR]:$PORT"; fi
printf '%s %s\n' "$known_name" "$host_key" > "$TMP/known_hosts"
ssh -p "$PORT" -i "$TMP/key" -o IdentitiesOnly=yes -o BatchMode=yes \
  -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$TMP/known_hosts" \
  "deploy@$ADDR" 'id; sudo -n -l | tail -1'

echo "== GitHub 部署设置 → $REPO"
printf '%s' "$ADDR" | gh secret set DEPLOY_HOST -R "$REPO"
gh secret set DEPLOY_SSH_KEY -R "$REPO" < "$TMP/key"
gh secret set DEPLOY_KNOWN_HOSTS -R "$REPO" < "$TMP/known_hosts"
gh variable set DEPLOY_SSH_PORT -R "$REPO" --body "$PORT"
echo "✓ 完成(本地私钥已随临时目录删除,只保存在 GitHub Secrets)"
