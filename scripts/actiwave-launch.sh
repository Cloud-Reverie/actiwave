#!/usr/bin/env bash
# 上线的人工命令(ADR-079),安装为 /usr/local/sbin/actiwave-launch:root 所有,只有 root 能执行,
# 不写进部署账号的免密授权,只能由人登录服务器后执行:
#   actiwave-launch status                       查状态(随时能查,不拿锁)
#   actiwave-launch recover [--confirm-and-open] 切换被打断后的恢复
#   actiwave-launch rollback                     上线开放之后整体回退(要输入确认)
#   actiwave-launch cleanup                      观察期结束后的清理(要输入确认)
# 它只做转交:只认这四个动作词,对上了才交给最近一次上线的源码副本里同名的脚本(<记录>/src/scripts/launch/<词>.sh),
# 不拿调用方给的词去拼路径;后面的参数原样交给它。没有上线记录时只有 status 还能答,其余一律拒绝。
# 这份装上去之后不再变:上线记录的位置、正式记录名的写法、副本的位置和这四个词随安装定下,改了要再装一次。
set -euo pipefail
# ACTIWAVE_PATH_PREFIX、ACTIWAVE_DIR 只给测试用(换成替身命令和临时目录)
export PATH=${ACTIWAVE_PATH_PREFIX:+$ACTIWAVE_PATH_PREFIX:}/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
# 只有 root 能执行靠的是安装时的权限(root 所有,700),不在这里判断

REMOTE_DIR="${ACTIWAVE_DIR:-/opt/actiwave}"
LAUNCHES_DIR="$REMOTE_DIR/launches"

ACTION="${1:-}"
case "$ACTION" in
  status) SCRIPT=status.sh ;;
  recover) SCRIPT=recover.sh ;;
  rollback) SCRIPT=rollback.sh ;;
  cleanup) SCRIPT=cleanup.sh ;;
  *) echo "用法: actiwave-launch <status | recover | rollback | cleanup> [参数…]" >&2; exit 2 ;;
esac
shift

latest=""
if [[ -d "$LAUNCHES_DIR" ]]; then
  latest=$(find "$LAUNCHES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | grep -E '^[0-9]{8}T[0-9]{6}Z' | LC_ALL=C sort | tail -n 1 || true)
fi
if [[ -z "$latest" ]]; then
  if [[ "$ACTION" == status ]]; then
    if [[ -f "$REMOTE_DIR/src/scripts/launch/status.sh" ]]; then exec bash "$REMOTE_DIR/src/scripts/launch/status.sh" "$@"; fi
    echo "没有进行中的上线"
    exit 0
  fi
  echo "没有上线记录:$ACTION 没有可处理的对象" >&2
  exit 4
fi
echo "== 上线记录 $latest"
target="$LAUNCHES_DIR/$latest/src/scripts/launch/$SCRIPT"
[[ -f "$target" ]] || { echo "这次上线的副本里没有 $SCRIPT($target),不改用别处的" >&2; exit 5; }
exec bash "$target" "$@"
