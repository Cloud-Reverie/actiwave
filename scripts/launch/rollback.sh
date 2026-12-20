#!/usr/bin/env bash
# 事后回滚(ADR-079):上线开放之后才发现转换有错,由人在服务器上以 root 执行
#   actiwave-launch rollback
# 从不自动运行。那条命令把它转交给最近一次上线的源码副本里的这个脚本(观察期内再发过修复的话,源码目录里已经是更新的版本)。
# 回去的是整个库:上线之后新注册的账号、新发布的作品、玩家存档、生成记录和额度扣减都回到停服那一刻;
# 它们留在被换下的那份库里,不会自动合并回来。只是个别分镜转错时,优先在新版本上修数据。
# 步骤:确认没有部署、切换、恢复在跑 → 确认留底库、上线前那一版的镜像、源码目录和编排文件都在(缺一样就不停服)
#   → 要人输入确认 → 停服务 → 一个事务里换库 → 用上线前那一版启动旧服务 → 「正在运行的这一版」改回上线前。
set -uo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=common.sh
source "$HERE/common.sh"
# shellcheck source=steps.sh
source "$HERE/steps.sh"
[[ $# -eq 0 ]] || { warn "rollback 不带参数"; exit 2; }
REC=$(record_of_script "$HERE") || exit 1
NAME=$(basename "$REC")
take_both_locks || exit 3
trap '' HUP

step "回滚上线 $NAME"
[[ -e "$REC/$MARKER_NAME" ]] && { warn "这次上线的切换没有收场:先跑 actiwave-launch recover"; exit 1; }
STATE=$(launch_migration_state "$(launch_ids)") || { warn "读不到完成记录,不动手"; exit 1; }
[[ "$STATE" == opened ]] || { warn "库里这次上线的迁移是「$STATE」,不是已开放:没有可回滚的(开放之前的问题用 actiwave-launch recover)"; exit 1; }

KEEP=$(record_get "$REC" keep_db)
missing=""
if [[ -z "$KEEP" ]] || ! db_exists "$KEEP"; then missing+=" 留底库(${KEEP:-记录里没有})"; fi
for svc in "${APP_SERVICES[@]}"; do
  id=$(record_get "$REC" "previous_image_$svc")
  [[ -n "$id" ]] && image_id "$id" >/dev/null || missing+=" $svc 上线前的镜像"
done
[[ -f "$(prev_dir)/docker/docker-compose.prod.yml" && -f "$REC/previous/COMMIT" ]] || missing+=" 上线前的源码目录和编排文件"
[[ -z "$missing" ]] || { warn "缺:$missing。没停服"; exit 1; }

cat <<EOF
将要做的事:
  - 停掉 server、网页服务、agent、导出服务、小秘书 worker
  - 把现在的业务库改名放到一边(上线之后的新数据都在它里面,不会自动合并回来),把留底库 $KEEP 换回业务库
  - 用上线前那一版($(cut -c1-7 "$REC/previous/COMMIT"))的镜像、编排文件和源码目录启动旧服务
EOF
read -r -p "确认回滚请输入 rollback:" answer || answer=""
[[ "$answer" == rollback ]] || { say "没有确认,什么都没动"; exit 1; }

set_phase "$REC" rolling-back
step "停服务"
stop_app_services || { warn "服务没停下来,没换库"; exit 1; }
step "换库(一个事务里两次改名)"
swap_databases rollback || { set_phase "$REC" rollback-failed; warn "换库没成功,服务停着:按运维文档处理"; exit 1; }
step "用上线前那一版启动旧服务"
restore_previous_tags_and_src || warn "镜像标签或源码目录没有完全换回,看上面的输出"
start_previous_services || warn "旧服务没有完全起来,用 actiwave-launch status 查看"
point_running_version "$REC/previous" || warn "「正在运行的这一版」没能改回"
set_phase "$REC" rolled-back
record_set "$REC" outcome "已回滚到上线前的版本;被换下的库 $(record_get "$REC" swapped_db) 里有上线后的新数据,清理时默认不删"
say "完成:已回滚。被换下的库 $(record_get "$REC" swapped_db) 留着;修好之后重新 Deploy 会把切换完整再走一遍"
