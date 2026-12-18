#!/usr/bin/env bash
# 观察期结束后的清理(ADR-079):你确认新页面稳定之后,在服务器上以 root 执行
#   actiwave-launch cleanup
# 删掉所有上线记录里的留底库、开放之前自动换回时换下的库、上线专用的镜像标签和这些记录(连同源码副本)。
# 先列出要删的东西,要人输入确认;碰到已经不在的就跳过。部署前备份不归它管。
# 不动手的情况:有哪条记录还留着「切换没有收场」的记号;「正在运行的这一版」指向某条记录里面(回滚之后,
# 修好的版本还没重新上线成功);部署或切换正在进行。
# 开放之后用回滚脚本换下的那份库,上线后新注册的账号、新发布的作品和玩家存档只在那里:单独列出,默认不删,
# 要单独确认;留下它时把名字和来历写进记录目录之外的一份说明文件(记录删掉之后别处都没有它的名字)。
set -uo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=common.sh
source "$HERE/common.sh"
[[ $# -eq 0 ]] || { warn "cleanup 不带参数"; exit 2; }
KEPT_NOTE="$ACTIWAVE_DIR/kept-databases.txt"
take_both_locks || exit 3
trap '' HUP

mapfile -t RECORDS < <(all_records)
(( ${#RECORDS[@]} > 0 )) || { say "没有上线记录,没有要清理的"; exit 0; }
for name in "${RECORDS[@]}"; do
  [[ -e "$LAUNCHES_DIR/$name/$MARKER_NAME" ]] && { warn "上线记录 $name 的切换没有收场:先跑 actiwave-launch recover。什么都没动"; exit 1; }
done
POINTER=$(cat "$RUNNING_POINTER" 2>/dev/null || true)
if [[ "$POINTER" == "$LAUNCHES_DIR"/* ]]; then
  warn "「正在运行的这一版」指向上线记录里面($POINTER):回滚之后要先把修好的版本成功上线一次,再清理。什么都没动"; exit 1
fi

DBS=() TAGS=() KEEP_ASK=()
declare -A ORIGIN
for name in "${RECORDS[@]}"; do
  R="$LAUNCHES_DIR/$name"
  for key in keep_db swapped_db; do
    db=$(record_get "$R" "$key")
    [[ -n "$db" ]] || continue
    safe_ident "$db" || { warn "记录 $name 里的库名不对:$db,跳过"; continue; }
    db_exists "$db" || continue
    if [[ "$key" == swapped_db && "$(record_get "$R" swapped_outcome)" == rollback ]]; then
      KEEP_ASK+=("$db"); ORIGIN[$db]="上线 $name 开放之后用回滚脚本换下($(record_get "$R" swapped_at))"
    else
      DBS+=("$db")
    fi
  done
  tag=$(record_get "$R" prelaunch_tag)
  for svc in "${APP_SERVICES[@]}"; do
    [[ -n "$tag" ]] && image_id "actiwave-prelaunch/$svc:$tag" >/dev/null && TAGS+=("actiwave-prelaunch/$svc:$tag")
  done
done

say "将要删除:"
for db in "${DBS[@]}"; do say "  库 $db"; done
for t in "${TAGS[@]}"; do say "  镜像标签 $t"; done
for name in "${RECORDS[@]}"; do say "  上线记录 $LAUNCHES_DIR/$name(含源码副本和上线前那一版)"; done
if (( ${#KEEP_ASK[@]} > 0 )); then
  say "另外单独列出、默认不删的库(上线之后新注册的账号、新发布的作品和玩家存档只在这里,每天的备份最多到回滚前的那个 03:30):"
  for db in "${KEEP_ASK[@]}"; do say "  库 $db:${ORIGIN[$db]}"; done
fi
read -r -p "确认删除上面「将要删除」的内容请输入 cleanup:" answer || answer=""
[[ "$answer" == cleanup ]] || { say "没有确认,什么都没动"; exit 1; }

DROP_ALSO=()
for db in "${KEEP_ASK[@]}"; do
  read -r -p "库 $db 也删吗?要删请输入它的完整名字,直接回车保留:" answer || answer=""
  if [[ "$answer" == "$db" ]]; then DROP_ALSO+=("$db"); else
    printf '%s  %s  %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$db" "${ORIGIN[$db]}" >>"$KEPT_NOTE"
    say "  保留 $db,名字和来历已写进 $KEPT_NOTE"
  fi
done

failed=0
for db in "${DBS[@]}" "${DROP_ALSO[@]}"; do
  if terminate_sessions "$db" && psql_in "$MAINT_DB" "drop database if exists $db" >/dev/null; then say "  已删库 $db"; else warn "  库 $db 没删掉"; failed=1; fi
done
for t in "${TAGS[@]}"; do
  if docker image rm "$t" >/dev/null 2>&1; then say "  已删标签 $t"; else warn "  标签 $t 没删掉(还有容器在用?)"; failed=1; fi
done
if (( failed == 0 )); then
  for name in "${RECORDS[@]}"; do rm -rf "${LAUNCHES_DIR:?}/$name" && say "  已删记录 $name"; done
  find "$LAUNCHES_DIR" -mindepth 1 -maxdepth 1 -name '.tmp-*' -exec rm -rf {} +
else
  warn "有东西没删掉,上线记录先留着;处理之后可以再跑一次(已经不在的会跳过)"
  exit 1
fi
if [[ -s "$KEPT_NOTE" ]]; then
  say "留着的库(说明文件 $KEPT_NOTE):"
  sed 's/^/  /' "$KEPT_NOTE"
fi
say "清理完成"
