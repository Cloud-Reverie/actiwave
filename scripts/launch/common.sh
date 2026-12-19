# shellcheck shell=bash
# 上线切换脚本共用的常量和小函数(ADR-079「部署切换」)。由同目录的 switch.sh、switch-run.sh、precheck.sh、
# recover.sh、rollback.sh、cleanup.sh 引用;status.sh 不引用它(状态脚本必须是单独一个文件)。
#
# 下面标「随重装定下」的几样,装在服务器上的两条命令(scripts/deploy-images.sh、scripts/actiwave-launch.sh)
# 也写着同样的值。它们装上去之后不随 Deploy 更新,所以这几样改了就得再重装一次:
#   上线记录目录、记录子目录名的写法、记号文件名、副本在记录里的位置、副本里四个动作脚本的位置和名字、
#   「正在运行的这一版」的目录和指针文件、完成记录的表名。
# 其余(记录文件里记什么、阶段名、超时)都只在这里,以后可以改。

ACTIWAVE_DIR="${ACTIWAVE_DIR:-/opt/actiwave}"
LAUNCHES_DIR="$ACTIWAVE_DIR/launches"          # 随重装定下
RUNNING_DIR="$ACTIWAVE_DIR/running"            # 随重装定下
RUNNING_POINTER="$RUNNING_DIR/current"         # 随重装定下:一行,指向含 src/ 和 COMMIT 的目录
SWITCH_LOCK="$ACTIWAVE_DIR/launch-switch.lock" # 建一次就不再删除或替换(状态脚本按 inode 认锁)
DEPLOY_LOCK="$ACTIWAVE_DIR/ci-deploy.lock"
LIVE_SRC="$ACTIWAVE_DIR/src"
ENV_FILE="$ACTIWAVE_DIR/.env"
MARKER_NAME="switch-unfinished"                # 随重装定下
RECORD_NAME_RE='^[0-9]{8}T[0-9]{6}Z'           # 随重装定下:正式记录名以切换开始的 UTC 时间开头;临时名以 .tmp- 开头
COMPOSE_PROJECT="actiwave-prod"
DB_NAME="${ACTIWAVE_DB_NAME:-actiwave}"
MAINT_DB="${ACTIWAVE_MAINT_DB:-postgres}"
DB_USER="actiwave"
DOMAIN="actiwave.ai"
APP_SERVICES=(server web agent builder)       # 各有一个镜像:镜像标签、回滚标签、核对正在运行的镜像都按它
# 用别的服务镜像的常驻服务:assistant 用 server 的镜像(ADR-090)。早于它的版本的编排文件里没有,按编排文件判断有没有
EXTRA_SERVICES=(assistant)
MIGRATION_CONTAINER="actiwave-content-migration"

# 等待上限(秒),首次上线演练时按实测调
LIMIT_IN_FLIGHT="${ACTIWAVE_LIMIT_IN_FLIGHT:-900}"
LIMIT_SERVER="${ACTIWAVE_LIMIT_SERVER:-180}"
LIMIT_WORKERS="${ACTIWAVE_LIMIT_WORKERS:-180}"
LIMIT_OPENED="${ACTIWAVE_LIMIT_OPENED:-60}"
POLL_SEC="${ACTIWAVE_POLL_SEC:-1}"

# ACTIWAVE_PATH_PREFIX 只给测试用(换成替身命令);ACTIWAVE_DIR、ACTIWAVE_DB_NAME、ACTIWAVE_LIMIT_* 测试和演练可以改
export PATH=${ACTIWAVE_PATH_PREFIX:+$ACTIWAVE_PATH_PREFIX:}/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

say() { printf '%s\n' "$*"; }
step() { say "== [$(date -u +%H:%M:%SZ)] $*"; }
warn() { printf '%s\n' "$*" >&2; }

# ---------- 数据库(经 docker exec 进 postgres 容器,本机 socket,不用密码,不打印连接串) ----------

pg_container() {
  local ids
  ids=$(docker ps -q --filter "label=com.docker.compose.project=$COMPOSE_PROJECT" \
    --filter "label=com.docker.compose.service=postgres") || return 1
  [[ -n "$ids" && $(wc -l <<<"$ids") -eq 1 ]] || return 1
  printf '%s\n' "$ids"
}

# psql_in <库名> <SQL>:输出不带表头,每行用 | 分隔;出错退出码非零
psql_in() {
  local db=$1 sql=$2 pg
  pg=$(pg_container) || { warn "找不到正在运行的数据库容器(编排标签 $COMPOSE_PROJECT/postgres)"; return 1; }
  docker exec -e PGCONNECT_TIMEOUT=10 "$pg" psql -X -q -At -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$db" -c "$sql"
}

# 只认小写字母、数字、下划线组成的库名,拼进 SQL 之前先过这一关
safe_ident() { [[ "$1" =~ ^[a-z_][a-z0-9_]{0,62}$ ]]; }

db_exists() {
  local out
  safe_ident "$1" || return 2
  out=$(psql_in "$MAINT_DB" "select 1 from pg_database where datname = '$1'") || return 2
  [[ "$out" == 1 ]]
}

# 断开某些库上除自己以外的连接
terminate_sessions() {
  local list="" name
  for name in "$@"; do safe_ident "$name" || return 2; list+="${list:+,}'$name'"; done
  psql_in "$MAINT_DB" "select count(pg_terminate_backend(pid)) from pg_stat_activity where datname in ($list) and pid <> pg_backend_pid()" >/dev/null
}

# 这版源码认识的内容迁移(packages/db/src/content-gate.ts 两行标记之间,每行一个 "id",)
known_migrations() {
  local file="$1/packages/db/src/content-gate.ts" line inside=0
  [[ -f "$file" ]] || { warn "找不到 $file"; return 1; }
  while IFS= read -r line; do
    if [[ "$line" == *"// known-content-migrations:start"* ]]; then inside=1; continue; fi
    if [[ "$line" == *"// known-content-migrations:end"* ]]; then inside=2; break; fi
    if (( inside == 1 )); then
      [[ "$line" =~ ^[[:space:]]*\"([a-z0-9-]+)\",[[:space:]]*$ ]] || { warn "看不懂 $file 里的一行:$line"; return 1; }
      printf '%s\n' "${BASH_REMATCH[1]}"
    fi
  done <"$file"
  (( inside == 2 )) || { warn "$file 里没有完整的 known-content-migrations 标记"; return 1; }
}

# 完成记录:每行「id|t 或 f(是否已开放)」;表还不存在时输出空。查不了就失败,不当成「没有」
completed_migrations() {
  local exists
  exists=$(psql_in "$DB_NAME" "select to_regclass('public.content_migrations') is not null") || return 1
  case "$exists" in
    f) return 0 ;;
    t) psql_in "$DB_NAME" "select id || '|' || case when opened_at is null then 'f' else 't' end from content_migrations order by id" ;;
    *) warn "看不懂表是否存在的查询结果"; return 1 ;;
  esac
}

# 闸门状态,和代码里 contentGateOf 同一个定义:unknown / pending / sealed / open
gate_of() {
  local src=$1 known rows id state=open
  known=$(known_migrations "$src") || return 1
  rows=$(completed_migrations) || return 1
  while IFS='|' read -r id _; do
    [[ -z "$id" ]] && continue
    grep -qxF "$id" <<<"$known" || { say unknown; return 0; }
  done <<<"$rows"
  while IFS= read -r id; do
    [[ -z "$id" ]] && continue
    if ! grep -q "^$id|" <<<"$rows"; then state=pending; break; fi
    if grep -qxF "$id|f" <<<"$rows"; then state=sealed; fi
  done <<<"$known"
  say "$state"
}

# 这次上线的迁移有没有完成记录、有没有开放:none / completed / opened(查不了就失败)
launch_migration_state() {
  local ids=$1 rows id any=0 all_open=1
  rows=$(completed_migrations) || return 1
  for id in $ids; do
    if grep -q "^$id|" <<<"$rows"; then any=1; grep -qxF "$id|t" <<<"$rows" || all_open=0; else all_open=0; fi
  done
  if (( any == 0 )); then say none; elif (( all_open == 1 )); then say opened; else say completed; fi
}

# ---------- 容器与镜像 ----------

compose_in() {
  local dir=$1; shift
  docker compose -f "$dir/docker/docker-compose.prod.yml" --env-file "$ENV_FILE" --profile toolbox "$@"
}

# 某个服务的常驻容器(不含一次性容器);第二个参数 running 时只找在运行的
service_container() {
  local svc=$1 flag=-aq
  [[ "${2:-}" == running ]] && flag=-q
  docker ps "$flag" --filter "label=com.docker.compose.project=$COMPOSE_PROJECT" \
    --filter "label=com.docker.compose.service=$svc" --filter "label=com.docker.compose.oneoff=False" | head -n 1
}

# 某一份源码的编排文件里有的常驻服务,一行一个:四个各有镜像的服务一直都有;EXTRA_SERVICES 看 services 下有没有写它
run_services_of() {
  local dir=$1 svc
  printf '%s\n' "${APP_SERVICES[@]}"
  for svc in "${EXTRA_SERVICES[@]}"; do
    grep -qE "^  $svc:[[:space:]]*$" "$dir/docker/docker-compose.prod.yml" 2>/dev/null && printf '%s\n' "$svc"
  done
  return 0
}

# 等内容迁移开放、写心跳的服务(切换时按 app = instance = 服务名确认):agent、导出服务,编排文件里有的话还有小秘书
worker_services_of() { run_services_of "$1" | grep -vxE 'server|web'; }

image_id() { docker image inspect -f '{{.Id}}' "$1" 2>/dev/null; }
default_image_ref() { printf 'actiwave-prod-%s:latest\n' "$1"; }

# ---------- 锁 ----------

# 只看锁有没有人占着,自己不拿。/proc/locks 按「主设备号:次设备号:inode」认文件(设备号两段十六进制)。
# 设备号从 stat 的 %d(st_dev)按 glibc 的 major()/minor() 拆:stat 的 %Hd / %Ld 要 coreutils 9 才有,
# 生产服务器(Rocky 9)是 8.32,不认它们,锁会永远判成没人占(2026-12-18 演练发现)。
# 返回 0 = 有人占着,1 = 没人占(或没有这个文件),2 = 读不出来;调用方把 2 当成占着
lock_key() {
  local dev ino
  read -r dev ino < <(stat -L -c '%d %i' "$1" 2>/dev/null) || return 1
  [[ "$dev" =~ ^[0-9]+$ && "$ino" =~ ^[0-9]+$ ]] || return 1
  printf '%02x:%02x:%s\n' $(( ((dev >> 8) & 0xfff) | ((dev >> 32) & ~0xfff) )) $(( (dev & 0xff) | ((dev >> 12) & ~0xff) )) "$ino"
}
lock_held() {
  local key
  [[ -e "$1" ]] || return 1
  key=$(lock_key "$1") || return 2
  grep -Eq "FLOCK +ADVISORY +WRITE +[0-9]+ +$key " /proc/locks
}

# 恢复、回滚、清理:部署锁和切换锁都拿在手里,有一把拿不到就不动手
take_both_locks() {
  exec 7>>"$DEPLOY_LOCK"
  flock -n 7 || { warn "有部署正在进行(部署锁被占着),这次什么都没动"; return 1; }
  [[ -e "$SWITCH_LOCK" ]] || { warn "缺少切换锁文件 $SWITCH_LOCK(重装部署命令时建),这次什么都没动"; return 1; }
  exec 8>>"$SWITCH_LOCK"
  flock -n 8 || { warn "有切换正在进行(切换锁被占着),这次什么都没动"; return 1; }
}

# ---------- 上线记录 ----------
# 目录是空的、只有临时目录时 grep 什么都不选(退出码 1),不当成出错:重装之后、清理之后都是这样

latest_record() {
  [[ -d "$LAUNCHES_DIR" ]] || return 0
  find "$LAUNCHES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | { grep -E "$RECORD_NAME_RE" || true; } | LC_ALL=C sort | tail -n 1
}

all_records() {
  [[ -d "$LAUNCHES_DIR" ]] || return 0
  find "$LAUNCHES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | { grep -E "$RECORD_NAME_RE" || true; } | LC_ALL=C sort
}

# 从脚本自己的位置推出所在的上线记录(<记录>/src/scripts/launch/x.sh),并确认它就是最近的一条
record_of_script() {
  local here=$1 rec name
  rec=$(cd "$here/../../.." && pwd)
  name=$(basename "$rec")
  [[ "$(dirname "$rec")" == "$LAUNCHES_DIR" && "$name" =~ $RECORD_NAME_RE ]] || { warn "这个脚本不在上线记录的副本里($here),不动手"; return 1; }
  [[ "$name" == "$(latest_record)" ]] || { warn "只处理最近的一次上线($(latest_record)),这条是 $name"; return 1; }
  printf '%s\n' "$rec"
}

record_get() {
  local rec=$1 key=$2
  [[ -f "$rec/record" ]] || return 0
  sed -n "s/^$key=//p" "$rec/record" | tail -n 1
}

record_set() {
  local rec=$1 key=$2 value=$3
  { grep -v "^$key=" "$rec/record" 2>/dev/null || true; printf '%s=%s\n' "$key" "$value"; } >"$rec/record.tmp"
  mv -f "$rec/record.tmp" "$rec/record"
}

set_phase() {
  local rec=$1 phase=$2
  printf '%s\n' "$phase" >"$rec/phase.tmp" && mv -f "$rec/phase.tmp" "$rec/phase"
  record_set "$rec" phase "$phase"
}

clear_marker() { rm -f "$1/$MARKER_NAME"; }

# ---------- 「正在运行的这一版」 ----------

# 把一份源码目录连同提交号存成「正在运行的这一版」:整份写好(提交号最后写)再换指针,换过之后再删旧的
save_running_version() {
  local src=$1 commit=$2 cur tmp new d
  cur=$(cat "$RUNNING_POINTER" 2>/dev/null || true)
  if [[ -n "$cur" && -f "$cur/COMMIT" && "$(cat "$cur/COMMIT")" == "$commit" ]]; then
    say "   「正在运行的这一版」已经是 ${commit:0:7}"
    return 0
  fi
  install -d -m 700 "$RUNNING_DIR"
  tmp=$(mktemp -d "$RUNNING_DIR/.tmp-XXXXXX")
  cp -a "$src" "$tmp/src"
  printf '%s\n' "$commit" >"$tmp/COMMIT.tmp" && mv "$tmp/COMMIT.tmp" "$tmp/COMMIT"
  new="$RUNNING_DIR/$(date -u +%Y%m%dT%H%M%SZ)-${commit:0:7}"
  mv "$tmp" "$new"
  printf '%s\n' "$new" >"$RUNNING_POINTER.tmp" && mv -f "$RUNNING_POINTER.tmp" "$RUNNING_POINTER"
  for d in "$RUNNING_DIR"/* "$RUNNING_DIR"/.tmp-*; do
    [[ -d "$d" && "$d" != "$new" ]] && rm -rf "$d"
  done
  say "   已存为「正在运行的这一版」:${commit:0:7}"
}

# 指针改指一份已有的目录(回滚后指回这次上线记录里的上线前源码)
point_running_version() {
  local dir=$1
  [[ -f "$dir/COMMIT" && -d "$dir/src" ]] || return 1
  install -d -m 700 "$RUNNING_DIR"
  printf '%s\n' "$dir" >"$RUNNING_POINTER.tmp" && mv -f "$RUNNING_POINTER.tmp" "$RUNNING_POINTER"
}
