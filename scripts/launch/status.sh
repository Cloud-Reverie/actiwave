#!/usr/bin/env bash
# 查上线和服务状态(ADR-079)。两条路最后都运行这个脚本:部署脚本的查状态参数(actiwave-deploy-images status,
# 部署账号和 Deploy 作业用)和只有 root 能执行的 actiwave-launch status(人登录服务器后用)。
# 规矩:单独一个文件,不引用源码目录里别的文件;只读,不拿锁,不写任何东西;
# 切换锁有人占着时不连数据库(留底和换库都要求库上没有别的会话),只报记录里的阶段、容器和系统任务的状态;
# 没人占着时按编排标签找到数据库容器,docker exec 只读会话查完成记录、开放标记和心跳,超时都在 5 秒以内。
# 输出只写状态和名字,不写环境变量的值和连接串:作业日志所有协作者都看得到。
set -uo pipefail
# ACTIWAVE_PATH_PREFIX 只给测试用(换成替身命令)
export PATH=${ACTIWAVE_PATH_PREFIX:+$ACTIWAVE_PATH_PREFIX:}/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ACTIWAVE_DIR="${ACTIWAVE_DIR:-/opt/actiwave}"
LAUNCHES_DIR="$ACTIWAVE_DIR/launches"
SWITCH_LOCK="$ACTIWAVE_DIR/launch-switch.lock"
DEPLOY_LOCK="$ACTIWAVE_DIR/ci-deploy.lock"
RUNNING_POINTER="$ACTIWAVE_DIR/running/current"
DB_NAME="${ACTIWAVE_DB_NAME:-actiwave}"
PROJECT=actiwave-prod

# 和 common.sh 的 lock_held 同一个算法(这个脚本不引用别的文件):/proc/locks 按「主:次:inode」认文件,
# 设备号从 stat 的 %d 按 glibc 的 major()/minor() 拆(%Hd / %Ld 要 coreutils 9,生产的 Rocky 9 是 8.32)。
# 返回 0 = 有人占着,1 = 没人占,2 = 读不出来(当成占着:不连数据库)
held() {
  local dev ino
  [[ -e "$1" ]] || return 1
  read -r dev ino < <(stat -L -c '%d %i' "$1" 2>/dev/null) || return 2
  [[ "$dev" =~ ^[0-9]+$ && "$ino" =~ ^[0-9]+$ ]] || return 2
  grep -Eq "FLOCK +ADVISORY +WRITE +[0-9]+ +$(printf '%02x:%02x' $(( ((dev >> 8) & 0xfff) | ((dev >> 32) & ~0xfff) )) $(( (dev & 0xff) | ((dev >> 12) & ~0xff) ))):$ino " /proc/locks
}
field() { sed -n "s/^$2=//p" "$1/record" 2>/dev/null | tail -n 1; }
indent() { sed 's/^/   /'; }

say_lock=""
held "$DEPLOY_LOCK"
case $? in 0) say_lock+="有部署正在进行;" ;; 2) say_lock+="部署锁读不出来;" ;; esac
held "$SWITCH_LOCK"
case $? in 0) say_lock+="有切换正在进行;" ;; 2) say_lock+="切换锁读不出来(当成有切换在进行);" ;; esac
printf '== 锁:%s\n' "${say_lock:-没有部署或切换在进行}"

LATEST=""
[[ -d "$LAUNCHES_DIR" ]] && LATEST=$(find "$LAUNCHES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' |
  { grep -E '^[0-9]{8}T[0-9]{6}Z' || true; } | LC_ALL=C sort | tail -n 1)
if [[ -n "$LATEST" ]]; then
  R="$LAUNCHES_DIR/$LATEST"
  printf '== 最近一次上线:%s\n' "$LATEST"
  printf '   阶段:%s\n' "$(cat "$R/phase" 2>/dev/null || echo 未知)"
  printf '   结局:%s\n' "$(field "$R" outcome || true)"
  [[ -e "$R/switch-unfinished" ]] && printf '   「切换没有收场」的记号还在\n'
  printf '   要上线的提交:%s;上线前:%s\n' "$(field "$R" commit | cut -c1-7)" "$(field "$R" previous_commit | cut -c1-7)"
  for key in keep_db swapped_db swapped_outcome opened_at; do
    value=$(field "$R" "$key")
    [[ -n "$value" ]] && printf '   %s:%s\n' "$key" "$value"
  done
  unit=$(field "$R" unit)
  if [[ -n "$unit" ]]; then
    printf '   切换任务 %s:%s\n' "$unit" "$(systemctl show -p ActiveState --value "$unit" 2>/dev/null || echo 未知)"
  fi
else
  printf '== 没有上线记录\n'
fi
if [[ -f "$RUNNING_POINTER" ]]; then
  cur=$(cat "$RUNNING_POINTER")
  printf '== 「正在运行的这一版」:%s(%s)\n' "$(cut -c1-7 "$cur/COMMIT" 2>/dev/null || echo 不完整)" "$cur"
fi

printf '== 容器\n'
docker ps -a --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.oneoff=False" \
  --format '   {{.Label "com.docker.compose.service"}}  {{.State}}  {{.Status}}  {{.Image}}' 2>/dev/null | sort
docker ps -a --filter "name=^actiwave-content-migration$" --format '   迁移容器 {{.State}} {{.Status}}' 2>/dev/null

if held "$SWITCH_LOCK" || [[ $? -eq 2 ]]; then
  printf '== 切换正在进行(或切换锁读不出来):不连数据库,以上是记录里的阶段和容器状态\n'
  exit 0
fi

PG=$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=postgres" 2>/dev/null)
if [[ -z "$PG" || $(wc -l <<<"$PG") -ne 1 ]]; then
  printf '== 数据库容器没在运行\n'
  exit 0
fi
q() {
  timeout 8 docker exec -e PGCONNECT_TIMEOUT=4 \
    -e PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=4000 -c lock_timeout=3000 -c idle_in_transaction_session_timeout=4000' \
    "$PG" psql -X -q -At -v ON_ERROR_STOP=1 -U actiwave -d "$DB_NAME" -c "$1" 2>/dev/null
}
exists=$(q "select to_regclass('public.content_migrations') is not null") || { printf '== 数据库查询失败(只记概要)\n'; exit 0; }
printf '== 内容迁移\n'
ALL_OPEN=false
if [[ "$exists" == t ]]; then
  rows=$(q "select id || '  完成于 ' || to_char(completed_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || 'Z  ' ||
    case when opened_at is null then '未开放' else '已开放' end from content_migrations order by id") || rows="(查询失败)"
  printf '%s\n' "${rows:-(没有完成记录)}" | indent
  [[ -n "$rows" && "$rows" != *未开放* && "$rows" != *查询失败* ]] && ALL_OPEN=true
else
  printf '   完成记录的表还不存在(首批上线之前的库)\n'
fi
# 要报心跳的 worker:agent、导出服务一直都有;小秘书 worker(ADR-090)有容器才算(早于它的版本没有)
WORKERS=(agent builder)
[[ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=assistant" \
  --filter "label=com.docker.compose.oneoff=False" 2>/dev/null)" ]] && WORKERS+=(assistant)
IN_LIST=$(printf "'%s', " "${WORKERS[@]}"); IN_LIST=${IN_LIST%, }
printf '== 心跳\n'
beats=$(q "select app || '  ' || coalesce(state, '(旧版本不写)') || '  ' || extract(epoch from now() - seen_at)::int || ' 秒前'
  from service_heartbeats where app in ($IN_LIST) order by app") || beats="(查询失败)"
printf '%s\n' "${beats:-(没有)}" | indent
health=$(curl -s -m 4 http://127.0.0.1:3001/api/health 2>/dev/null || true)
case "$health" in
  *'"opened":true'*) server=已开放 ;;
  *'"opened":false'*) server=未开放 ;;
  '') server=没有回答 ;;
  *) server='回答了,但不报开放状态(上线前的旧版本)' ;;
esac
printf '== server:%s\n' "$server"
fresh=$(q "select count(distinct app) from service_heartbeats where app in ($IN_LIST) and state = 'open' and seen_at > now() - interval '2 minutes'") || fresh=0
if [[ "$ALL_OPEN" == true && "$server" == 已开放 && "$fresh" == "${#WORKERS[@]}" ]]; then
  COUNT=(零 一 两 三 四 五 六)
  printf '== 结论:已开放,%s个服务都在接活\n' "${COUNT[$((${#WORKERS[@]} + 1))]}"
fi
exit 0
