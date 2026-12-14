#!/usr/bin/env bash
# 在一台专用 Linux 机器上安装 GitHub Actions 组织级自托管 runner,给组织里的私有仓库跑 CI(ADR-077)。
# 以 root 执行:
#   sudo bash install-ci-runner.sh
# 开头会提示粘贴注册令牌:GitHub 组织 Settings → Actions → Runners → New runner → New self-hosted runner,
# 页面上 ./config.sh 那行 --token 后面的一串(1 小时内有效,只用于注册)。令牌不回显、不写入任何文件或日志。
# 也可以从管道传入令牌(第一行),例如在有组织管理员权限的电脑上:
#   gh api -X POST orgs/Cloud-Reverie/actions/runners/registration-token --jq .token \
#     | ssh <机器> 'sudo bash install-ci-runner.sh'
# 只装依赖和 runner 程序、先不注册:sudo RUNNER_PREPARE_ONLY=1 bash install-ci-runner.sh
#
# 只装在专用机器上:CI 会执行仓库代码和 npm 依赖的安装脚本,runner 用户在 docker 组里,权限等同 root。
# 不要装在生产机、密码库(Vaultwarden)所在的机器或存放其他密钥的机器上。
#
# 可选环境变量:
#   RUNNER_ORG      组织名,默认 Cloud-Reverie
#   RUNNER_NAME     runner 名字,默认「主机名-ci」
#   RUNNER_LABELS   附加标签(逗号分隔),默认 ci;工作流用 ["self-hosted","ci"] 选中它
# 可重复执行:已注册过就只检查依赖和服务,不重新注册。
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

echo "== 1/6 安装依赖(Docker、git、gh、ffmpeg 等)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
  ca-certificates curl jq git tar gzip unzip zstd ffmpeg docker.io libicu-dev libkrb5-3 zlib1g >/dev/null
# 以下两个包有的发行版没有,装不上不中止:gh 给 CI 查 PR 记录用,docker-buildx 给 docker/setup-buildx-action 用
for pkg in gh docker-buildx; do
  apt-get install -y -qq --no-install-recommends "$pkg" >/dev/null 2>&1 || echo "   警告:装不上 $pkg,用到它的 CI 步骤会失败" >&2
done
systemctl enable --now docker >/dev/null

echo "== 2/6 准备 runner 用户 $RUNNER_USER"
id -u "$RUNNER_USER" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$RUNNER_USER"
usermod -aG docker "$RUNNER_USER"
# 有的 CI 步骤要 sudo apt-get(如 playwright --with-deps)。runner 用户已在 docker 组(等同 root),这里不额外扩大权限
cat > /etc/sudoers.d/ghrunner <<EOF
$RUNNER_USER ALL=(root) NOPASSWD: /usr/bin/apt-get, /usr/bin/apt
EOF
chmod 440 /etc/sudoers.d/ghrunner
visudo -cf /etc/sudoers.d/ghrunner >/dev/null

# 内存小于 16G 且没有交换分区时加 4G 交换文件,防止构建时被 OOM 杀掉
if [ -z "$(swapon --show=NAME --noheadings)" ] && [ "$(awk '/MemTotal/{print int($2/1024/1024)}' /proc/meminfo)" -lt 16 ]; then
  echo "   加 4G 交换文件 /swapfile-ci"
  fallocate -l 4G /swapfile-ci && chmod 600 /swapfile-ci && mkswap -q /swapfile-ci && swapon /swapfile-ci
  grep -q '^/swapfile-ci ' /etc/fstab || echo '/swapfile-ci none swap sw 0 0' >> /etc/fstab
fi

echo "== 3/6 检查容器能连外网"
docker run --rm mirror.gcr.io/library/alpine:3 wget -q --spider https://api.github.com \
  || { echo "容器连不上外网:检查防火墙(iptables 的 FORWARD 规则)" >&2; exit 1; }

if [ -f "$RUNNER_DIR/.runner" ]; then
  echo "== 4/6 已注册过,跳过下载;5/6 跳过注册"
elif [ -x "$RUNNER_DIR/config.sh" ]; then
  echo "== 4/6 runner 程序已在 $RUNNER_DIR,跳过下载"
else
  echo "== 4/6 下载最新 runner 并校验 SHA-256"
  release=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest)
  version=$(jq -r .tag_name <<<"$release"); version=${version#v}
  file="actions-runner-linux-$ARCH-$version.tar.gz"
  # 发布说明里每个包一行:「文件名 + SHA-256」,取这一行里的 64 位十六进制串
  expected=$(jq -r .body <<<"$release" | grep -F "$file" | grep -o '[0-9a-f]\{64\}' | head -1 || true)
  [[ $expected =~ ^[0-9a-f]{64}$ ]] || { echo "发布说明里找不到 $file 的校验值,未继续" >&2; exit 1; }
  tmp=$(mktemp -d)
  curl -fsSL -o "$tmp/$file" "https://github.com/actions/runner/releases/download/v$version/$file"
  echo "$expected  $tmp/$file" | sha256sum --check --quiet
  install -d -o "$RUNNER_USER" -g "$RUNNER_USER" "$RUNNER_DIR"
  tar -xzf "$tmp/$file" -C "$RUNNER_DIR"
  chown -R "$RUNNER_USER:$RUNNER_USER" "$RUNNER_DIR"
  rm -rf "$tmp"
  echo "   runner $version 已解压到 $RUNNER_DIR"
fi

if [ "$PREPARE_ONLY" = 1 ] && [ ! -f "$RUNNER_DIR/.runner" ]; then
  echo
  echo "准备完成(依赖、Docker、runner 程序都已就绪),还没注册。"
  echo "注册:再跑一次 sudo bash $0,按提示粘贴令牌。"
  exit 0
fi

if [ ! -f "$RUNNER_DIR/.runner" ]; then
  echo "== 5/6 注册到 https://github.com/$ORG"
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

echo "== 6/6 安装为系统服务并启动"
cd "$RUNNER_DIR"
if [ -z "$(systemctl list-unit-files 'actions.runner.*' --no-legend)" ]; then
  ./svc.sh install "$RUNNER_USER" >/dev/null
fi
./svc.sh start >/dev/null || true
sleep 3
unit=$(systemctl list-units 'actions.runner.*' --all --no-legend --plain | awk '{print $1}' | head -1)
systemctl is-active --quiet "$unit" || { echo "服务没起来,查看:journalctl -u $unit -n 50" >&2; exit 1; }

# 每周清理一周没用过的镜像、构建缓存和停止的容器,防止磁盘被 CI 占满
cat > /etc/cron.d/ci-runner-prune <<'EOF'
# 自托管 CI runner(ADR-077):每周一 04:00 清理 Docker 残留
0 4 * * 1 root docker system prune -af --filter until=168h >/dev/null 2>&1; docker volume prune -f >/dev/null 2>&1
EOF

echo
echo "完成:服务 $unit 正在运行。"
echo "下一步:"
echo "  1. 在 GitHub 组织 Settings → Actions → Runners 里确认 $NAME 显示 Idle。"
echo "  2. 在要使用它的仓库 Settings → Secrets and variables → Actions → Variables 新建变量"
echo "     CI_RUNS_ON = [\"self-hosted\",\"ci\"]"
echo "  3. 机器离线时删掉这个变量,CI 自动回到 GitHub 托管机器。"
