#!/usr/bin/env bash
#
# 千幕本地控制脚本
#
# 用法: ./scripts/run.sh [--location=local|docker] [--env=dev|test|prod] [--action=start|stop|restart|test]
# 默认: --location=local --env=dev --action=restart
#
# 语义:
#   start    确保 Docker/Postgres 就绪 → 后台启动 pnpm dev(server:3001 studio:5173 web:3002)
#   stop     杀掉记录的进程,并按端口兜底清理(防孤儿进程)
#   restart  stop + start
#   test     确保 Postgres 就绪 → 跑全仓测试(e2e 自动用独立 qianmu_test 库)
#
set -euo pipefail

LOCATION="local"
ENV_NAME="dev"
ACTION="restart"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOG_DIR="$ROOT/tmp"
DEV_LOG="$LOG_DIR/dev.log"
PID_FILE="$LOG_DIR/dev.pids"
APP_PORTS=(3001 5173 3002)

usage() {
  sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
}

# ---------- 参数解析 ----------
for arg in "$@"; do
  case "$arg" in
    --location=*) LOCATION="${arg#*=}" ;;
    --env=*)      ENV_NAME="${arg#*=}" ;;
    --action=*)   ACTION="${arg#*=}" ;;
    -h|--help)    usage ;;
    *)            echo "未知参数: $arg"; usage ;;
  esac
done

[[ "$LOCATION" == "local" || "$LOCATION" == "docker" ]] || { echo "✗ location 只能是 local|docker"; exit 1; }
[[ "$ENV_NAME" == "dev" || "$ENV_NAME" == "test" || "$ENV_NAME" == "prod" ]] || { echo "✗ env 只能是 dev|test|prod"; exit 1; }
[[ "$ACTION" == "start" || "$ACTION" == "stop" || "$ACTION" == "restart" || "$ACTION" == "test" ]] || { echo "✗ action 只能是 start|stop|restart|test"; exit 1; }

# ---------- 支持矩阵(空壳参数诚实报错,不假装) ----------
if [[ "$LOCATION" == "docker" ]]; then
  echo "✗ location=docker 尚未支持:应用还没有 Dockerfile(按计划 M4 前后容器化,开发态应用本机跑)"
  exit 1
fi
if [[ "$ENV_NAME" == "prod" ]]; then
  echo "✗ env=prod 尚未支持:生产环境与部署配置还不存在"
  exit 1
fi
if [[ "$ENV_NAME" == "test" && "$ACTION" != "test" ]]; then
  echo "✗ env=test 仅对 --action=test 有意义(测试自动连 qianmu_test 库)"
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
  echo "… 启动 Postgres"
  pnpm db:up >/dev/null 2>&1
}

# ---------- 动作 ----------
do_stop() {
  local killed=()
  if [[ -f "$PID_FILE" ]]; then
    for pid in $(cat "$PID_FILE"); do
      if kill -0 "$pid" 2>/dev/null; then
        kill -9 "$pid" 2>/dev/null || true
        killed+=("pid:$pid")
      fi
    done
    rm -f "$PID_FILE"
  fi
  # 端口兜底:pnpm dev 的子进程可能比父进程活得久(踩过)
  for port in "${APP_PORTS[@]}"; do
    local pids
    pids="$(lsof -ti :"$port" 2>/dev/null || true)"
    if [[ -n "$pids" ]]; then
      echo "$pids" | xargs kill -9 2>/dev/null || true
      killed+=(":${port}")
    fi
  done
  if (( ${#killed[@]} )); then
    echo "✓ 已停止: ${killed[*]}"
  else
    echo "– 本来就没在运行"
  fi
}

is_running() {
  curl -sf -o /dev/null http://localhost:3001/api/health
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
  echo "  ✗ $label 60s 未就绪,最近日志:"
  tail -15 "$DEV_LOG" | sed 's/^/    /'
  return 1
}

do_start() {
  if is_running; then
    echo "✗ 已有服务在跑(:3001 有响应)。要重启请用 restart,或先 stop"
    exit 1
  fi
  ensure_db
  echo "… 后台启动 pnpm dev(日志: ${DEV_LOG#$ROOT/})"
  NODE_ENV="$ENV_NAME" nohup pnpm dev >"$DEV_LOG" 2>&1 &
  echo $! > "$PID_FILE"
  local ok=0
  wait_http http://localhost:3001/api/health "server(:3001)" && ok=$((ok+1))
  wait_http http://localhost:5173/      "studio(:5173)" && ok=$((ok+1))
  wait_http http://localhost:3002/      "web(:3002)"    && ok=$((ok+1))
  if (( ok == 3 )); then
    echo "✓ 全部就绪(env=$ENV_NAME)· 看日志: tail -f ${DEV_LOG#$ROOT/} · 停止: ./scripts/run.sh --action=stop"
    return 0
  fi
  do_stop
  exit 1
}

do_test() {
  ensure_db
  echo "… 跑全仓测试"
  pnpm test
}

case "$ACTION" in
  start)   do_start ;;
  stop)    do_stop ;;
  restart) do_stop; do_start ;;
  test)    do_test ;;
esac
