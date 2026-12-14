# 自托管 CI runner(ADR-077)

组织 Cloud-Reverie 的私有仓库共用每月 2,000 分钟 GitHub Actions 免费额度,超出后无付款方式即停用。把最耗分钟的 CI 挪到一台自己的 Linux 机器上跑,不占额度。

## 跑什么、不跑什么

| 工作流 | 跑在哪 | 原因 |
| --- | --- | --- |
| CI(changes、build-test) | 仓库变量 `CI_RUNS_ON` 决定:设了走自托管,没设走 GitHub | 用量最大;切换不用改代码 |
| Deploy | GitHub 托管 ubuntu-latest | 生产镜像是 amd64,ARM 机器上只能模拟构建,太慢 |
| Shell Release | macOS 走已有的自托管 Mac(shell-mac),Windows 走 GitHub | 需要对应系统 |
| Shell (Windows)、Check Cloudflare IPs、Verify deploy SSH | GitHub 托管 | 偶尔跑,用量很小 |

## 机器要求

- 专用:CI 会执行仓库代码和 npm 依赖的安装脚本,runner 用户在 docker 组里(等同 root)。不要和生产、密码库或其他密钥放在一台机器上。
- 建议 4G 以上内存(Next 构建 + Postgres 服务容器),脚本会在内存小于 16G 且没有交换分区时加 4G 交换文件。
- 只需出站 HTTPS(runner 主动连 GitHub),不用开入站端口。
- 现用机器:Oracle Always Free(ARM64,2 核 12G)。ARM 上 CI 构建出来的是 arm64 产物,只用于检查,不进生产。

## 安装

1. 打开 GitHub 组织 Settings → Actions → Runners → New runner → New self-hosted runner,选 Linux,复制 `./config.sh` 那行 `--token` 后面的令牌(1 小时内有效)。
2. 把 `scripts/install-ci-runner.sh` 传到机器上,以 root 运行:

   ```bash
   sudo bash install-ci-runner.sh
   ```

   提示时粘贴令牌(不显示)。脚本装 Docker、ffmpeg 等依赖,建 `ghrunner` 用户,下载最新 runner 并校验 SHA-256,注册到组织,装成 systemd 服务,加每周 Docker 清理任务。可重复执行。
3. 回到 Runners 页面,确认新 runner 显示 Idle。
4. 在仓库 Settings → Secrets and variables → Actions → Variables 新建 `CI_RUNS_ON`,值为 `["self-hosted","ci"]`。下一次 CI 就会跑到这台机器上。

## 切回 GitHub

机器离线、维护或排查问题时,删掉仓库变量 `CI_RUNS_ON`(或改成 `"ubuntu-latest"`),CI 立刻回到 GitHub 托管机器,按分钟计费。已经排队等自托管 runner 的运行要取消后重跑。

## 日常维护

- 服务:`systemctl status 'actions.runner.*'`;日志:`journalctl -u 'actions.runner.*' -n 100`。
- runner 程序会自动更新,不用手动升级。
- 每周一 04:00 清理一周没用过的 Docker 镜像和构建缓存(`/etc/cron.d/ci-runner-prune`)。
- 注销:在 Runners 页面点该 runner → Remove 拿到令牌,在机器上 `cd /opt/actions-runner && sudo ./svc.sh uninstall && sudo -u ghrunner ./config.sh remove --token <令牌>`。

## 其他仓库

同一组织的其他私有仓库也能用这台 runner:把它们 CI 里的 `runs-on: ubuntu-latest` 改成

```yaml
runs-on: ${{ fromJSON(vars.CI_RUNS_ON || '"ubuntu-latest"') }}
```

再在该仓库设同名变量即可。注意固定宿主端口的服务容器(如 `ports: ["5432:5432"]`)改成随机端口(`["5432/tcp"]` 配合 `job.services.<名>.ports['5432']`),避免和机器上其他任务冲突。
