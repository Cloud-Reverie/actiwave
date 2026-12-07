# 部署与发布

> 服务器地址、SSH 方式和生产凭据不写在这里，见工作区 `memory/production-server.md`。相关决策：ADR-014、ADR-041、ADR-042。

## 生产形态

- 一台 Linux VPS（Rocky Linux 9），Cloudflare 代理域名 actiwave.ai。
- 宿主 nginx 监听 80/443（Let's Encrypt 证书由 acme.sh DNS-01 签发，路径 `/etc/nginx/ssl/actiwave.ai/`），配置源文件 `scripts/nginx-actiwave.conf`，由部署脚本安装，勿在服务器上手改。
- docker compose（`docker/docker-compose.prod.yml`，项目名 `actiwave-prod`）运行 `postgres`、`server`、`agent`、`builder`、`web` 五个容器；server/web 只绑 127.0.0.1。
- 服务器目录：`/opt/actiwave/src`（同步的源码）、`/opt/actiwave/.env`（生产环境变量）、`/opt/actiwave/backups`（备份目录）。
- 导出构建 `builder` 在 compose 中以本地模式运行（ADR-048），镜像内置当前版本的通用壳与 rcodesign。

## 生产环境变量（/opt/actiwave/.env）

| 变量 | 说明 |
| --- | --- |
| `PGPASSWORD` | Postgres 密码 |
| `JWT_SECRET` | JWT 签名密钥；更换会让所有登录失效 |
| `APP_SECRET` | 渠道密钥加解密根钥，server 与 agent 必须一致；更换前需重新加密已存渠道密钥 |
| `BUILDER_TOKEN` | 构建机鉴权令牌 |
| `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD` | 首次 seed 管理员；之后修改不影响已存在账号 |
| `JWT_EXPIRES_IN` | 令牌有效期，默认 7d |
| `CREATOR_INVITE_CODES` | 自助开通创作者的邀请码，逗号分隔；留空=关闭（只能管理员授予），`*`=开放（ADR-045） |

首次部署时脚本会生成随机值。server 启动时用 zod 校验环境变量，生产缺项或仍用开发默认值会直接退出。

## 在本机发布（deploy.sh）

推荐从已审核的提交导出干净目录再部署，避免把未提交的改动带上线：

```bash
cd code
git archive HEAD | tar -x -C /tmp/actiwave-release
cd /tmp/actiwave-release
./scripts/deploy.sh --server="root@服务器地址" --port="SSH端口"
```

本机发布的 SSH 与 rsync 共用 `--port` 或 `DEPLOY_SSH_PORT`；省略时按本机 SSH 配置连接。现用地址和端口见工作区 `memory/production-server.md`。

`scripts/deploy.sh` 依次执行：

1. rsync 源码到服务器（排除 node_modules、.git、dist、.env 等）。
2. 确保 `/opt/actiwave/.env` 存在。
3. 给当前 server/web/agent/builder 镜像打 `actiwave-rollback/<service>:previous` 标签，然后在服务器上 `docker compose build`。
4. 备份（`BACKUP_ENABLED` 关闭时明确跳过）→ 自动执行数据库迁移与 seed（幂等）。迁移失败则中止，旧容器继续服务。
5. `docker compose up -d` 切换。
6. 安装 nginx 配置与 cron，`nginx -t` 后 reload。
7. 源站 80/443 与公网 `/api/health/deep` 验证，清理悬空镜像并输出磁盘占用。

注意：

- server 镜像构建时从 GitHub 下载播放器网页字体的源文件（霞鹜文楷，约 26 MB，按 sha256 校验，A3b）；构建机连不上 GitHub 时构建失败。
- 构建在生产机上进行（BuildKit；pnpm 下载与 Next 编译走缓存目录），切换时有几秒中断。Node 服务以 `init: true` 运行，停机不会卡满宽限期（P-69）。
- 首次部署且数据库卷不存在时加 `--initial-deployment`；卷已存在时该参数会被拒绝。
- 磁盘曾因镜像堆积打满导致 Postgres PANIC（P-48），脚本已固化清理，部署后看一眼 `df -h`。

## 通过 GitHub Actions 部署（推荐，ADR-046）

在 GitHub 仓库 Actions 页面手动运行 **Deploy** 工作流（或 `gh workflow run deploy.yml -R Cloud-Reverie/actiwave`）：

1. 确认该提交的 CI 已通过，否则直接失败。
2. 用 `docker/build-push-action` 构建 server、web、agent、builder 四个镜像（BuildKit + GHA 缓存，P-71），打包成 `images.tar.gz`。
3. 以 `deploy` 账号把源码和镜像上传到服务器 `/home/deploy/release/`。
4. 执行 `sudo /usr/local/sbin/actiwave-deploy-images <commit>`（root 所有的 `scripts/deploy-images.sh` 安装副本）：同步源码 → 保留回滚标签 → 加载镜像 → 可选备份、迁移、seed → `up -d --no-build --wait` → 源站验证 → 写 `RELEASE_COMMIT`。
5. 公网 `/api/health/deep` 验证。

服务器不再编译应用镜像。例外是工具箱 `toolbox`（ADR-070）：它不进 `images.tar.gz`，`actiwave-deploy-images` 发现 `apps/toolbox/VERSION` 对应的镜像不存在时才在服务器上构建一次（约半分钟，要能连 Alpine 软件源），再打 `actiwave-toolbox:current` 标签；改了 `apps/toolbox` 记得把 VERSION 加一。工具箱在 compose 的 `toolbox` profile 里，部署脚本都带 `--profile toolbox`。首次启用：含工具箱的版本 Deploy 之后，在服务器上执行一次 `sudo bash /opt/actiwave/src/scripts/install-toolbox.sh`（装新版 `actiwave-deploy-images`、构建并启动工具箱）；在那之前旧部署脚本不启动它，部署照常成功，缩略图退回 AI 首帧图。耗时（2026-11-18 实测）：缓存命中时约 1.5 分钟，其中服务器端约 12 秒；缓存冷启动约 6 分钟；改了代码时介于两者之间，取决于改动落在哪层。nginx 配置和维护计划不在这条路径里，改了它们仍要用下面的 `deploy.sh`（它也会同步 `actiwave-deploy-images`）。

正式绑定发布目标时，在本机执行 `./scripts/setup-ci-deploy.sh --server=root@<服务器> [--port=<端口>]`。脚本创建 `deploy` 账号，只开放上述发布脚本的 sudo，验证密钥登录，再写入仓库 Secrets `DEPLOY_HOST`、`DEPLOY_SSH_KEY`、`DEPLOY_KNOWN_HOSTS` 和 Actions 变量 `DEPLOY_SSH_PORT`。重跑会换钥并更新正式发布目标。

**Deploy** 优先使用手动输入的 `ssh_port`，其次使用仓库变量 `DEPLOY_SSH_PORT`，两者都留空时使用 `22`。源码、镜像上传和远程发布共用同一 SSH 配置。非默认端口的 known_hosts 条目使用 `[主机]:端口`，公钥须经可信途径核对。

切换发布目标后，用 `gh workflow run verify-deploy-ssh.yml -R Cloud-Reverie/actiwave` 核验实际发布路径。默认目标 `release` 与 **Deploy** 使用相同的三项 Secrets 和端口变量。托管 runner 会核对登录账号与服务端口，并通过 rsync 上传随机文件，校验 SHA-256 后清理。核对新机的 `/opt/actiwave/RELEASE_COMMIT`、公网深度健康和该次 Actions 记录后，将结果写入工作区迁移报告。

更换服务器前也可独立验证候选机。配置 `SSH_CHECK_HOST`、`SSH_CHECK_KEY`、`SSH_CHECK_KNOWN_HOSTS` 后，以 `-f target=candidate -f ssh_port=<端口>` 运行同一工作流。候选凭据只用于此模式。

权限说明：`deploy` 上传的 compose 文件和脚本会被 root 执行，所以拿到这把密钥约等于拿到服务器 root；密钥只存在 GitHub Secrets 里，泄露时重跑准备脚本换钥。

## 新服务器初始化（一次性）

Rocky / RHEL 系（坑见 P-22）：

1. 安装 Docker（含 `docker-buildx-plugin`，否则 compose 退回经典构建器、构建缓存失效，见 P-70）与 nginx：`dnf install nginx`，`systemctl enable --now nginx`。
2. `firewall-cmd --permanent --add-service=http --add-service=https && firewall-cmd --reload`。
3. SELinux 放行反代：`setsebool -P httpd_can_network_connect on`。
4. acme.sh 用 DNS-01（Cloudflare API Token）签发 `actiwave.ai` 与 `*.actiwave.ai`，证书安装到 `/etc/nginx/ssl/actiwave.ai/`，reloadcmd 设为 reload nginx。
5. 首次执行 `./scripts/deploy.sh --server=... --initial-deployment`。

80/443 只接受 Cloudflare 回源网段（2026-12-07，审计 S3）：`scripts/nginx-actiwave.conf` 内置 CF 网段，非 CF、非本机的连接除 `/api/builder/`（构建机经 `BUILDER_UPLOAD_URL` 直传，靠 `BUILDER_TOKEN`）外一律断开；限流与应用层取到的客户端 IP 只在对端是 CF 时采信 `CF-Connecting-IP`。CF 偶尔增加网段，工作流 Check Cloudflare IPs 每周一跑 `scripts/check-cloudflare-ips.sh` 核对、不一致即失败，不一致就同时改 `set_real_ip_from` 与 `geo $actiwave_via_cf` 两处，再跑 `deploy.sh` 安装。防火墙层仍放行全部来源，TLS 握手还能完成，只是拿不到内容。

## 回滚

应用回滚：把 `actiwave-rollback/<service>:previous` 重新打回 compose 使用的镜像标签后 `up -d`。数据库迁移不自动回退；有新迁移的版本回滚前必须确认旧代码与新表结构兼容。

## 本地运行生产同构栈

```bash
./scripts/run.sh --location=docker            # 与生产同镜像 + nginx 容器，入口 http://localhost:8080
./scripts/run.sh --location=docker --action=stop
```

## 构建机（builder）

生产中 builder 是 compose 服务，随 Deploy 一起升级，无需单独运维。镜像构建前需要当前版本的通用壳：Deploy 工作流与 `deploy.sh` 会用 `gh release download shell-v<版本>` 下载到 `apps/builder/shell-assets/`（不进 git；`deploy.sh` 要求本机已登录 gh）。壳里的播放器是发布时编译进去的：改了 `apps/shell`，或改了它依赖的播放器包（`runtime-core`、`runtime-react`、`theme`、`dsl` 等）里面向玩家的行为，都要先提升 `tauri.conf.json` 与 `Cargo.toml` 的版本号、在 Actions 运行 **Shell Release**，再部署，然后重新导出已导出的作品（P-94）。Shell Release 的 macOS 任务默认排给自托管 runner（标签 `shell-mac`），那台机器要开着、联网；离线时任务会一直排队，取消后选 `mac_runner=github-hosted` 重跑。顺序是升版本号、重新构建（`pnpm build` 或 `pnpm --filter @actiwave/shell build`，版本号会编进壳前端产物）、再运行 `pnpm shell:stamp` 写入盖章，CI 的 `pnpm check:shell` 会检查进壳的代码变了而盖章没更新的情况。

发壳之后要用新壳在 Mac、Windows 各导出一部带新功能的作品验收（发布页「导出 Mac 应用」「导出 Windows 应用」，产物在 `/api/files/<作品>/exports/…`，私有作品也能导出）：

- **Mac**：下载 `.app.zip`，`ditto -x -k` 解开后直接打开（curl 下载不带隔离属性，不会被拦；玩家用浏览器下载会带隔离属性，ad-hoc 包会被提示「已损坏」，见 ADR-069。验收是否能直接双击打开时要用浏览器下载）。先核对 `Contents/Resources/content`：清单里每个文件都在、SHA-256 一致、`bundle.json` 里没有残留的 `/api/files` 或 http 地址。再实际玩一遍。用电脑操控点 App 时，App 窗口要和当前桌面在同一个空间：用户在全屏应用里时，后台空间的 WKWebView 不重绘，截图停在旧画面，点击也不可靠。
- **Windows**：在 Actions 运行 **Shell (Windows)**，`mode=export`，`export_url` 填 `.windows.zip` 的完整地址，`character` 填主角名，`route` 填依次要点的选项文字片段（逗号分隔）。工作流会先自检媒体，再用 `apps/shell/scripts/play-check.ps1` 经 UI Automation 按按钮名字从标题页玩到结局，看回响、从「去关键选择处」重走一遍，再看结局后的结算与剧情回廊；窗口截图与 `report.json` 在产物 `windows-export-check` 里（约 15 MB）。GitHub 的 Windows 机是英文系统，界面会是英文；没有显卡，视频走软件解码。导出 App 不能用 CDP 远程调试（P-112）。

Mac 正式签名与公证（ADR-069，可选）：给 builder 配三个环境变量，值是容器内的文件路径——`APPLE_SIGN_P12_FILE`（Developer ID Application 证书 .p12）、`APPLE_SIGN_P12_PASSWORD_FILE`（.p12 密码，单行文本）、`APPLE_NOTARY_API_KEY_FILE`（App Store Connect API 密钥，用 `rcodesign encode-app-store-connect-api-key -o key.json <issuer-id> <key-id> <AuthKey_xxx.p8>` 生成）。安装用 `scripts/install-apple-signing.sh`：把 .p12 与 `AuthKey_XXXXXXXXXX.p8` scp 到服务器，root 运行 `bash /opt/actiwave/src/scripts/install-apple-signing.sh <证书.p12> <AuthKey.p8>`，按提示输入 .p12 密码、Issuer ID、Key ID。脚本校验证书是 Developer ID Application，在 `/opt/actiwave/apple-signing`（仅 root 可读，compose 以只读卷挂到 builder 的 `/run/secrets/apple`）生成三个文件，写入 `.env`，重建 builder，不打印任何密钥。先部署含这项改动的版本再运行。三个都不配为 ad-hoc；只配一部分时 builder 启动告警、Mac 导出失败。builder 启动日志会写明当前是哪种签名。

远程模式（备用，例如需要在 macOS 上完成的步骤）：

```bash
cd code/apps/builder && pnpm build
BUILDER_REMOTE_URL=https://actiwave.ai BUILDER_TOKEN=<生产值> node dist/index.js
```

远程模式需要 `rcodesign`（或 `RCODESIGN_BIN` 指向它）与已登录的 `gh`（下载通用壳，缓存到 `~/.cache/actiwave-shell`；可用 `SHELL_VERSION`、`SHELL_RELEASE_REPO`、`SHELL_CACHE_DIR` 覆盖，调试时 `SHELL_MACOS_APP` / `SHELL_WINDOWS_EXE` 直接指定本地壳）。不要和容器 builder 混用不同版本。
