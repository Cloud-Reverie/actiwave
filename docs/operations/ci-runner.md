# 自托管 CI runner(ADR-077)

组织 Cloud-Reverie 的私有仓库共用每月 2,000 分钟 GitHub Actions 免费额度,超出后无付款方式即停用。把最耗分钟的 CI 挪到一台自己的 Linux 机器上跑,不占额度。

## 跑什么、不跑什么

| 工作流 | 跑在哪 | 原因 |
| --- | --- | --- |
| CI(build-test) | 仓库变量 `CI_RUNS_ON` 决定:设了走自托管,没设走 GitHub | 用量最大;切换不用改代码 |
| Deploy | GitHub 托管 ubuntu-latest | 生产镜像是 amd64,ARM 机器上只能模拟构建,太慢 |
| Shell Release | macOS 走已有的自托管 Mac(shell-mac),Windows、安卓走 GitHub | 需要对应系统;安卓的编译工具没有 ARM Linux 版 |
| Shell (Windows)、Check Cloudflare IPs、Verify deploy SSH | GitHub 托管 | 偶尔跑,用量很小 |

## 机器要求与隔离

- CI 会执行仓库代码和 npm 依赖的安装脚本。最好用专用机器;与其他服务同机时(现用的 Oracle 机器上还跑着 Moonwell、RustDesk、Beszel),脚本这样隔离:
  - runner 用专用用户 `ghrunner`,不进 docker 组,没有 sudo;
  - 它用自己名下的 rootless Docker,碰不到系统 Docker 和其他服务的容器;系统 Docker 已存在时不重装、不重启;
  - runner 服务 `CPUWeight=20`、`Nice=10`、`MemoryMax=6G`;rootless Docker 所在的用户 slice `CPUQuota=100%`、`MemoryMax=4G`。
- 隔离挡不住「其他人可读」的文件。脚本最后列出 `ghrunner` 能读到的疑似密钥文件;确认后用 `sudo RUNNER_LOCK_DIRS="/opt/xxx /opt/yyy" bash install-ci-runner.sh` 把所在目录改成其他人不可访问,原权限记在 `/root/ci-runner-chmod-backup.txt`。
- 不要装在生产机或密码库(Vaultwarden)所在的机器上。
- 建议 4G 以上内存(Next 构建 + Postgres 服务容器),脚本会在内存小于 16G 且没有交换分区时加 4G 交换文件。
- runner 没有 sudo:工作流里 `sudo apt-get` 的步骤会失败,依赖由 root 预装(脚本已装 ffmpeg、git、gh,以及编译原生模块用的 build-essential),工作流里先检测已装就跳过。
- 只需出站 HTTPS(runner 主动连 GitHub),不用开入站端口。
- 现用机器:Oracle Always Free(ARM64,2 核 12G,SSH 端口 22222)。ARM 上 CI 构建出来的是 arm64 产物,只用于检查,不进生产。

## 安装

1. 打开 GitHub 组织 Settings → Actions → Runners → New runner → New self-hosted runner,选 Linux,复制 `./config.sh` 那行 `--token` 后面的令牌(1 小时内有效)。
2. 把 `scripts/install-ci-runner.sh` 传到机器上,以 root 运行:

   ```bash
   sudo bash install-ci-runner.sh
   ```

   提示时粘贴令牌(不显示),或在有组织管理员权限的电脑上直接用管道传:`gh api -X POST orgs/Cloud-Reverie/actions/runners/registration-token --jq .token | ssh <机器> 'sudo bash install-ci-runner.sh'`。脚本装依赖,建 `ghrunner` 用户和它的 rootless Docker,下载最新 runner 并校验 SHA-256,注册到组织,装成 systemd 服务并限资源,加每周 Docker 清理任务,最后列出 `ghrunner` 能读到的疑似密钥文件。可重复执行;`RUNNER_PREPARE_ONLY=1` 只准备不注册。
3. 回到 Runners 页面,确认新 runner 显示 Idle。
4. 在仓库 Settings → Secrets and variables → Actions → Variables 新建 `CI_RUNS_ON`,值为 `["self-hosted","ci"]`。下一次 CI 就会跑到这台机器上。

## 切回 GitHub

机器离线、维护或排查问题时,删掉仓库变量 `CI_RUNS_ON`(或改成 `"ubuntu-latest"`),CI 立刻回到 GitHub 托管机器,按分钟计费。已经排队等自托管 runner 的运行要取消后重跑。

## 日常维护

- 服务:`systemctl status 'actions.runner.*'`;日志:`journalctl -u 'actions.runner.*' -n 100`。
- runner 的 Docker:`sudo -u ghrunner XDG_RUNTIME_DIR=/run/user/$(id -u ghrunner) systemctl --user status docker`;看它的容器用 `sudo -u ghrunner DOCKER_HOST=unix:///run/user/$(id -u ghrunner)/docker.sock docker ps`。
- runner 程序会自动更新,不用手动升级。
- 每周一 04:00 清理 `ghrunner` 名下一周没用过的 Docker 镜像和构建缓存(`/etc/cron.d/ci-runner-prune`),不碰系统 Docker。
- 注销:在 Runners 页面点该 runner → Remove 拿到令牌,在机器上 `cd /opt/actions-runner && sudo ./svc.sh uninstall && sudo -u ghrunner ./config.sh remove --token <令牌>`。

## 其他仓库

同一组织的其他私有仓库也能用这台 runner:把它们 CI 里的 `runs-on: ubuntu-latest` 改成

```yaml
runs-on: ${{ fromJSON(vars.CI_RUNS_ON || '"ubuntu-latest"') }}
```

再在该仓库设同名变量即可。注意固定宿主端口的服务容器(如 `ports: ["5432:5432"]`)改成随机端口(`["5432/tcp"]` 配合 `job.services.<名>.ports['5432']`),避免和机器上其他任务冲突。

已接入的仓库:actiwave、moonwell(2026-12-14)。

浏览器测试(Playwright):工作流里的 `playwright install --with-deps` 要 sudo,在 runner 上会失败。自托管机器上去掉 `--with-deps`,系统依赖由 root 按仓库用的 Playwright 版本预装一次。机器上没有系统 Node,借用 runner 工具缓存里的 Node:

```bash
nodebin=$(ls -d /opt/actions-runner/_work/_tool/node/*/*/bin | sort -V | tail -1)
sudo env PATH="$nodebin:/usr/sbin:/usr/bin:/sbin:/bin" DEBIAN_FRONTEND=noninteractive npx -y playwright@1.66.0 install-deps chromium
```

工具缓存要等该机器跑过一次带 `actions/setup-node` 的任务才有。2026-12-14 已为中枢装过 1.66.0 的 Chromium 依赖(Ubuntu 26.04,新装 44 个包)。Playwright 大版本升级后依赖可能变化,再跑一次即可(已装的会跳过)。
