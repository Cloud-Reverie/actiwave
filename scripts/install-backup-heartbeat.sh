#!/usr/bin/env bash
# 备份心跳(Moonwell)一次性迁移,在生产服务器上以 root 执行:
#   sudo bash /opt/actiwave/src/scripts/install-backup-heartbeat.sh
# 前提:带心跳的 backup.sh 已经通过 Deploy 部署(源码已同步到 /opt/actiwave/src)。
# 背景:心跳最初是手工包在 /etc/cron.d/actiwave-backup 的 03:30 那行外面,
#   而 scripts/deploy.sh 每次都会用仓库版本覆盖这个文件,包装会丢。现在改由 backup.sh 读 backup.env 上报。
# 做两件事:
#   1. 把 push 地址写进 /opt/actiwave/backup.env 的 BACKUP_PUSH_URL(已有值就不动)。
#      地址从当前 cron 文件的手工包装里取;取不到时提示粘贴(输入不回显)。
#   2. 当前 cron 文件另存到 /root/archive/,再装回仓库版本(去掉手工包装,避免重复上报)。
# 全程不打印地址;不跑备份;可重复执行。
set -euo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
[[ $EUID -eq 0 ]] || { echo "请用 sudo 运行" >&2; exit 1; }

REMOTE_DIR=/opt/actiwave
ENV_FILE=$REMOTE_DIR/backup.env
CRON_FILE=/etc/cron.d/actiwave-backup
REPO_CRON=$REMOTE_DIR/src/scripts/actiwave-backup.cron
ARCHIVE=/root/archive
STAMP=$(date +%Y%m%d-%H%M%S)-$$
# 比 backup.sh 的校验多禁止单引号(要写成 BACKUP_PUSH_URL='...')和 $ `(防止从 cron 里抠出 $VAR 这类没展开的半截地址)
url_pattern='^https?://[^[:space:]"'"'"'\\$`]+$'

grep -q BACKUP_PUSH_URL "$REMOTE_DIR/src/scripts/backup.sh" || { echo "服务器上的 backup.sh 还不支持心跳,先跑一次 Deploy" >&2; exit 2; }
test -f "$REPO_CRON" || { echo "缺少 $REPO_CRON,先跑一次 Deploy" >&2; exit 2; }
test -f "$ENV_FILE" || { echo "缺少 $ENV_FILE(备份还没启用?)" >&2; exit 2; }
mkdir -p "$ARCHIVE"

echo "== 1/2 把 push 地址写进 $ENV_FILE"
# shellcheck source=/dev/null
existing=$(set +u; source "$ENV_FILE"; printf '%s' "${BACKUP_PUSH_URL:-}")
if [[ -n "$existing" ]]; then
  echo "   已有 BACKUP_PUSH_URL,不改动(值不打印)"
else
  url=''
  if [[ -f "$CRON_FILE" ]]; then
    # 手工包装里成功和失败各出现一次(…/fail),去掉 /fail 和结尾斜杠后应只剩一个地址
    mapfile -t found < <(grep -oE 'https?://[^"'"'"'[:space:])]+' "$CRON_FILE" | sed -E 's#/fail$##; s#/+$##' | sort -u || true)
    if (( ${#found[@]} == 1 )) && [[ "${found[0]}" =~ $url_pattern ]]; then
      url=${found[0]}
      echo "   从 $CRON_FILE 取到 1 个地址"
    elif (( ${#found[@]} == 1 )); then
      echo "   $CRON_FILE 里的地址不完整(可能引用了变量),改为手动粘贴"
    else
      echo "   在 $CRON_FILE 里找到 ${#found[@]} 个地址,无法自动判断"
    fi
  fi
  if [[ -z "$url" ]]; then
    [[ -t 0 ]] || { echo "没有可用的地址,也不是交互终端,无法提示粘贴" >&2; exit 3; }
    read -rsp '   请粘贴 actiwave 备份的 push 地址(不回显,回车结束): ' url
    echo
    url=${url%/}
  fi
  [[ "$url" =~ $url_pattern ]] || { echo "地址格式不对(须为 http(s):// 开头、不含空白/引号/反斜杠/$;值不打印),未改动任何文件" >&2; exit 4; }
  install -m 600 -o root -g root "$ENV_FILE" "$ARCHIVE/backup.env.$STAMP.bak"
  tmp=$(mktemp "$ENV_FILE.XXXXXX")
  # 去掉旧的(空)BACKUP_PUSH_URL 行,再追加新值;不用 sed 拼地址,免得转义出错
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?BACKUP_PUSH_URL= ]] || printf '%s\n' "$line"
  done < "$ENV_FILE" > "$tmp"
  printf '# 备份心跳(Moonwell push 地址,半密钥,勿外传);只有每日备份上报\n' >> "$tmp"
  printf "BACKUP_PUSH_URL='%s'\n" "$url" >> "$tmp"
  chown root:root "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
  # shellcheck source=/dev/null
  check=$(set +u; source "$ENV_FILE"; printf '%s' "${BACKUP_PUSH_URL:-}")
  [[ "$check" == "$url" ]] || { echo "写入后读回不一致,已保留原文件备份 $ARCHIVE/backup.env.$STAMP.bak" >&2; exit 5; }
  echo "   已写入(原文件另存为 $ARCHIVE/backup.env.$STAMP.bak)"
fi

echo "== 2/2 装回仓库版 cron(去掉手工包装)"
if [[ -f "$CRON_FILE" ]] && cmp -s "$CRON_FILE" "$REPO_CRON"; then
  echo "   已是仓库版本,不改动"
else
  if [[ -f "$CRON_FILE" ]]; then
    install -m 600 -o root -g root "$CRON_FILE" "$ARCHIVE/actiwave-backup.cron.$STAMP.bak"
    # 不打印差异:旧文件里可能有地址或令牌
    echo "   原文件另存为 $ARCHIVE/actiwave-backup.cron.$STAMP.bak(与仓库版本有 $(diff "$CRON_FILE" "$REPO_CRON" | grep -c '^[<>]' || true) 行差异,内容不打印)"
  fi
  install -m 644 -o root -g root "$REPO_CRON" "$CRON_FILE"
  echo "   已安装"
fi

echo
echo "完成。下一次 03:30 的每日备份会自己上报心跳。想马上验证可以手动跑一次(约 2 分钟,会多一份日快照,按保留策略轮换):"
echo "   sudo $REMOTE_DIR/src/scripts/backup.sh daily 2>&1 | tee -a /var/log/actiwave-backup.log"
echo "看到「心跳已上报: ok」后,到 Moonwell 服务器页确认「actiwave 备份」变绿、时间刷新。"
