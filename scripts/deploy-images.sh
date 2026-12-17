#!/usr/bin/env bash
# CI 部署的服务器端入口(ADR-046、ADR-079):由 GitHub Actions 以 deploy 账号经 sudo 调用。
#   CI 先把源码上传到 /home/deploy/release/src/、把构建好的镜像存成 /home/deploy/release/images.tar.gz,
#   再执行 `sudo /usr/local/sbin/actiwave-deploy-images <commit>`。
#   `sudo /usr/local/sbin/actiwave-deploy-images status` 只查状态:不拿锁、不写东西、不往下传参数。
# 本脚本以 root 安装到 /usr/local/sbin/actiwave-deploy-images(root 所有、deploy 不可写),不随 Deploy 更新;
# 安装走 scripts/install-deploy-commands.sh(连同只有 root 能执行的 actiwave-launch 一起装)。
#
# 这份装上去之后不再变,所以它只做转交,具体步骤都在随源码同步的脚本里(scripts/launch/):
#   1. 同步之前的检查:运行刚上传、还没同步的源码里的 precheck.sh;源码里没有它时用这里自带的兜底
#      (库里有完成的内容迁移、或者有「切换没有收场」的记号就拒绝;查不了库也拒绝)。
#   2. 转交:源码里有 switch.sh 就交给它(备份、迁移、切换都在那里);没有就照首批上线之前的老流程。
#   3. 退出时的统一恢复:重建容器或停服之前失败、被打断,把默认镜像标签和源码目录恢复成正在运行的那一版。
#   4. 成功结束时把源码目录连同提交号存成「正在运行的这一版」。
# 下面这几样和 scripts/launch/common.sh 里写的一致,随这份的安装定下,改了要再装一次:
#   /opt/actiwave/launches(上线记录,正式名以 UTC 时间 YYYYMMDDTHHMMSSZ 开头)、记号文件 switch-unfinished、
#   副本 <记录>/src、状态脚本 scripts/launch/status.sh、检查脚本 scripts/launch/precheck.sh、
#   切换脚本 scripts/launch/switch.sh、/opt/actiwave/running/current、完成记录表 content_migrations。
set -euo pipefail
# sudo 的 secure_path 不含 /usr/local/bin,而本机 docker 装在那里。
# ACTIWAVE_PATH_PREFIX、ACTIWAVE_DIR、ACTIWAVE_INCOMING 只给测试用(换成替身命令和临时目录);
# 部署账号经 sudo 调用时 sudo 会清掉环境变量,带不进来
export PATH=${ACTIWAVE_PATH_PREFIX:+$ACTIWAVE_PATH_PREFIX:}/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

REMOTE_DIR="${ACTIWAVE_DIR:-/opt/actiwave}"
INCOMING="${ACTIWAVE_INCOMING:-/home/deploy/release}"
LAUNCHES_DIR="$REMOTE_DIR/launches"
RUNNING_DIR="$REMOTE_DIR/running"
RUNNING_POINTER="$RUNNING_DIR/current"
RESTORE_FILE="$REMOTE_DIR/deploy-restore-pending"
RESTORE_LOG="$REMOTE_DIR/deploy-restore.log"
DOMAIN=actiwave.ai
PROJECT=actiwave-prod
COMPOSE="docker compose -f docker/docker-compose.prod.yml --env-file $REMOTE_DIR/.env --profile toolbox"

# 目录是空的、只有临时目录时 grep 什么都不选,退出码是 1:不当成出错(重装后、清理后都是这样)
latest_record() {
  [[ -d "$LAUNCHES_DIR" ]] || return 0
  find "$LAUNCHES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | { grep -E '^[0-9]{8}T[0-9]{6}Z' || true; } | LC_ALL=C sort | tail -n 1
}

# ---- 查状态:排在最前面,在拿部署锁和做任何检查之前 ----
if [[ $# -eq 1 && "$1" == status ]]; then
  latest=$(latest_record)
  if [[ -n "$latest" ]]; then
    echo "== 用的是上线记录 $latest 的状态脚本"
    script="$LAUNCHES_DIR/$latest/src/scripts/launch/status.sh"
    [[ -f "$script" ]] || { echo "这次上线的副本里没有状态脚本:$script" >&2; exit 5; }
    exec bash "$script"
  fi
  if [[ -f "$REMOTE_DIR/src/scripts/launch/status.sh" ]]; then exec bash "$REMOTE_DIR/src/scripts/launch/status.sh"; fi
  echo "没有进行中的上线"
  exit 0
fi

COMMIT="${1:?用法: actiwave-deploy-images <commit-sha> | status}"
[[ "$COMMIT" =~ ^[0-9a-f]{7,40}$ ]] || { echo "非法提交号: $COMMIT" >&2; exit 2; }

exec 9>"$REMOTE_DIR/ci-deploy.lock"
flock -n 9 || { echo "已有部署在进行" >&2; exit 3; }

test -f "$INCOMING/images.tar.gz" || { echo "缺少 $INCOMING/images.tar.gz" >&2; exit 4; }
test -f "$INCOMING/src/docker/docker-compose.prod.yml" || { echo "缺少上传的源码" >&2; exit 4; }

step() { echo "== [$(date +%T)] $*"; }

# 兜底检查:上传的源码里没有检查脚本(首批上线之前的旧版本)时用。拦的是首批上线之后把旧版本重新 Deploy 上来
builtin_precheck() {
  local pg exists count name
  pg=$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=postgres")
  [[ -n "$pg" && $(wc -l <<<"$pg") -eq 1 ]] || { echo "找不到正在运行的数据库容器:先把数据库恢复再重试" >&2; return 1; }
  exists=$(docker exec "$pg" psql -X -q -At -v ON_ERROR_STOP=1 -U actiwave -d actiwave \
    -c "select to_regclass('public.content_migrations') is not null") || { echo "查不了库:先把数据库恢复再重试" >&2; return 1; }
  case "$exists" in
    f) ;;
    t)
      count=$(docker exec "$pg" psql -X -q -At -v ON_ERROR_STOP=1 -U actiwave -d actiwave \
        -c "select count(*) from content_migrations") || { echo "查不了库:先把数据库恢复再重试" >&2; return 1; }
      [[ "$count" == 0 ]] || { echo "库里已经有完成的内容迁移,要部署的这个版本没有检查脚本(是首批上线之前的旧版本):不部署" >&2; return 1; } ;;
    *) echo "看不懂查询结果" >&2; return 1 ;;
  esac
  if [[ -d "$LAUNCHES_DIR" ]]; then
    while IFS= read -r name; do
      [[ -e "$LAUNCHES_DIR/$name/switch-unfinished" ]] && { echo "上线记录 $name 的切换没有收场:先跑 actiwave-launch recover" >&2; return 1; }
    done < <(find "$LAUNCHES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | { grep -E '^[0-9]{8}T[0-9]{6}Z' || true; })
  fi
  return 0
}

step "部署前检查(同步源码之前)"
if [[ -f "$INCOMING/src/scripts/launch/precheck.sh" ]]; then
  bash "$INCOMING/src/scripts/launch/precheck.sh" || { echo "部署前检查没过,什么都没动" >&2; exit 6; }
else
  builtin_precheck || { echo "部署前检查没过,什么都没动" >&2; exit 6; }
  echo "   兜底检查通过"
fi

# ---- 退出时的统一恢复 ----
# 记下正在运行的各服务用的镜像 id(没在运行的用当前默认标签),写进恢复记号文件;
# 切换脚本在重建容器或交给系统任务之前把这个文件拿走,之后退出就不再恢复
image_of() {
  local svc=$1 ref=$2 cid
  cid=$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$svc" \
    --filter "label=com.docker.compose.oneoff=False" | head -n 1)
  if [[ -n "$cid" ]]; then docker inspect -f '{{.Image}}' "$cid"; else docker image inspect -f '{{.Id}}' "$ref" 2>/dev/null || true; fi
}
restore_running() {
  local svc ref id cur short ok=1 tagged
  echo "== [$(date '+%F %T')] 部署没走到重建容器就退出了,恢复镜像标签和源码目录"
  while IFS='=' read -r svc id; do
    [[ -n "$id" ]] || continue
    case "$svc" in toolbox) ref=actiwave-toolbox:current ;; *) ref="actiwave-prod-$svc:latest" ;; esac
    docker image tag "$id" "$ref" && echo "   $ref → $id"
  done <"$RESTORE_FILE"
  cur=$(cat "$RUNNING_POINTER" 2>/dev/null || true)
  if [[ -z "$cur" || ! -f "$cur/COMMIT" || ! -d "$cur/src" ]]; then
    echo "   没有「正在运行的这一版」,源码目录留在原地"; return 0
  fi
  short=$(head -c 7 "$cur/COMMIT")
  for svc in server web agent builder; do
    id=$(sed -n "s/^$svc=//p" "$RESTORE_FILE")
    tagged=$(docker image inspect -f '{{.Id}}' "actiwave-prod-$svc:$short" 2>/dev/null || true)
    [[ -n "$id" && "$id" == "$tagged" ]] || ok=0
  done
  if (( ok == 1 )); then
    rsync -a --delete "$cur/src/" "$REMOTE_DIR/src/" && echo "   源码目录已恢复成 $short"
  else
    echo "   「正在运行的这一版」($short)和正在运行的镜像对不上,源码目录留在原地"
  fi
}
on_exit() {
  local rc=$?
  set +e
  if [[ -f "$RESTORE_FILE" ]]; then
    restore_running >>"$RESTORE_LOG" 2>&1
    rm -f "$RESTORE_FILE"
    echo "已把镜像标签和源码目录恢复成正在运行的那一版(细节见 $RESTORE_LOG)" >&2
  fi
  exit "$rc"
}
on_signal() { trap '' TERM HUP INT; exit "$1"; }
# 给终止、挂断信号另设处理:bash 等正在执行的那条命令结束之后才处理信号,恢复不会和同步、加载镜像同时进行
trap 'on_signal 143' TERM
trap 'on_signal 129' HUP
trap 'on_signal 130' INT
trap '' PIPE
trap on_exit EXIT

rm -f "$RESTORE_FILE.handed-over"
{
  for svc in server web agent builder; do echo "$svc=$(image_of "$svc" "actiwave-prod-$svc:latest")"; done
  echo "toolbox=$(image_of toolbox actiwave-toolbox:current)"
} >"$RESTORE_FILE.tmp"
mv -f "$RESTORE_FILE.tmp" "$RESTORE_FILE"

step "同步源码 → $REMOTE_DIR/src"
rsync -a --delete --no-owner --no-group "$INCOMING/src/" "$REMOTE_DIR/src/"
cd "$REMOTE_DIR/src"

step "保留回滚标签"
for service in server web agent builder; do
  image=$($COMPOSE images -q "$service" 2>/dev/null || true)
  if [[ -n "$image" ]]; then docker image tag "$image" "actiwave-rollback/$service:previous"; fi
done

step "加载镜像"
gunzip -c "$INCOMING/images.tar.gz" | docker load

# 工具箱(ADR-070)不随 CI 打包上传:版本号(apps/toolbox/VERSION)变了才在本机构建一次,
# 旧版本标签保留(prune -f 只清悬空镜像),回滚时把 current 指回旧版本即可
TOOLBOX_VERSION=$(tr -dc '0-9A-Za-z._-' < apps/toolbox/VERSION)
if ! docker image inspect "actiwave-toolbox:v$TOOLBOX_VERSION" >/dev/null 2>&1; then
  step "构建工具箱 v$TOOLBOX_VERSION(版本变化才建)"
  docker build -t "actiwave-toolbox:v$TOOLBOX_VERSION" apps/toolbox
fi
docker image tag "actiwave-toolbox:v$TOOLBOX_VERSION" actiwave-toolbox:current

if [[ -f scripts/launch/switch.sh ]]; then
  step "转交切换脚本"
  ACTIWAVE_RESTORE_FILE="$RESTORE_FILE" bash scripts/launch/switch.sh "$COMMIT"
else
  step "可选备份 + 迁移 + seed"
  "$REMOTE_DIR/src/scripts/backup.sh" predeploy
  $COMPOSE run --rm server node scripts/migrate.mjs
  $COMPOSE run --rm server node scripts/seed.mjs
  rm -f "$RESTORE_FILE"   # 从这里起重建容器,退出时不再恢复
  step "切换服务"
  $COMPOSE up -d --no-build --wait
  step "验证"
  curl -sf -H "Host: $DOMAIN" http://127.0.0.1/api/health/deep >/dev/null
  echo "   源站 80 OK(deep)"
fi
rm -f "$RESTORE_FILE"

step "存「正在运行的这一版」"
cur=$(cat "$RUNNING_POINTER" 2>/dev/null || true)
if [[ -n "$cur" && -f "$cur/COMMIT" && "$(cat "$cur/COMMIT")" == "$COMMIT" ]]; then
  echo "   已经是 ${COMMIT:0:7}"
else
  install -d -m 700 "$RUNNING_DIR"
  tmp=$(mktemp -d "$RUNNING_DIR/.tmp-XXXXXX")
  cp -a "$REMOTE_DIR/src" "$tmp/src"
  echo "$COMMIT" >"$tmp/COMMIT.tmp" && mv "$tmp/COMMIT.tmp" "$tmp/COMMIT"
  new="$RUNNING_DIR/$(date -u +%Y%m%dT%H%M%SZ)-${COMMIT:0:7}"
  mv "$tmp" "$new"
  echo "$new" >"$RUNNING_POINTER.tmp" && mv -f "$RUNNING_POINTER.tmp" "$RUNNING_POINTER"
  for d in "$RUNNING_DIR"/* "$RUNNING_DIR"/.tmp-*; do
    if [[ -d "$d" && "$d" != "$new" ]]; then rm -rf "$d"; fi
  done
  echo "   已存 ${COMMIT:0:7}"
fi

echo "$COMMIT" > "$REMOTE_DIR/RELEASE_COMMIT"
rm -f "$INCOMING/images.tar.gz"
docker image prune -f >/dev/null
step "完成 $COMMIT"
