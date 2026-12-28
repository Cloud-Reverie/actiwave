# 部署与发布

> 服务器地址、SSH 方式和生产凭据不写在这里，见工作区 `memory/production-server.md`。相关决策：ADR-014、ADR-041、ADR-042。

## 生产形态

- 一台 Linux VPS（Rocky Linux 9），Cloudflare 代理域名 actiwave.ai。
- 宿主 nginx 监听 80/443（Let's Encrypt 证书由 acme.sh DNS-01 签发，路径 `/etc/nginx/ssl/actiwave.ai/`），配置源文件 `scripts/nginx-actiwave.conf`，由部署脚本安装，勿在服务器上手改。
- docker compose（`docker/docker-compose.prod.yml`，项目名 `actiwave-prod`）运行 `postgres`、`server`、`agent`、`builder`、`assistant`、`web` 六个容器（另有 profile 里的工具箱 `toolbox`）；server/web 只绑 127.0.0.1。
- `assistant` 是 AI 小秘书的 worker（ADR-090）：和 server 同一个镜像（`actiwave-prod-server:latest`），入口换成 `node dist/worker.js`，不多传镜像，装在服务器上的两条部署命令也不用为它重装。停机时正在跑的对话轮次在当前这一步结束后回到队列，新版本起来接着跑；40 秒内没走到一步结束的打断，用户可以接着跑。退回到没有小秘书的版本时，普通部署不会删掉编排里已经没有的这个容器，它会继续领活：先在后台关掉小秘书的总开关，再删掉它（`docker rm -f $(docker ps -aq --filter label=com.docker.compose.project=actiwave-prod --filter label=com.docker.compose.service=assistant)`），然后部署旧版本、跑回退 SQL（ADR-090）。
- 服务器目录：`/opt/actiwave/src`（同步的源码）、`/opt/actiwave/.env`（生产环境变量）、`/opt/actiwave/backups`（备份目录）。
- 导出构建 `builder` 在 compose 中以本地模式运行（ADR-048），镜像内置当前版本的通用壳与 rcodesign。

## 生产环境变量（/opt/actiwave/.env）

| 变量 | 说明 |
| --- | --- |
| `PGPASSWORD` | Postgres 密码 |
| `JWT_SECRET` | JWT 签名密钥；更换会让所有登录失效 |
| `APP_SECRET` | 渠道密钥加解密根钥，server、agent、assistant 必须一致（compose 里三个服务读同一个值）；更换前需重新加密已存渠道密钥 |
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

1. rsync 源码到服务器的暂存目录 `/opt/actiwave/manual-release/src`（排除 node_modules、.git、dist、.env 等）。
2. 部署前检查（ADR-079，`scripts/launch/precheck.sh --manual`）：上一次切换还在跑、有没收场的上线、库里有这版代码不认识的内容迁移，或者有内容迁移待跑或还没开放，都在这里停下，源码目录还没动。内容迁移的上线只走 Deploy。首次部署（`--initial-deployment`）不做这一步，改成确认数据库卷不存在。
3. 检查通过后把暂存目录同步进 `/opt/actiwave/src`；确保 `/opt/actiwave/.env` 存在。
4. 给当前 server/web/agent/builder 镜像打 `actiwave-rollback/<service>:previous` 标签，然后在服务器上 `docker compose build`。
5. 切换段 `scripts/launch/switch.sh --manual`（和 Deploy 用的是同一份）：备份（`BACKUP_ENABLED` 关闭时明确跳过）→ SQL 迁移（`--sql-only`）→ seed → `up -d --no-build --wait` → 源站验证。迁移失败则中止，旧容器继续服务。首次部署改为：起数据库 → `migrate.mjs --content`（SQL 迁移 + 内容迁移并开放）→ seed → 启动服务。
6. 安装 nginx 配置与 cron，`nginx -t` 后 reload；有 deploy 账号时用 `scripts/install-deploy-commands.sh` 同步两条部署命令。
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
4. 执行 `sudo /usr/local/sbin/actiwave-deploy-images <commit>`（root 所有的 `scripts/deploy-images.sh` 安装副本）：部署前检查（同步之前，见下文「内容迁移上线」）→ 同步源码 → 保留回滚标签 → 加载镜像 → 交给切换脚本 `scripts/launch/switch.sh`（可选备份、SQL 迁移、seed、`up -d --no-build --wait`、源站验证；有内容迁移待跑时走上线流程）→ 存「正在运行的这一版」→ 写 `RELEASE_COMMIT`。重建容器之前失败或被打断时，退出时把默认镜像标签和源码目录恢复成正在运行的那一版，细节写进 `/opt/actiwave/deploy-restore.log`。
5. 公网 `/api/health/deep` 验证。
6. 不论成败，作业最后跑一次 `sudo /usr/local/sbin/actiwave-deploy-images status`，把状态写进作业日志（不改变作业结果）。

数据库没起来时，Deploy 在开头的检查就停下（检查要查库），先把数据库恢复再重试。

服务器不再编译应用镜像。例外是工具箱 `toolbox`（ADR-070）：它不进 `images.tar.gz`，`actiwave-deploy-images` 发现 `apps/toolbox/VERSION` 对应的镜像不存在时才在服务器上构建一次（两三分钟，要能连 GitHub、npm 和 Debian 软件源，镜像约 1.4 GB；ADR-101 起带听写模型），再打 `actiwave-toolbox:current` 标签；改了 `apps/toolbox` 记得把 VERSION 加一。工具箱在 compose 的 `toolbox` profile 里，部署脚本都带 `--profile toolbox`。首次启用：含工具箱的版本 Deploy 之后，在服务器上执行一次 `sudo bash /opt/actiwave/src/scripts/install-toolbox.sh`（装新版 `actiwave-deploy-images`、构建并启动工具箱）；在那之前旧部署脚本不启动它，部署照常成功，缩略图退回 AI 首帧图。耗时（2026-11-18 实测）：缓存命中时约 1.5 分钟，其中服务器端约 12 秒；缓存冷启动约 6 分钟；改了代码时介于两者之间，取决于改动落在哪层。nginx 配置和维护计划不在这条路径里，改了它们仍要用下面的 `deploy.sh`（它也会同步 `actiwave-deploy-images`）。

正式绑定发布目标时，在本机执行 `./scripts/setup-ci-deploy.sh --server=root@<服务器> [--port=<端口>]`。脚本创建 `deploy` 账号，经 `scripts/install-deploy-commands.sh` 安装 `actiwave-deploy-images` 和只有 root 能执行的 `actiwave-launch`，只开放前者的 sudo，验证密钥登录，再写入仓库 Secrets `DEPLOY_HOST`、`DEPLOY_SSH_KEY`、`DEPLOY_KNOWN_HOSTS` 和 Actions 变量 `DEPLOY_SSH_PORT`。重跑会换钥并更新正式发布目标。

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

做过内容迁移的版本（ADR-079，从分镜改版首批上线起）不能这样回滚：上线前的版本只能和留底库一起回来，只走 `actiwave-launch rollback`（见下文）。切换成功后脚本会删掉 `actiwave-rollback/*` 标签，防止误用。

## 内容迁移上线（ADR-079）

有内容迁移待跑的那一次 Deploy 叫上线。它比平常的 Deploy 多一段：停服之前都在前台跑，从停服开始交给服务器上一个独立的系统任务（systemd 一次性任务 `actiwave-switch-<记录名>`），SSH 断开、作业被取消或超时都不打断它。所以**作业显示取消或失败，不等于切换没做完**，以状态命令为准。

交给系统任务之前（停服之前）作业断开或被取消：Deploy 的 SSH 不带终端，服务器上收不到信号，部署命令在断开后第一次往输出写东西时失败、收场，把镜像标签和源码目录换回正在运行的那一版，一个服务都没停；已经做完的部署前备份和只增不删的 SQL 迁移留着，重新 Deploy 即可（2026-12-18 演练实测：备份刚做完、写结果那一行时收场）。交给系统任务之后断开，前台跟日志那一段退出，切换照常跑完。

### 服务器上的两条命令

- `/usr/local/sbin/actiwave-deploy-images`：Deploy 调用（部署账号经 sudo）。`actiwave-deploy-images status` 只查状态，不拿锁，部署进行中也能查。
- `/usr/local/sbin/actiwave-launch`：root 所有，只有 root 能执行，不在部署账号的 sudo 里。人登录服务器后用：
  - `actiwave-launch status`：查状态。看到「已开放,四个服务都在接活」（server、agent、导出服务、小秘书 worker）才算上线完成。
  - `actiwave-launch recover [--confirm-and-open]`：切换被强行杀掉、服务器或 Docker 中途重启、自动换回自己失败之后用。按库里的完成记录处理：没有记录 → 启动上线前的版本、删留底库；有记录没开放 → 默认换回留底库和上线前的版本，`--confirm-and-open` 要人明确选，启动新服务、确认后开放；已开放 → 只报状态。
  - `actiwave-launch rollback`：上线开放之后发现转换有错时整体回退（要输入 `rollback` 确认）。整个库回到停服那一刻，上线后新注册的账号、新发布的作品、玩家存档、生成记录和额度扣减都留在被换下的库里，不会自动合并回来；已经付给渠道的钱和已经生成的文件不会回去。只是个别分镜转错时，优先在新版本上修数据。回滚之后修好的版本重新 Deploy，会把切换完整再走一遍。
  - `actiwave-launch cleanup`：确认新页面稳定之后清理（要输入 `cleanup` 确认）。删留底库、开放之前换下的库、上线专用镜像标签 `actiwave-prelaunch/*` 和上线记录。回滚换下的库单独列出，默认不删；留下时名字和来历写进 `/opt/actiwave/kept-databases.txt`。有记录没收场、或者回滚之后还没把修好的版本上线成功时，清理不动手。
- 两条命令都只做转交：具体步骤在随源码同步的 `scripts/launch/` 里，恢复、回滚、清理运行的是最近一次上线的源码副本里的脚本，以后调整不用重装。下面这些随安装定下，改了要再装一次：上线记录目录 `/opt/actiwave/launches/`（子目录名以切换开始的 UTC 时间开头，`.tmp-` 开头的是没建完的）、记号文件 `switch-unfinished`、副本位置 `<记录>/src`、副本里四个脚本 `scripts/launch/{status,recover,rollback,cleanup}.sh`、检查脚本和切换脚本的位置、`/opt/actiwave/running/current`（「正在运行的这一版」）、完成记录表 `content_migrations`。

### 重装（上线之前做一次）

服务器上这两条命令不随 Deploy 更新。从自己的电脑上、在集成分支的检出里执行：

```bash
git fetch origin integration/storyboard-rework && git checkout integration/storyboard-rework && git pull --ff-only
./scripts/reinstall-deploy-commands.sh --server=root@<服务器地址> [--port=<SSH端口>]
```

它先取 origin 上这条分支，本地的三份（两条命令和安装脚本）和它不一样就拒绝，所以装上去的一定是分支上最新的那一版，输出里写明是哪个提交；然后只传这三份、以 root 安装，核对服务器上装好的两份和本地的指纹，再各查一次状态（此时应答「没有进行中的上线」），任何一步没过整条命令就失败。不碰密钥、服务和数据库。新装的这份和 main 的源码兼容（源码里没有检查脚本和切换脚本时走老流程），区别只有三处：开头多查一次库；成功后多存一份「正在运行的这一版」；重建容器之前失败时把镜像标签和源码目录恢复原样。所以早装更好。

装上之后、上线之前，**至少要成功做一次平常的 Deploy，而且它得是上线前的最后一次部署**：「正在运行的这一版」是成功的 Deploy 存下的，上线那次停服之前要核对它和四个正在运行的镜像的提交号，对不上就不停服。手动部署现场构建的镜像没有提交号，核对不上。

上线之前从 main 跑 `scripts/deploy.sh`、`scripts/setup-ci-deploy.sh` 或 `scripts/install-toolbox.sh`，都会把服务器上这份装回旧版：之后要再重装一次，并再成功做一次平常的 Deploy。

### 副本试跑（上线之前）

在一份生产备份还原出来的库上，用要上线的代码把迁移完整跑一遍，确认规则命中数、读不过的条数（必须为零）和迁移用时。这份库只给试跑用，不是生产库，也不连生产的服务。在集成分支（或合并后的 main）上 `pnpm install && pnpm turbo run build --filter=@actiwave/server...` 之后，`DATABASE_URL` 指向这份库：

```bash
node apps/server/scripts/migrate.mjs --sql-only        # SQL 迁移（备份是上线前的表结构）
node apps/server/scripts/content-migrate.mjs journal   # SQL 迁移记录行数等于迁移日志条数（P-42）
node apps/server/scripts/content-migrate.mjs dry-run   # 只读试转：每条规则命中多少、读不过的列出来、用时
node apps/server/scripts/content-migrate.mjs run       # 正式迁移：转换、写回、列改名、全量严格校验，用时
```

三步都要通过：`journal` 对得上；`dry-run` 和 `run` 没有失败，两次的规则计数一致。正式迁移的全量校验除了每镜、每个源快照读得过，还对每个转换后的源快照跑改编的那套检查（资产引用、每镜连画布板换成新 id 后读得过、整部作品校验）。记下 `run` 的用时，健康检查的宽限和停服时长按它定。输出里只有计数、作品和分镜的标识，没有连接串和内容。

### 上线演练（隔离栈，在生产服务器上）

副本试跑和两次上线演练在生产服务器上和生产并排跑一套演练栈（2026-12-18 定，演练要做好隔离，停一会儿服务可以）。`scripts/drill/drill.sh` 以 root 在服务器上运行，`scripts/drill/make-release.sh` 把每份要用的源码副本改成演练用的名字，仓库里和生产上的脚本都不改，也不用重装：

| 生产 | 演练 |
| --- | --- |
| 目录 `/opt/actiwave`、上传目录 `/home/deploy/release` | `/opt/actiwave-drill`、`/opt/actiwave-drill/incoming` |
| 编排项目 `actiwave-prod`（容器、数据卷、网络、镜像 `actiwave-prod-*`） | `actiwave-drill`（自己的数据库容器和数据卷） |
| 宿主端口 3001 / 3002，宿主 nginx 的 80 | 13001 / 13002，演练 nginx 容器 `127.0.0.1:18080`（宿主 nginx 不动） |
| `actiwave-rollback/*`、`actiwave-prelaunch/*`、`actiwave-toolbox:*` | 前面加 `drill-` |
| 系统任务 `actiwave-switch-*`、迁移容器 `actiwave-content-migration` | 前面加 `drill-` |
| `/usr/local/sbin/actiwave-deploy-images`、`actiwave-launch` | `actiwave-drill-deploy-images`、`actiwave-drill-launch` |

改名后自查，留着生产的名字就失败（`apps/server/test/drill-release.test.ts` 对着仓库跑同一套）。部署命令结尾的 `docker image prune -f` 在演练版里去掉（Docker 和生产共用）。演练的 `.env` 是新生成的随机值：演练库里的渠道密钥是用生产的 `APP_SECRET` 加密的，解不开，演练不会调用付费渠道。备份只在本机（`backup.env` 只有 `BACKUP_ENABLED=1`），生产备份的副本不离开服务器。`db-restore` 在还原数据库之后也换演练存储卷（`scripts/drill/restore-storage.mjs`）：快照 `manifest.json` 列的文件从生产备份对象池复制，演练库里其余 ready 的文件从生产存储卷补，都核 sha256 和大小；对象池、存储卷、`manifest.json` 只读挂进一次性容器，快照里的 `environment.secret` 不进容器。只还原数据库的话，部署前备份会因为找不到被引用的文件而失败（2026-12-18 演练第一次就停在这里）。

顺序（源码用 `git archive --format=tar.gz <提交号> | ssh … 'cat > /opt/actiwave-drill/archives/<提交号>.tar.gz'` 传上去）：

```bash
drill.sh prepare                                   # 目录、.env、演练 nginx，记下生产现状
drill.sh release <上线前的提交号>; drill.sh release <要上线的提交号>
drill.sh install <要上线的短号>                      # 相当于重装
drill.sh images-from-prod <上线前的短号>             # 生产正在运行的镜像打演练标签
drill.sh shell-assets <要上线的短号> <目录>          # 或者把 shell-v<版本> 的两个 zip 放进目录
drill.sh images-build <要上线的短号> <目录>
drill.sh db-restore                                # 最新一份生产备份 → 演练库和演练存储卷
drill.sh trial <要上线的短号>                        # 副本试跑（另一个库 actiwave_trial）
drill.sh deploy <上线前的短号>                       # 重装之后的那次平常 Deploy
drill.sh watch start; drill.sh deploy <要上线的短号>; drill.sh watch stop   # 上线，量停服多久
drill.sh report; drill.sh status
```

各种情形：`drill.sh reset <上线前的短号>` 回到「重装之后、平常 Deploy 之前」再来一遍；`drill.sh arm <阶段> term|kill|kill-migration|stop-nginx` 在下一次上线走到某个阶段时打断它（自动换回、被打断后的恢复）；`drill.sh hangup-when <部署日志里的文字>` 模拟前台阶段 SSH 断开；`old-on-migrated` 把旧镜像整套起在迁移过的库上看分镜读写是否都报错、数据不动；`deploy <上线前的短号>` 在上线之后应当被拒绝；回滚用 `echo rollback | actiwave-drill-launch rollback`。`arm <阶段> restart-docker` 会让生产的全部容器一起重启，要带 `DRILL_PROD_DOWNTIME_OK=yes`，时间由 Cynthia 定，避开 03:30 / 04:15（北京时间）。演练完 `drill.sh prod-check` 对比生产现状，`drill.sh teardown --yes` 拆掉全部演练的目录、容器、数据卷、镜像标签和两条命令（构建缓存留着）。

### 上线清单

1. 前一天告诉内测创作者上线时间：切换时还开着的旧页面，没保存的草稿存不进去，正在写的提示词要重新点一次。
2. 确认服务器上这两条命令是重装过的那份，并且上线前最后一次部署是一次成功的平常 Deploy（`actiwave-deploy-images status` 里「正在运行的这一版」是它的提交号）。
3. 确认部署前备份的开关开着（`/opt/actiwave/backup.env` 里 `BACKUP_ENABLED=1`）。上线这次的备份类型是 `launch`，不参加轮换，确认新版本稳定后手动删（`/opt/actiwave/backups/snapshots/` 下 kind 为 launch 的那份）。
4. 避开每天 03:30 的备份和 04:15 的临时文件清理；看一眼在途的生成（运维手册里的查询，P-87），等它们跑完。脚本也会等（停服之前、停掉 server 之后各等一次，到上限还没完就不停服或把 server 启动回来）。
5. 在 Actions 里运行 Deploy。照 2026-12-18 的演练，服务器上整次约 65 秒，其中网站不可用 25～27 秒（停服之前约 35 秒服务照常）。
6. 作业结束之后，**不管显示成功、失败还是取消**，都登录服务器跑 `actiwave-launch status`，看到「已开放,四个服务都在接活」（server、agent、导出服务、小秘书 worker）才算上线完成。

### 上线时发生什么

停服之前（前台，被打断是安全的，旧服务没停过）：部署前检查 → 同步源码、加载镜像 → 备份 → SQL 迁移（只增不删）→ seed → SQL 迁移记录行数核对（P-42）→ 只读试转 → 等在途生成 → 建上线记录（源码副本、上线前那一版、「切换没有收场」记号）→ 核对「正在运行的这一版」和四个正在运行的镜像 → 给它们打 `actiwave-prelaunch/<服务>:<记录名>` 标签 → 检查库一级授权、磁盘空间。

从停服开始（系统任务）：停 server 和小秘书 worker（它不停的话还会发起新的模型调用，在途的生成等不完）→ 再等在途生成 → 停 agent、导出服务（网页服务和工具箱不停）→ 确认业务库上没有别的连接 → 留底（整库复制成 `actiwave_keep_…`）→ 迁移任务（一个事务）→ 启动新的 server、网页服务并本机探深度健康 → 启动 agent、导出服务、小秘书 worker 并确认它们在等开放 → nginx 到 server、到网页服务两段 → 写开放标记 → 等四个服务都报已开放 → 经 nginx 读 `/api/works` → 删回滚标签、存「正在运行的这一版」。网站不可用的时间从停服到开放，预计一两分钟以内，以演练实测为准。

出问题时：停服之前停下，什么都没动；迁移提交之前出问题，旧服务原样启动回来、删留底库；迁移提交之后、开放之前出问题，自动换回（一个事务里把转过的库改名成 `actiwave_swapped_…` 留着备查、留底库改回业务库名，再用上线前的镜像和源码启动）；开放之后出问题，脚本不动数据库，由人决定修好重发还是 `actiwave-launch rollback`。

日志：系统任务的输出在 `/opt/actiwave/launches/<记录>/switch.log`，阶段在同一目录的 `phase`，结局在 `record`。

### 要人收尾的情况

- 切换进行中服务器或 Docker 重启：一次性任务不会自己回来，停掉的旧容器保持停止，新容器起来后仍然不开放，网站停着。跑 `actiwave-launch recover`。
- 自动换回自己失败：脚本停在原地，不启动任何服务。先 `actiwave-launch status` 看清楚，再 `actiwave-launch recover`。
- 再触发 Deploy 被「切换没有收场」拒绝：同上，先跑恢复命令。
- 上线之后不要从一份没更新的本地仓库执行 `scripts/deploy.sh`：它会在服务器上现场构建旧代码并启动，不经过检查（新版的 `deploy.sh` 有检查，旧版没有）。旧代码读写分镜的语句带着旧列名，会被数据库直接拒绝，数据不动，但页面报错。
- 观察期内不要清理未使用的镜像（`docker image prune -a`），它会删掉回滚要用的那组上线前镜像；部署脚本结尾的 `prune -f` 只删没有标签的，不受影响。

## 本地运行生产同构栈

```bash
./scripts/run.sh --location=docker            # 与生产同镜像 + nginx 容器，入口 http://localhost:8080
./scripts/run.sh --location=docker --action=stop
```

## 构建机（builder）

生产中 builder 是 compose 服务，随 Deploy 一起升级，无需单独运维。镜像构建前需要当前版本的通用壳：Deploy 工作流与 `deploy.sh` 会用 `gh release download shell-v<版本>` 下载到 `apps/builder/shell-assets/`（不进 git；`deploy.sh` 要求本机已登录 gh）。壳里的播放器是发布时编译进去的：改了 `apps/shell`，或改了它依赖的播放器包（`runtime-core`、`runtime-react`、`theme`、`dsl` 等）里面向玩家的行为，都要先提升 `tauri.conf.json` 与 `Cargo.toml` 的版本号、在 Actions 运行 **Shell Release**，再部署，然后重新导出已导出的作品（P-94）。Shell Release 的 macOS 任务默认排给自托管 runner（标签 `shell-mac`），那台机器要开着、联网；离线时任务会一直排队，取消后选 `mac_runner=github-hosted` 重跑。顺序是升版本号、重新构建（`pnpm build` 或 `pnpm --filter @actiwave/shell build`，版本号会编进壳前端产物）、再运行 `pnpm shell:stamp` 写入盖章，CI 的 `pnpm check:shell` 会检查进壳的代码变了而盖章没更新的情况。

发壳之后要用新壳在 Mac、Windows、安卓各导出一部带新功能的作品验收（发布页「更多设置 → 导出应用」，产物在 `/api/files/<作品>/exports/…`，私有作品也能导出）：

- **Mac**：下载 `.app.zip`，`ditto -x -k` 解开后直接打开（curl 下载不带隔离属性，不会被拦；玩家用浏览器下载会带隔离属性，ad-hoc 包会被提示「已损坏」，见 ADR-069。验收是否能直接双击打开时要用浏览器下载）。先核对 `Contents/Resources/content`：清单里每个文件都在、SHA-256 一致、`bundle.json` 里没有残留的 `/api/files` 或 http 地址。再实际玩一遍。用电脑操控点 App 时，App 窗口要和当前桌面在同一个空间：用户在全屏应用里时，后台空间的 WKWebView 不重绘，截图停在旧画面，点击也不可靠。
- **Windows**：在 Actions 运行 **Shell (Windows)**，`mode=export`，`export_url` 填 `.windows.zip` 的完整地址，`character` 填主角名，`route` 填依次要点的选项文字片段（逗号分隔）。工作流会先自检媒体，再用 `apps/shell/scripts/play-check.ps1` 经 UI Automation 按按钮名字从标题页玩到结局，看回响、从「去关键选择处」重走一遍，再看结局后的结算与剧情回廊；窗口截图与 `report.json` 在产物 `windows-export-check` 里（约 15 MB）。GitHub 的 Windows 机是英文系统，界面会是英文；没有显卡，视频走软件解码。导出 App 不能用 CDP 远程调试（P-112）。
- **安卓**：发壳时已经用官方工具验过签名、对齐和清单。真机上装 `.apk`，看桌面图标是不是封面、名字对不对，再玩到有视频和配音的地方，按返回键看浮层一层层关、标题页退出。换新版本验收：重新发布、重新导出，盖着装上去，存档要还在。没有真机时用模拟器（x86-64 的模拟器要自己编一个带 `x86_64` 的壳，本机用 `SHELL_ANDROID_APK` 指给 builder）。

Mac 正式签名与公证（ADR-069，可选）：给 builder 配三个环境变量，值是容器内的文件路径——`APPLE_SIGN_P12_FILE`（Developer ID Application 证书 .p12）、`APPLE_SIGN_P12_PASSWORD_FILE`（.p12 密码，单行文本）、`APPLE_NOTARY_API_KEY_FILE`（App Store Connect API 密钥，用 `rcodesign encode-app-store-connect-api-key -o key.json <issuer-id> <key-id> <AuthKey_xxx.p8>` 生成）。安装用 `scripts/install-apple-signing.sh`：把 .p12 与 `AuthKey_XXXXXXXXXX.p8` scp 到服务器，root 运行 `bash /opt/actiwave/src/scripts/install-apple-signing.sh <证书.p12> <AuthKey.p8>`，按提示输入 .p12 密码、Issuer ID、Key ID。脚本校验证书是 Developer ID Application，在 `/opt/actiwave/apple-signing`（仅 root 可读，compose 以只读卷挂到 builder 的 `/run/secrets/apple`）生成三个文件，写入 `.env`，重建 builder，不打印任何密钥。先部署含这项改动的版本再运行。三个都不配为 ad-hoc；只配一部分时 builder 启动告警、Mac 导出失败。builder 启动日志会写明当前是哪种签名。

安卓签名（ADR-099，导出安卓版必须先配）：部署含这项改动的版本之后，root 运行一次 `bash /opt/actiwave/src/scripts/install-android-signing.sh`。脚本在 `/opt/actiwave/android-signing/signing.pem`（仅 root 可读，compose 以只读卷挂到 builder 的 `/run/secrets/android`）生成私钥和证书，写入 `.env` 的 `ANDROID_SIGN_PEM_FILE`，重建 builder，不打印私钥，最后给出证书指纹。**生成以后马上把这个文件存进密码库**：所有作品共用它，丢了就再也不能更新已经装出去的安卓作品。换服务器时先把备份传上去，运行 `install-android-signing.sh <备份的 PEM>` 恢复，不要生成新的。脚本不会覆盖已有的密钥。正式密钥（2026-12-28 生成）的证书 SHA-256 指纹是 `1267fe29c9749cda4409ae83eba5f2af79cdbb6ef7503e40c6edc5464c922f4f`，恢复备份以后要对得上；帮助文章《发布和下线》里也写着它。builder 启动日志会写明证书指纹；没配时启动告警、安卓版导出失败，其他平台不受影响。

远程模式（备用，例如需要在 macOS 上完成的步骤）：

```bash
cd code/apps/builder && pnpm build
BUILDER_REMOTE_URL=https://actiwave.ai BUILDER_TOKEN=<生产值> node dist/index.js
```

远程模式需要 `rcodesign`（或 `RCODESIGN_BIN` 指向它）与已登录的 `gh`（下载通用壳，缓存到 `~/.cache/actiwave-shell`；可用 `SHELL_VERSION`、`SHELL_RELEASE_REPO`、`SHELL_CACHE_DIR` 覆盖，调试时 `SHELL_MACOS_APP` / `SHELL_WINDOWS_EXE` / `SHELL_ANDROID_APK` 直接指定本地壳；安卓版还要 `ANDROID_SIGN_PEM_FILE` 和能读到同一份存储的 `TOOLBOX_URL`）。不要和容器 builder 混用不同版本。
