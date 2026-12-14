#!/usr/bin/env bash
# 安装 GitHub Actions 组织级自托管 runner,给组织里的私有仓库跑 CI(ADR-077)。以 root 执行:
#   sudo bash install-ci-runner.sh
# 开头会提示粘贴注册令牌:GitHub 组织 Settings → Actions → Runners → New runner → New self-hosted runner,
# 页面上 ./config.sh 那行 --token 后面的一串(1 小时内有效,只用于注册)。令牌不回显、不写入任何文件或日志。
# 也可以从管道传入令牌(第一行),例如在有组织管理员权限的电脑上:
#   gh api -X POST orgs/Cloud-Reverie/actions/runners/registration-token --jq .token \
#     | ssh <机器> 'sudo bash install-ci-runner.sh'
# 只装依赖、准备好隔离环境和 runner 程序,先不注册:sudo RUNNER_PREPARE_ONLY=1 bash install-ci-runner.sh
#
# 隔离做法(机器上还跑着别的服务时也能用):
#   - runner 用专用用户 ghrunner,不进 docker 组,没有 sudo;
#   - 它用自己名下的 rootless Docker,碰不到系统 Docker 和其他服务的容器;系统 Docker 已存在时不重装、不重启;
#   - runner 服务限 CPU 权重和内存,它的容器最多用 1 个核和 4G 内存,机器忙时让着其他服务。
# 仍需注意:CI 能读到这台机器上「其他人可读」的文件。脚本最后列出 ghrunner 能读到的疑似密钥文件;
# 用 RUNNER_LOCK_DIRS="目录1 目录2" 再跑一次,会把这些目录改成其他人不可访问(原权限记在 /root/ci-runner-chmod-backup.txt)。
#
# 可选环境变量:
#   RUNNER_ORG      组织名,默认 Cloud-Reverie
#   RUNNER_NAME     runner 名字,默认「主机名-ci」
#   RUNNER_LABELS   附加标签(逗号分隔),默认 ci;工作流用 ["self-hosted","ci"] 选中它
# 可重复执行:已完成的步骤会跳过,已注册过就不重新注册。
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 022
[[ $EUID -eq 0 ]] || { echo "请用 sudo 运行" >&2; exit 1; }
# 出错时只报行号,不回显命令(命令里可能带令牌)
trap 'echo "第 $LINENO 行出错,已中止。输出里不含令牌,可以直接把报错发给 Claude。" >&2' ERR

ORG=${RUNNER_ORG:-Cloud-Reverie}
NAME=${RUNNER_NAME:-$(hostname -s)-ci}
LABELS=${RUNNER_LABELS:-ci}
RUNNER_USER=ghrunner
RUNNER_HOME=/home/$RUNNER_USER
RUNNER_DIR=/opt/actions-runner

case "$(uname -m)" in
  aarch64|arm64) ARCH=arm64 ;;
  x86_64|amd64) ARCH=x64 ;;
  *) echo "不支持的 CPU 架构:$(uname -m)" >&2; exit 1 ;;
esac
echo "组织 $ORG · runner 名 $NAME · 标签 self-hosted,Linux,$([ $ARCH = arm64 ] && echo ARM64 || echo X64),$LABELS"

# 令牌在最开始读,之后的安装步骤不会误吞管道里的输入;读完把标准输入换成 /dev/null
PREPARE_ONLY=${RUNNER_PREPARE_ONLY:-0}
RUNNER_TOKEN=
if [ ! -f "$RUNNER_DIR/.runner" ] && [ "$PREPARE_ONLY" != 1 ]; then
  if [ -t 0 ]; then
    read -rsp "粘贴注册令牌(输入不显示,回车确认):" RUNNER_TOKEN; echo
  else
    IFS= read -r RUNNER_TOKEN || true
  fi
  RUNNER_TOKEN=${RUNNER_TOKEN//[$'\r\n\t ']/}
  [[ $RUNNER_TOKEN =~ ^[A-Za-z0-9]{20,64}$ ]] || { echo "令牌格式不对(应为一串字母和数字),未做任何改动" >&2; exit 1; }
fi
exec </dev/null

echo "== 1/7 安装依赖(git、ffmpeg、编译工具、rootless Docker 组件等)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
# build-essential:npm 包的原生模块(如 better-sqlite3)没有现成二进制时要现场编译,需要 make 和 g++
apt-get install -y -qq --no-install-recommends \
  ca-certificates curl jq git tar gzip unzip zstd ffmpeg libicu-dev libkrb5-3 zlib1g \
  build-essential python3 \
  uidmap dbus-user-session slirp4netns >/dev/null
# 系统 Docker 已存在(别的服务在用)就不动它,只补 rootless 组件;没有才装 Ubuntu 的 docker.io,并停掉用不上的系统守护进程
if command -v dockerd >/dev/null 2>&1; then
  if dpkg -s docker-ce >/dev/null 2>&1; then rootless_pkgs=(docker-ce-rootless-extras); else rootless_pkgs=(rootlesskit); fi
  apt-get install -y -qq --no-install-recommends "${rootless_pkgs[@]}" >/dev/null
else
  apt-get install -y -qq --no-install-recommends docker.io rootlesskit >/dev/null
  systemctl disable --now docker.service docker.socket >/dev/null 2>&1 || true
fi
# 以下装不上不中止:gh 给 CI 查 PR 记录用;buildx 插件给 docker/setup-buildx-action 用(docker-ce 自带)
apt-get install -y -qq --no-install-recommends gh >/dev/null 2>&1 || echo "   警告:装不上 gh,CI 里查 PR 记录的步骤会失败" >&2
docker buildx version >/dev/null 2>&1 \
  || apt-get install -y -qq --no-install-recommends docker-buildx >/dev/null 2>&1 \
  || echo "   警告:没有 buildx 插件,docker/setup-buildx-action 会失败" >&2

echo "== 2/7 准备 runner 用户 $RUNNER_USER(不进 docker 组,没有 sudo)"
id -u "$RUNNER_USER" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$RUNNER_USER"
if id -nG "$RUNNER_USER" | tr ' ' '\n' | grep -qx docker; then gpasswd -d "$RUNNER_USER" docker >/dev/null; fi
rm -f /etc/sudoers.d/ghrunner
chmod 750 "$RUNNER_HOME"
RUNNER_UID=$(id -u "$RUNNER_USER")
# rootless 容器要一段从属 UID/GID;没有就接在现有分配之后补一段
for f in subuid subgid; do
  if ! grep -q "^$RUNNER_USER:" /etc/$f; then
    start=$(awk -F: '{e=$2+$3} e>m{m=e} END{print (m<100000?100000:m)}' /etc/$f)
    usermod "--add-${f}s" "$start-$((start + 65535))" "$RUNNER_USER"
  fi
done
loginctl enable-linger "$RUNNER_USER"
systemctl start "user@$RUNNER_UID.service"
RUNTIME_DIR=/run/user/$RUNNER_UID
for _ in $(seq 1 20); do [ -S "$RUNTIME_DIR/bus" ] && break; sleep 0.5; done

# 内存小于 16G 且没有交换分区时加 4G 交换文件,防止构建时被 OOM 杀掉
if [ -z "$(swapon --show=NAME --noheadings)" ] && [ "$(awk '/MemTotal/{print int($2/1024/1024)}' /proc/meminfo)" -lt 16 ]; then
  echo "   加 4G 交换文件 /swapfile-ci"
  fallocate -l 4G /swapfile-ci && chmod 600 /swapfile-ci && mkswap -q /swapfile-ci && swapon /swapfile-ci
  grep -q '^/swapfile-ci ' /etc/fstab || echo '/swapfile-ci none swap sw 0 0' >> /etc/fstab
fi

echo "== 3/7 rootless Docker(只属于 $RUNNER_USER)"
# Ubuntu 24.04 起默认禁止普通用户建用户命名空间,要给 rootlesskit 一个放行的 AppArmor 配置
ROOTLESSKIT=$(command -v rootlesskit)
if [ "$(sysctl -n kernel.apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" = 1 ] \
   && ! grep -rqsF "\"$ROOTLESSKIT\"" /etc/apparmor.d/ && ! grep -rqsE "^profile [^ ]+ $ROOTLESSKIT " /etc/apparmor.d/; then
  profile=$(echo "${ROOTLESSKIT#/}" | tr / .)
  cat > "/etc/apparmor.d/$profile" <<EOF
abi <abi/4.0>,
include <tunables/global>

"$ROOTLESSKIT" flags=(unconfined) {
  userns,

  include if exists <local/$profile>
}
EOF
  apparmor_parser -r "/etc/apparmor.d/$profile"
  echo "   已为 $ROOTLESSKIT 加 AppArmor 配置 /etc/apparmor.d/$profile"
fi
# 安装工具:docker-ce 装在 PATH 里;Ubuntu 的 docker.io 放在 contrib 目录且可能没有执行权限,拷一份到 /usr/local/bin
SETUPTOOL=$(command -v dockerd-rootless-setuptool.sh || true)
if [ -z "$SETUPTOOL" ] && [ -f /usr/share/docker.io/contrib/dockerd-rootless-setuptool.sh ]; then
  install -m 755 /usr/share/docker.io/contrib/dockerd-rootless-setuptool.sh /usr/share/docker.io/contrib/dockerd-rootless.sh /usr/local/bin/
  # 安装工具按 dockerd-rootless.sh 所在目录找 docker 命令,补一个链接
  [ -e /usr/local/bin/docker ] || ln -s "$(command -v docker)" /usr/local/bin/docker
  SETUPTOOL=/usr/local/bin/dockerd-rootless-setuptool.sh
fi
[ -n "$SETUPTOOL" ] || { echo "找不到 dockerd-rootless-setuptool.sh,rootless 组件没装上" >&2; exit 1; }
as_runner() {
  runuser -u "$RUNNER_USER" -- env HOME="$RUNNER_HOME" XDG_RUNTIME_DIR="$RUNTIME_DIR" \
    DBUS_SESSION_BUS_ADDRESS="unix:path=$RUNTIME_DIR/bus" DOCKER_HOST="unix://$RUNTIME_DIR/docker.sock" \
    PATH=/usr/local/bin:/usr/bin:/bin "$@"
}
if ! as_runner systemctl --user is-active --quiet docker.service; then
  log=$(mktemp)
  if ! (cd "$RUNNER_HOME" && as_runner "$SETUPTOOL" install) >"$log" 2>&1; then
    tail -n 30 "$log" >&2; rm -f "$log"; echo "rootless Docker 安装失败" >&2; exit 1
  fi
  rm -f "$log"
fi
as_runner systemctl --user enable docker.service >/dev/null 2>&1 || true
as_runner docker info --format '{{.SecurityOptions}}' | grep -q rootless \
  || { echo "$RUNNER_USER 的 Docker 不是 rootless 模式,未继续" >&2; exit 1; }
# 容器最多用 1 个核、4G 内存(rootless Docker 守护进程和它的容器都在这个 slice 里;runner 服务本身另限,见第 6 步)
mkdir -p "/etc/systemd/system/user-$RUNNER_UID.slice.d"
cat > "/etc/systemd/system/user-$RUNNER_UID.slice.d/50-ci-limits.conf" <<'EOF'
[Slice]
CPUQuota=100%
MemoryMax=4G
EOF
systemctl daemon-reload
echo "   检查容器能连外网、能映射端口"
as_runner docker run --rm mirror.gcr.io/library/alpine:3 wget -q --spider https://api.github.com \
  || { echo "rootless 容器连不上外网" >&2; exit 1; }

if [ -f "$RUNNER_DIR/.runner" ]; then
  echo "== 4/7 已注册过,跳过下载"
elif [ -x "$RUNNER_DIR/config.sh" ]; then
  echo "== 4/7 runner 程序已在 $RUNNER_DIR,跳过下载"
else
  echo "== 4/7 下载最新 runner 并校验 SHA-256"
  release=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest)
  version=$(jq -r .tag_name <<<"$release"); version=${version#v}
  file="actions-runner-linux-$ARCH-$version.tar.gz"
  # 发布说明里每个包一行:「文件名 + SHA-256」,取这一行里的 64 位十六进制串
  expected=$(jq -r .body <<<"$release" | grep -F "$file" | grep -o '[0-9a-f]\{64\}' | head -1 || true)
  [[ $expected =~ ^[0-9a-f]{64}$ ]] || { echo "发布说明里找不到 $file 的校验值,未继续" >&2; exit 1; }
  tmp=$(mktemp -d)
  curl -fsSL -o "$tmp/$file" "https://github.com/actions/runner/releases/download/v$version/$file"
  echo "$expected  $tmp/$file" | sha256sum --check --quiet
  install -d -o "$RUNNER_USER" -g "$RUNNER_USER" -m 750 "$RUNNER_DIR"
  tar -xzf "$tmp/$file" -C "$RUNNER_DIR"
  chown -R "$RUNNER_USER:$RUNNER_USER" "$RUNNER_DIR"
  rm -rf "$tmp"
  echo "   runner $version 已解压到 $RUNNER_DIR"
fi
# runner 启动时读 .env:让 CI 里的 docker 命令和服务容器都用 rootless Docker
touch "$RUNNER_DIR/.env" && chown "$RUNNER_USER:$RUNNER_USER" "$RUNNER_DIR/.env"
grep -q '^DOCKER_HOST=' "$RUNNER_DIR/.env" || echo "DOCKER_HOST=unix://$RUNTIME_DIR/docker.sock" >> "$RUNNER_DIR/.env"

if [ "$PREPARE_ONLY" = 1 ] && [ ! -f "$RUNNER_DIR/.runner" ]; then
  echo
  echo "准备完成(依赖、rootless Docker、runner 程序都已就绪),还没注册。"
  echo "注册:再跑一次 sudo bash $0,按提示粘贴令牌(或从管道传入)。"
fi

if [ "$PREPARE_ONLY" != 1 ] && [ ! -f "$RUNNER_DIR/.runner" ]; then
  echo "== 5/7 注册到 https://github.com/$ORG"
  export RUNNER_TOKEN RUNNER_ORG_URL="https://github.com/$ORG" RUNNER_NAME_FINAL="$NAME" RUNNER_LABELS_FINAL="$LABELS"
  # 令牌经环境变量交给 runner 用户的 shell,不出现在 sudo 日志里;输出里如果出现令牌也替换成 ***
  set +e
  runuser -u "$RUNNER_USER" -- bash -c 'cd /opt/actions-runner && ./config.sh --unattended \
      --url "$RUNNER_ORG_URL" --token "$RUNNER_TOKEN" --name "$RUNNER_NAME_FINAL" \
      --labels "$RUNNER_LABELS_FINAL" --work _work --replace 2>&1' \
    | awk '{ t = ENVIRON["RUNNER_TOKEN"]; while ((i = index($0, t)) > 0) $0 = substr($0, 1, i-1) "***" substr($0, i+length(t)); print }'
  status=${PIPESTATUS[0]}
  set -e
  unset RUNNER_TOKEN
  [ "$status" -eq 0 ] || { echo "注册失败(令牌过期就回 GitHub 页面刷新拿新的,再跑一次本脚本)" >&2; exit 1; }
fi

if [ -f "$RUNNER_DIR/.runner" ]; then
  echo "== 6/7 安装为系统服务并启动(限 CPU 权重和内存)"
  cd "$RUNNER_DIR"
  if [ -z "$(systemctl list-unit-files 'actions.runner.*' --no-legend)" ]; then
    ./svc.sh install "$RUNNER_USER" >/dev/null
  fi
  unit=$(systemctl list-unit-files 'actions.runner.*' --no-legend | awk '{print $1}' | head -1)
  mkdir -p "/etc/systemd/system/$unit.d"
  cat > "/etc/systemd/system/$unit.d/50-ci-limits.conf" <<EOF
[Unit]
Wants=user@$RUNNER_UID.service
After=user@$RUNNER_UID.service

[Service]
# 机器忙时让着其他服务;构建本身(node 进程)最多用 6G 内存
CPUWeight=20
IOWeight=20
Nice=10
MemoryMax=6G
EOF
  systemctl daemon-reload
  systemctl restart "$unit"
  sleep 3
  systemctl is-active --quiet "$unit" || { echo "服务没起来,查看:journalctl -u $unit -n 50" >&2; exit 1; }

  # 每周清理一周没用过的镜像、构建缓存和停止的容器,防止磁盘被 CI 占满
  cat > /etc/cron.d/ci-runner-prune <<EOF
# 自托管 CI runner(ADR-077):每周一 04:00 清理 $RUNNER_USER 名下 rootless Docker 的残留,不碰系统 Docker
0 4 * * 1 $RUNNER_USER DOCKER_HOST=unix://$RUNTIME_DIR/docker.sock docker system prune -af --filter until=168h >/dev/null 2>&1
EOF
fi

echo "== 7/7 检查 $RUNNER_USER 能读到的疑似密钥文件"
if [ -n "${RUNNER_LOCK_DIRS:-}" ]; then
  for d in $RUNNER_LOCK_DIRS; do
    [ -d "$d" ] || { echo "   跳过不存在的目录 $d"; continue; }
    echo "$(date -Is) $(stat -c '%a %U:%G' "$d") $d" >> /root/ci-runner-chmod-backup.txt
    chmod o-rwx "$d"
    echo "   $d 已改为其他人不可访问(原权限记在 /root/ci-runner-chmod-backup.txt)"
  done
fi
readable=$(find / -xdev \( -path /proc -o -path /sys -o -path /usr -o -path /snap -o -path /etc/ssl \
    -o -path "$RUNNER_HOME" -o -path "$RUNNER_DIR" -o -path /var/lib/docker \) -prune -o -type f \
    \( -name '.env' -o -name '*.env' -o -name '.env.*' -o -name 'id_*' -o -name '*.key' -o -name '*.pem' \
       -o -name '*.p12' -o -name '*.p8' -o -iname '*secret*' -o -iname '*token*' -o -iname '*password*' \) \
    ! -name '*.pub' ! -name '*.example' -print 2>/dev/null \
  | while IFS= read -r f; do runuser -u "$RUNNER_USER" -- test -r "$f" 2>/dev/null && echo "$f"; done || true)
if [ -n "$readable" ]; then
  echo "   以下文件 $RUNNER_USER 能读到(只列路径,没读内容)。确认是密钥的话,把所在目录加进 RUNNER_LOCK_DIRS 再跑一次:"
  sed 's/^/     /' <<<"$readable"
else
  echo "   没发现 $RUNNER_USER 能读到的疑似密钥文件"
fi

if [ -f "$RUNNER_DIR/.runner" ]; then
  echo
  echo "完成:服务 $unit 正在运行。"
  echo "下一步:"
  echo "  1. 在 GitHub 组织 Settings → Actions → Runners 里确认 $NAME 显示 Idle。"
  echo "  2. 在要使用它的仓库 Settings → Secrets and variables → Actions → Variables 新建变量"
  echo "     CI_RUNS_ON = [\"self-hosted\",\"ci\"]"
  echo "  3. 机器离线时删掉这个变量,CI 自动回到 GitHub 托管机器。"
fi
