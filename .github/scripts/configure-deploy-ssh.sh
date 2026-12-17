#!/usr/bin/env bash
# 在 GitHub 托管 runner 上配置同一个 SSH 别名，供 ssh 和 rsync 使用。
set -euo pipefail
umask 077

port=${DEPLOY_SSH_PORT:-22}
if ! [[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] || (( port > 65535 )); then
  echo 'SSH 端口必须是 1 到 65535 的整数' >&2
  exit 2
fi
[[ "${DEPLOY_HOST:?缺少目标主机}" =~ ^[a-zA-Z0-9:.][a-zA-Z0-9._:-]*$ ]] || { echo '无效的 SSH 主机名' >&2; exit 2; }

install -d -m 700 ~/.ssh
printf '%s\n' "${DEPLOY_SSH_KEY:?缺少部署私钥}" > ~/.ssh/id_deploy
printf '%s\n' "${DEPLOY_KNOWN_HOSTS:?缺少已核验的主机公钥}" > ~/.ssh/actiwave_known_hosts
cat > ~/.ssh/config <<EOF
Host actiwave-deploy
    HostName $DEPLOY_HOST
    Port $port
    User deploy
    IdentityFile ~/.ssh/id_deploy
    IdentitiesOnly yes
    BatchMode yes
    StrictHostKeyChecking yes
    UserKnownHostsFile ~/.ssh/actiwave_known_hosts
    ConnectTimeout 15
    # 上线那次 Deploy 要等生成任务结束、跟切换日志,中间可能长时间没有输出;保活免得被中间设备断开(ADR-079)
    ServerAliveInterval 30
    ServerAliveCountMax 10
EOF
