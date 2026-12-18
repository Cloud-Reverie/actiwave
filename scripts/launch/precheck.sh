#!/usr/bin/env bash
# 部署开头的检查(ADR-079):装在服务器上的部署脚本在同步源码之前,运行刚上传、还没同步的那份源码里的这个脚本;
# 手动部署(scripts/deploy.sh)带 --manual 调它。有一项不过就退出非零,这时什么都还没动。
#   1. 上一次切换还在跑(切换锁被占着)→ 拒绝
#   2. 查库:完成记录的表在不在用一条明确的查询判断;连不上或查询出错一律拒绝,不当成「没有」
#   3. 库里记着已完成的内容迁移,这版源码却不认识(库比代码新)→ 拒绝
#   4. 有上线记录留着「切换没有收场」的记号,库又还没有开放 → 拒绝,先跑恢复命令
#   --manual 还多一条:有内容迁移待跑或还没开放 → 拒绝(上线只走 Deploy)
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=common.sh
source "$HERE/common.sh"
SRC=$(cd "$HERE/../.." && pwd)
MANUAL=false
for arg in "$@"; do
  case "$arg" in
    --manual) MANUAL=true ;;
    *) warn "不认识的参数:$arg"; exit 2 ;;
  esac
done
refuse() { warn "部署前检查没过:$*。这次什么都没动"; exit 1; }

lock_held "$SWITCH_LOCK" && held=0 || held=$?
[[ $held -eq 0 ]] && refuse "上一次切换还在跑(用 actiwave-deploy-images status 查看)"
[[ $held -eq 1 ]] || refuse "读不出切换锁的状态"

KNOWN=$(known_migrations "$SRC") || refuse "读不出这版源码认识的内容迁移"
ROWS=$(completed_migrations) || refuse "查不了数据库(数据库没起来?先把它恢复再重试)"

OPEN=true
[[ -n "$ROWS" ]] || OPEN=false
while IFS='|' read -r id opened; do
  [[ -z "$id" ]] && continue
  grep -qxF "$id" <<<"$KNOWN" || refuse "库里有这版代码不认识的已完成内容迁移 $id(库比代码新,多半是把旧版本重新部署了)"
  [[ "$opened" == t ]] || OPEN=false
done <<<"$ROWS"

UNFINISHED=""
while IFS= read -r name; do
  [[ -n "$name" && -e "$LAUNCHES_DIR/$name/$MARKER_NAME" ]] && UNFINISHED+="${UNFINISHED:+ }$name"
done < <(all_records)
if [[ -n "$UNFINISHED" && "$OPEN" == false ]]; then
  refuse "上线记录 $UNFINISHED 的切换没有收场,库也还没有开放:先在服务器上用 actiwave-launch status 看,再跑 actiwave-launch recover"
fi

if [[ "$MANUAL" == true ]]; then
  for id in $KNOWN; do
    grep -qxF "$id|t" <<<"$ROWS" || refuse "内容迁移 $id 还没完成或还没开放:上线只走 Deploy(GitHub Actions),手动部署不做"
  done
fi
say "   部署前检查通过"
