#!/usr/bin/env bash
#
# 凌波本地控制脚本
#
# 用法: ./scripts/run.sh [--location=local|docker] [--action=start|stop|restart|test|deploy]
#       [--server=user@host(deploy 专用,透传给 deploy.sh)]
# 默认: --location=local --action=restart
#
# location:
#   local   应用本机跑(开发态,热重载);基础设施用 docker(开发库 :5432)
#   docker  本地全容器栈(与生产同镜像 + nginx 入口):http://localhost:8080
#           用于发布前在本地验证生产形态;与 local 栈互不占端口,可并行
#
# action:
#   start    启动(已在运行则拒绝)
#   stop     停止(local:按进程树停 + 孤儿与端口兜底;docker:compose down,数据卷保留)
#   restart  stop + start
#   test     跑全仓测试(仅 local;e2e 自动用独立 actiwave_test 开发库)
#   deploy   发布到远端生产(转调 scripts/deploy.sh;服务器地址用 --server= 指定,
#            当前生产地址见 ../memory/production-server.md)
#
set -euo pipefail

LOCATION="local"
ACTION="restart"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOG_DIR="$ROOT/tmp"
DEV_LOG="$LOG_DIR/dev.log"
PID_FILE="$LOG_DIR/dev.pids"
APP_PORTS=(3001 3002)
LOCAL_COMPOSE="docker/docker-compose.local.yml"

usage() {
  awk 'NR>=3 { if ($0 ~ /^#/) { sub(/^# ?/, ""); print } else exit }' "$0"
  exit 1
}

# ---------- 参数解析 ----------
DEPLOY_SERVER=""
for arg in "$@"; do
  case "$arg" in
    --location=*) LOCATION="${arg#*=}" ;;
    --action=*)   ACTION="${arg#*=}" ;;
    --server=*)   DEPLOY_SERVER="${arg#*=}" ;;
    -h|--help)    usage ;;
    *)            echo "未知参数: $arg"; usage ;;
  esac
done

[[ "$LOCATION" == "local" || "$LOCATION" == "docker" ]] || { echo "✗ location 只能是 local|docker"; exit 1; }
[[ "$ACTION" == "start" || "$ACTION" == "stop" || "$ACTION" == "restart" || "$ACTION" == "test" || "$ACTION" == "deploy" ]] || { echo "✗ action 只能是 start|stop|restart|test|deploy"; exit 1; }
if [[ "$ACTION" == "test" && "$LOCATION" == "docker" ]]; then
  echo "✗ test 仅支持 --location=local(e2e 连的是开发库 actiwave_test,与 docker 栈无关)"
  exit 1
fi
# deploy 与 location 无关(目标是远端服务器),为避免歧义只接受 local
if [[ "$ACTION" == "deploy" && "$LOCATION" == "docker" ]]; then
  echo "✗ deploy 是远端发布,与本地 docker 栈无关;请用 ./scripts/run.sh --action=deploy"
  exit 1
fi

cd "$ROOT"
mkdir -p "$LOG_DIR"

# ---------- 基础设施 ----------
ensure_docker() {
  if docker info >/dev/null 2>&1; then return 0; fi
  echo "… Docker daemon 未运行,尝试拉起 Docker Desktop"
  open -a Docker
  for _ in $(seq 1 45); do
    docker info >/dev/null 2>&1 && return 0
    sleep 2
  done
  echo "✗ Docker daemon 90s 内未就绪,请手动启动 Docker Desktop 后重试"
  exit 1
}

ensure_db() {
  ensure_docker
  echo "… 启动 Postgres(开发库)"
  pnpm db:up >/dev/null 2>&1
}

# 轮询某个 URL 直到 2xx/3xx;用 localhost 而非 127.0.0.1 —— vite 6 只绑 IPv6 的 ::1
wait_http() {
  local url="$1" label="$2"
  for _ in $(seq 1 60); do
    if curl -sf -o /dev/null "$url"; then
      echo "  ✓ $label 就绪"
      return 0
    fi
    sleep 1
  done
  echo "  ✗ $label 60s 未就绪"
  return 1
}

# ---------- local:应用本机跑 ----------
is_running_local() {
  curl -sf -o /dev/null http://localhost:3001/api/health
}

# 进程树:先收集全部后代(叶子在前),父进程一死子进程就改挂 launchd,之后再也找不回来
tree_pids() {
  local pid=$1 child
  for child in $(pgrep -P "$pid" 2>/dev/null || true); do
    tree_pids "$child"
  done
  echo "$pid"
}

# 先 TERM 整棵树让 watcher 自行收尾,5 秒后仍在的再 KILL
kill_pids() {
  (( $# )) || return 0
  kill "$@" 2>/dev/null || true
  local i alive
  for i in 1 2 3 4 5 6 7 8 9 10; do
    alive=()
    for p in "$@"; do kill -0 "$p" 2>/dev/null && alive+=("$p"); done
    (( ${#alive[@]} )) || return 0
    sleep 0.5
  done
  kill -9 "${alive[@]}" 2>/dev/null || true
}

# 孤儿兜底:父进程已是 launchd(ppid=1)、工作目录在本仓库内的开发进程(旧版 stop 留下的 turbo、tsup --watch 等)
orphan_pids() {
  local pid cwd
  for pid in $(ps -Ao pid=,ppid=,command= | awk '$2 == 1 && $3 ~ /(node|turbo|esbuild)$/ { print $1 }'); do
    cwd="$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')"
    if [[ "$cwd" == "$ROOT" || "$cwd" == "$ROOT"/* ]]; then tree_pids "$pid"; fi
  done
  return 0
}

do_stop_local() {
  local killed=() pids=()
  if [[ -f "$PID_FILE" ]]; then
    for pid in $(cat "$PID_FILE"); do
      if kill -0 "$pid" 2>/dev/null; then
        pids+=($(tree_pids "$pid"))
        killed+=("pid:$pid")
      fi
    done
    rm -f "$PID_FILE"
  fi
  # 后台启动的 pnpm dev 本身也挂在 launchd 下,扫描会再遇到它:已在 PID 文件那棵树里的不重复计
  local orphans=() o
  for o in $(orphan_pids); do
    [[ " ${pids[*]-} " == *" $o "* ]] || orphans+=("$o")
  done
  if (( ${#orphans[@]} )); then
    pids+=("${orphans[@]}")
    killed+=("孤儿进程 ${#orphans[@]} 个")
  fi
  (( ${#pids[@]} )) && kill_pids "${pids[@]}"
  # 端口兜底:pnpm dev 的子进程可能比父进程活得久(踩过)
  for port in "${APP_PORTS[@]}"; do
    local port_pids
    port_pids="$(lsof -ti :"$port" -sTCP:LISTEN 2>/dev/null || true)"
    if [[ -n "$port_pids" ]]; then
      kill_pids $port_pids
      killed+=(":${port}")
    fi
  done
  if (( ${#killed[@]} )); then
    echo "✓ 已停止: ${killed[*]}"
  else
    echo "– 本来就没在运行"
  fi
}

do_start_local() {
  if is_running_local; then
    echo "✗ 已有服务在跑(:3001 有响应)。要重启请用 restart,或先 stop"
    exit 1
  fi
  ensure_db
  echo "… 后台启动 pnpm dev(日志: ${DEV_LOG#$ROOT/})"
  nohup pnpm dev >"$DEV_LOG" 2>&1 &
  echo $! > "$PID_FILE"
  local ok=0
  wait_http http://localhost:3001/api/health "server(:3001)" && ok=$((ok+1))
  wait_http http://localhost:3002/      "web(:3002)"    && ok=$((ok+1))
  if (( ok == 2 )); then
    echo "✓ 全部就绪(web 含消费端/创作端/管理端,按角色进入)· 看日志: tail -f ${DEV_LOG#$ROOT/} · 停止: ./scripts/run.sh --action=stop"
    return 0
  fi
  echo "  最近日志:"
  tail -15 "$DEV_LOG" | sed 's/^/    /'
  do_stop_local
  exit 1
}

# ---------- docker:本地全容器栈(与生产同镜像) ----------
is_running_docker() {
  curl -sf -o /dev/null http://localhost:8080/api/health
}

do_stop_docker() {
  ensure_docker
  docker compose -f "$LOCAL_COMPOSE" down >/dev/null 2>&1 \
    && echo "✓ 本地 docker 栈已停止(数据卷保留)" \
    || echo "– 本来就没在运行"
}

do_start_docker() {
  if is_running_docker; then
    echo "✗ 本地 docker 栈已在跑(:8080 有响应)。要重启请用 restart,或先 stop"
    exit 1
  fi
  ensure_docker
  echo "… 构建生产镜像(server/web)(首次较慢)"
  docker compose -f "$LOCAL_COMPOSE" build --quiet
  echo "… 启动容器"
  docker compose -f "$LOCAL_COMPOSE" up -d >/dev/null
  echo "… 迁移(SQL + 内容迁移并开放)+ seed(幂等;管理员 admin/admin12345,仅本地栈)"
  docker compose -f "$LOCAL_COMPOSE" run --rm --no-deps server node scripts/migrate.mjs --content 2>/dev/null | sed 's/^/    /'
  docker compose -f "$LOCAL_COMPOSE" run --rm --no-deps server node scripts/seed.mjs 2>/dev/null | sed 's/^/    /'
  if wait_http http://localhost:8080/api/health "nginx→server→postgres 链路(:8080)"; then
    echo "✓ 本地 docker 栈就绪:"
    echo "    站点    http://localhost:8080/(消费端 /create /admin 按角色进入)"
    echo "    api     http://localhost:8080/api/health"
    echo "  停止: ./scripts/run.sh --location=docker --action=stop(数据卷保留,彻底重置加 down -v)"
    return 0
  fi
  echo "  最近的容器日志:"
  docker compose -f "$LOCAL_COMPOSE" logs --tail 20 server 2>/dev/null | sed 's/^/    /'
  do_stop_docker
  exit 1
}

# ---------- 动作 ----------
do_test() {
  ensure_db
  echo "… 跑全仓测试"
  pnpm test
}

case "$LOCATION:$ACTION" in
  local:start)    do_start_local ;;
  local:stop)     do_stop_local ;;
  local:restart)  do_stop_local; do_start_local ;;
  local:test)     do_test ;;
  local:deploy)   exec "$ROOT/scripts/deploy.sh" ${DEPLOY_SERVER:+--server="$DEPLOY_SERVER"} ;;
  docker:start)   do_start_docker ;;
  docker:stop)    do_stop_docker ;;
  docker:restart) do_stop_docker; do_start_docker ;;
esac
