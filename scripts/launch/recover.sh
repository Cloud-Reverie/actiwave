#!/usr/bin/env bash
# 恢复命令(ADR-079):切换被强行杀掉、服务器或 Docker 中途重启、自动换回自己失败之后,由人在服务器上以 root 执行
#   actiwave-launch recover [--confirm-and-open]
# 那条命令把它转交给最近一次上线的源码副本里的这个脚本。只处理最近的一次上线。
# 部署或切换还在跑(部署锁、切换锁有一把被占着)时不动手。
# 先确认迁移的容器已经退出、断开业务库上其余的连接,再按库里的完成记录分三种情况:
#   没有这次迁移的完成记录:库还是旧的,把上线前那一版启动回来,删掉留底库
#   有完成记录、没有开放标记:默认按「开放之前新服务没起来」换回;
#     --confirm-and-open(继续确认并开放)要人明确选:启动新服务、确认、写开放标记
#   已经开放:不自动做任何事,只报出当前状态
# 处理完清掉「切换没有收场」的记号。
set -uo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=common.sh
source "$HERE/common.sh"
# shellcheck source=steps.sh
source "$HERE/steps.sh"

CONTINUE_OPEN=false
for arg in "$@"; do
  case "$arg" in
    --confirm-and-open|继续确认并开放) CONTINUE_OPEN=true ;;
    *) warn "不认识的参数:$arg(只认 --confirm-and-open)"; exit 2 ;;
  esac
done
REC=$(record_of_script "$HERE") || exit 1
NAME=$(basename "$REC")
take_both_locks || exit 3
trap '' HUP

step "恢复上线 $NAME(阶段:$(cat "$REC/phase" 2>/dev/null))"
if [[ ! -e "$REC/$MARKER_NAME" ]]; then
  say "   这次上线已经收场(结局:$(record_get "$REC" outcome)),没有要恢复的"
  exit 0
fi

step "确认迁移的容器已经退出,断开业务库上其余的连接"
remove_migration_container || exit 1
terminate_sessions "$DB_NAME" || { warn "断不开业务库上的连接(数据库没起来?)"; exit 1; }
STATE=$(launch_migration_state "$(launch_ids)") || { warn "读不到完成记录,不动手"; exit 1; }
say "   这次上线的迁移:$STATE"

case "$STATE" in
  none)
    step "库还是旧的:把上线前那一版启动回来,删掉留底库"
    if old_version_back; then
      clear_marker "$REC"; set_phase "$REC" restored-old
      record_set "$REC" outcome "恢复命令:库没有动过,已启动上线前的版本,留底库已删"
      say "完成:上线前的版本已启动"; exit 0
    fi
    warn "没能完整恢复,记号留着;看清状态后可以再跑一次"; exit 1 ;;
  completed)
    if [[ "$CONTINUE_OPEN" == true ]]; then
      step "继续确认并开放(你明确选的)"
      confirm_and_open
      rc=$?
      if (( rc == 0 )); then
        clear_marker "$REC"; set_phase "$REC" opened
        record_set "$REC" opened_at "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
        since=$(psql_in "$DB_NAME" "select (now() - interval '5 minutes')::text")
        verify_opened "$since"; verified=$?
        finish_successful_launch
        record_set "$REC" outcome "恢复命令:继续确认并开放$([[ $verified == 0 ]] && echo ",四个服务都在接活" || echo ",但开放之后的确认没过")"
        set_phase "$REC" "$([[ $verified == 0 ]] && echo done || echo opened-unconfirmed)"
        exit "$verified"
      fi
      if (( rc != 10 )); then warn "判断不了库的状态,记号留着"; exit 1; fi
      warn "确认没过,按默认换回"
    fi
    step "换回上线前的版本和留底库(还没开放,没有人在新版本上写过东西)"
    if swap_back; then
      clear_marker "$REC"; set_phase "$REC" swapped-back
      record_set "$REC" outcome "恢复命令:已换回上线前的版本和留底库,被换下的库 $(record_get "$REC" swapped_db) 留着备查"
      say "完成:已换回"; exit 0
    fi
    set_phase "$REC" swap-back-failed
    warn "换回没有成功,记号留着:按运维文档处理"; exit 1 ;;
  opened)
    say "   库已经开放:不自动做任何事。由你决定在新版本上修好重发,还是用 actiwave-launch rollback 整体回退"
    clear_marker "$REC"; set_phase "$REC" opened
    record_set "$REC" outcome "恢复命令:库已经开放,只报了状态"
    bash "$HERE/status.sh"
    exit 0 ;;
esac
