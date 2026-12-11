# 媒体传输、备份与隔离恢复

ADR-042，W7。当前实现覆盖本地/生产共享卷；S3存储适配器尚未实现。

2026-10-30用户因资源不足明确暂缓备份。2026-12-07用户决定恢复：异地放 Cloudflare R2，内测期只保留 2 份日快照（另留 1 份部署前快照），控制在 R2 免费 10GB 内；正式上线前会把服务改为计算、数据库、文件存储分离，届时重新设计备份。每日 03:30 的 cron 已恢复，但仍以宿主 backup.env 的 BACKUP_ENABLED=1 为准，没配置就照旧跳过。

## 文件与导出

StorageAdapter新增stat、readStream、putStream、cleanupPartials。逐块写入同时计算SHA-256与大小；完整写入后以唯一临时文件原子提交，不覆盖不同内容。错误/取消清除临时文件。小图片保留get/put接口。

公开GET/HEAD /api/files/*支持mp4 MIME、Content-Length、ETag、Last-Modified、If-None-Match/If-Modified-Since、单Range及If-Range；有效范围206、越界/多Range416、条件命中304。HEAD忽略Range。断线销毁读取流，背压传到磁盘。FILE_CACHE_MAX_AGE默认86400秒，可设0。此路由沿用公开文件策略，随机key不等于鉴权；私有媒体ACL未纳入本轮。

builder资产下载流入磁盘并核对发布manifest。远程zip使用Node文件支持的Blob上传，本地zip直接putStream；避免整包readFile/arrayBuffer。交付控制字段jobId/leaseToken/status必须先于文件；先校验租约，完整落盘后同事务提交blob和任务终态。响应不明仍先查任务状态；不删除可能已经提交的文件。每次远程交付独立key，旧租约和并发重传不能覆盖已采纳产物。

zip单文件上限统一为1GiB；nginx请求上限1025MiB含multipart余量，关闭请求缓冲。普通图片仍单个10MiB；拍视频（MP4/H.264，ADR-050）单个80MiB，nginx只对资产上传路径放宽到90MiB（受Cloudflare单请求100MB约束）。大产物经BUILDER_UPLOAD_URL连接源站HTTPS以绕过边缘上传限制，保留证书校验。应用单独维护文件上限，不能通过放宽nginx绕过。

DB提交结果不明时可能保留尚未登记的唯一文件；维护时重跑file-catalog backfill，将其纳入目录、引用核对及保留期，再由受控GC回收，不能直接按目录删除。

中断.partial文件保留不到24小时，由file-catalog cleanup按日清理；不清理正常key。builder成功交付/确认失败即清理工作目录；结果不明保留7天，启动时仅清理aw-export-/aw-remote-/aw-remote-build-自有目录。

## 备份协议

生产入口scripts/backup.sh [daily|weekly|predeploy]，仅BACKUP_ENABLED=1时执行。默认所有模式明确跳过并返回0，不创建目录或执行外部命令；部署继续自动执行未应用迁移，成功再启动新版服务。已开启备份却执行失败、或迁移失败时仍阻断上线。宿主只需Docker Compose、gzip、SSH与rsync；Node和postgres驱动使用server镜像，pg_dump使用Postgres 17容器。监控挂载/backups只读，协调器使用独立/backup-work写挂载，避免Compose同目标只读挂载冲突。

1. Postgres会话锁序列化备份与滚动保留；原子取得c_file_control备份租约，15秒续租、2分钟失效，复制期间GC不能开始回收。旧库没有控制表时仍支持迁移前备份，当时GC尚未启用。
2. 在同一Repeatable Read只读事务导出Postgres快照。pg_dump使用该快照，业务关键行数、迁移记录、文件清单都从该事务读取。
3. 已完成回填时复制该快照引用的就绪本地blob；旧库/未回填时额外保留全部物理文件及可定位的资产、历史Bundle、导出引用。非本地引用或缺失/损坏文件不能伪装备份成功。
4. 文件按SHA-256存入blobs/<前两位>/<摘要>池，复用对象仍校验摘要。新增内容流式复制。数据库gzip、受控environment.secret和manifest先存.partial，完整后原子发布快照目录。manifest记录数据库、文件与配置摘要，不含密钥值。
5. finally释放GC租约。失败保持最近成功快照，并将最近备份状态标红。默认保留7份日快照、4周代表和2份部署前快照（可配置，见对象存储一节）；未被保留快照引用的池对象超过7天才清理，失败备份目录超过7天清理。恢复期间暂停备份维护。

备份根目录0700、内容0600；.env含解密渠道数据所需APP_SECRET等恢复配置，必须同样受控。不要把environment.secret或备份加入Git、普通日志或聊天。接收端应提供受控账户和磁盘保护。

## 异机目的地

在宿主/opt/actiwave/backup.env配置以下非密钥字段，文件由root管理：

```bash
# 仅在用户明确恢复备份后配置
BACKUP_ENABLED=1
BACKUP_SSH_HOST=backup-host
BACKUP_SSH_PATH=/srv/backups/actiwave
```

SSH身份由宿主现有SSH配置提供。目的目录须为空或已有本工具.actiwave-backup-target标记；拒绝覆盖其他非空目录。rsync通过SSH增量同步，专用目录执行滚动删除，失败时保留本机快照并返回非零，部署停止。未配置则明确记录unconfigured，不宣称有异地保障。当前未提供真实接收端，因此没有执行真实异机复制。

### 对象存储目的地（Cloudflare R2 等 S3 兼容存储，2026-12 新增）

不想另租一台机器时，可以改用对象存储。rclone 跑在官方容器 `rclone/rclone:1.76` 里，宿主不用安装；与 SSH 方式二选一，同时配置会直接失败。

1. 在 Cloudflare 控制台建私有桶（如 `actiwave-backups`，不开公开访问），再建一个只对这个桶有「对象读写」权限的 R2 API 令牌，记下 Access Key ID、Secret Access Key 和账户端点 `https://<账户ID>.r2.cloudflarestorage.com`。
2. 在宿主写 `/opt/actiwave/rclone/rclone.conf`（目录 0700、文件 0600，root 所有；密钥只放这里，不进 Git、不进聊天）：

```ini
[r2]
type = s3
provider = Cloudflare
access_key_id = <Access Key ID>
secret_access_key = <Secret Access Key>
endpoint = https://<账户ID>.r2.cloudflarestorage.com
no_check_bucket = true
```

3. `/opt/actiwave/backup.env`：

```bash
BACKUP_ENABLED=1
BACKUP_RCLONE_REMOTE=r2:actiwave-backups/prod
# 内测期保留策略(默认 7/4/2)
BACKUP_KEEP_DAILY=2
BACKUP_KEEP_WEEKLY=0
BACKUP_KEEP_PREDEPLOY=1
# 可选:BACKUP_RCLONE_CONFIG_DIR=/opt/actiwave/rclone  BACKUP_RCLONE_IMAGE=rclone/rclone:1.76
```

行为与 SSH 方式一致：目标前缀必须为空或已有 `.actiwave-backup-target` 标记，否则拒绝同步；先传对象池 `blobs/` 再 `sync` 整个备份目录（按 SHA-256 校验、传完才删远端多余快照），远端随本机保留策略滚动；失败时本地快照保留、返回非零，部署前备份会因此阻断上线。`status.json`、`restore-status.json` 和 `.partial` 不上传。

保留份数由 `BACKUP_KEEP_DAILY` / `BACKUP_KEEP_WEEKLY` / `BACKUP_KEEP_PREDEPLOY` 控制（0–100，三项之和至少 1），本机与远端一致。素材按内容去重，多留几份只多几份数据库 dump（每份几 MB）和这几天新增的素材，所以占用主要取决于当前素材总量，而不是份数。

费用参考（以 Cloudflare 官网为准）：每月 10GB 内免费，超出按存储量计费，下载不收出站流量费。远端占用约等于「全部媒体一份 + 最多 13 份 gzip 数据库」。

### 备份心跳（Moonwell 推送监控，2026-12-11 新增）

2026-12-11 起服务器监控交给 Moonwell。它给 actiwave 每日备份发了一个 push 地址：超过 25 小时没收到成功上报就标红。

- 配置：`/opt/actiwave/backup.env` 里加 `BACKUP_PUSH_URL='<push 地址>'`（单引号）。留空或不写就不上报。
- 只有 `daily` 上报，`predeploy`、`weekly` 不报，免得部署前备份把每日任务的问题盖住。
- 备份成功 GET 该地址；失败 GET `<地址>/fail?msg=daily backup failed: exit <退出码>`；配了地址却没开 `BACKUP_ENABLED=1` 时 GET `<地址>/fail?msg=backup disabled: ...`，监控如实显示「没在备份」。
- `curl -fs -m 10 --retry 3`。上报失败只在日志记一行「心跳上报失败（curl 退出码 N）」，不改变备份本身的退出码。
- push 地址算半个密钥：不进 Git、聊天和日志。脚本经 stdin 把地址交给 `curl -K -`（不出现在进程参数里），不打印地址，curl 的报错只保留退出码。`backup.env` 保持 root 0600。
- 不要在服务器上手改 `/etc/cron.d/actiwave-backup`：`scripts/deploy.sh` 每次都会用仓库里的 `scripts/actiwave-backup.cron` 覆盖它（CI 的 Deploy 工作流不碰它）。

一次性迁移：心跳最初是手工包在 cron 那一行外面的。带心跳的版本 Deploy 之后，在服务器上执行一次 `sudo bash /opt/actiwave/src/scripts/install-backup-heartbeat.sh`。它从当前 cron 文件取出地址写进 `backup.env`（取不到就提示粘贴，输入不回显），把原 cron 另存到 `/root/archive/` 后装回仓库版本，全程不打印地址、不跑备份。之后手动跑一次 `sudo /opt/actiwave/src/scripts/backup.sh daily 2>&1 | tee -a /var/log/actiwave-backup.log`，看到「心跳已上报: ok」，再到 Moonwell 服务器页确认「actiwave 备份」变绿。迁移之前请先别跑 `scripts/deploy.sh`，否则 cron 里的地址会被覆盖掉，只能手动粘贴。

03:30周期备份目前已注释，恢复后才启用；04:15清理过期存储临时文件独立保留，不生成备份。脚本失败不继续迁移。首次初始化仍须deploy.sh显式initial-deployment且不存在旧数据库卷。

## 隔离恢复

协调器同样提供verify和restore命令。恢复只允许显式actiwave_restore_*或actiwave_test_restore_*数据库；数据库及目标文件目录必须为空，不覆盖业务库。先校验全部摘要，再复制文件、用psql还原、比对关键行数及迁移记录。恢复后强制关闭GC并清空旧备份租约；保留业务执行状态等待人工核对，不自动重放付费任务。

```bash
# 在具备Node及server依赖的隔离环境执行;所有路径和连接均显式配置。
BACKUP_DIR=/secure/backups node apps/server/scripts/backup-runner.mjs verify SNAPSHOT_ID

# 先创建空隔离数据库。psql命令必须指向同一隔离库,不能复用生产库名。
BACKUP_DIR=/secure/backups \
RESTORE_DATABASE_URL=postgres://restore-user@localhost/actiwave_restore_drill \
RESTORE_STORAGE_DIR=/secure/restore-files \
RESTORE_PSQL_COMMAND_JSON='["psql","-X","-v","ON_ERROR_STOP=1","-d","actiwave_restore_drill"]' \
node apps/server/scripts/backup-runner.mjs restore SNAPSHOT_ID
```

psql认证使用受控环境/PGPASSFILE，不把密码写入命令日志。容器方式可使用同一server镜像挂载备份与新存储，并为psql提供Postgres 17执行入口；内置集成测试演示docker exec协议。恢复完成后，用匹配备份迁移版本的代码启动隔离server，保留原APP_SECRET/JWT_SECRET，替换数据库和存储连接，禁止连接真实生成渠道。再验证登录、作品、历史Bundle和导出字节；主库GC门槛只能在真实生产快照演练验收后登记，不能使用本地夹具结果替代。

### 恢复演练步骤（每月一次，或开启备份后立即做第一次）

在生产以外的机器上做（本机电脑或临时云主机均可），全程不连生产库、不连真实生成渠道。

1. 拉取异地副本：`rclone copy r2:actiwave-backups/prod /secure/backups`（SSH 方式用 rsync 反向拉取）。只拉要演练的快照也可以，但 `blobs/` 必须完整。
2. 选最新快照：`ls /secure/backups/snapshots | sort | tail -1`，记为 `SNAPSHOT_ID`。
3. 校验摘要：`BACKUP_DIR=/secure/backups node apps/server/scripts/backup-runner.mjs verify $SNAPSHOT_ID`，输出 `verified: true`。
4. 起一个空的 Postgres 17：`docker run -d --name aw-restore -e POSTGRES_USER=restore -e POSTGRES_PASSWORD=<临时口令> -e POSTGRES_DB=actiwave_restore_drill -p 127.0.0.1:55432:5432 postgres:17-alpine`。
5. 按上面的 `restore` 命令恢复，`RESTORE_DATABASE_URL` 指向 `actiwave_restore_drill`，`RESTORE_PSQL_COMMAND_JSON` 用 `["docker","exec","-i","aw-restore","psql","-X","-U","restore","-v","ON_ERROR_STOP=1","-d","actiwave_restore_drill"]`。协调器会自动比对关键表行数与迁移记录，不一致即失败。
6. 冒烟：用与快照同版本的代码、快照里的 `environment.secret`（只取 APP_SECRET/JWT_SECRET，渠道相关配置置空）启动隔离 server，能登录、打开一部公开作品、读到历史 Bundle 和一个导出文件即通过。
7. 记录：把 `restore-status.json` 回传到生产 `/opt/actiwave/backups/`，管理监控据此显示演练日期；在 `docs/overview.md`「运维」一行记下日期、快照时间、耗时。耗时即实际 RTO 参考。
8. 清理：`docker rm -f aw-restore`，删除 `/secure/backups` 与恢复出的文件目录（含密钥）。

status.json提供最近备份和异机状态，restore-status.json提供隔离演练结果。管理监控将备份超过24小时、演练超过30天标为过期；文件/备份卷可用空间低于30%/15%分别警示。没有状态文件显示未配置/未验证，读取失败显示异常。

restore需要在备份根写入演练状态；异机演练结果应在人工核对后回传到生产备份根供监控读取。不要把本地测试夹具报告当作生产快照演练结果。

## 验证证据与限制

- 2026-12-07 生产首次启用：快照 972 个文件，备份约 1 分 45 秒，本机 1.2G、R2 1.13GiB；rclone check 本机与 R2 0 差异。同日在运维 Mac 上用生产快照隔离恢复：verify 通过，status ok、迁移记录一致，users 9、c_projects 23、c_project_versions 53、c_assets 1337 等关键表行数与快照一致，还原 1.8 秒（不含 1.2G 拉取约 2 分 10 秒）。未做隔离 server 冒烟；restore-status.json 按用户决定不回传生产。

- 1GiB稀疏文件五路HTTP下载，每路完整1073741824字节，主动放慢客户端验证背压；最终整套回归额外RSS峰值156860416字节，约150MiB，耗时20.6秒；此前独立运行约113MiB。客户端与API同进程，结果包含双方内存。后缀Range字节准确。
- 断线上传不产生ready导出/blob，重传成功；Range/HEAD/条件请求、旧租约和成功回执重放通过。
- 实际Postgres 17快照导出后修改活库，恢复仍得到旧时刻数据；文件池增量复用、损坏摘要、文件不可恢复时失败及GC租约释放均验证。恢复后真实HTTP登录、公开作品、历史Bundle、导出文件通过。
- Node22.23.2容器加载协调器成功；以真实Docker Compose和旧库夹具执行生产backup.sh，生成数据库、文件、配置和未配置异机状态。宿主包装失败路径及异机失败阻断另有无网络替身回归。
- 本轮恢复为1用户/1作品/2文件的小夹具，SQL/文件恢复及服务冒烟低于1秒，不代表生产RTO。目标RPO≤24小时/RTO≤4小时须用生产体量、真实接收端完整演练后再承诺。

测试入口见 [testing.md](../development/testing.md)。生产流式传输已通过 HTTP 验收，备份和 GC 保持关闭。生产结果见 [architecture-hardening.md](../archive/reports/architecture-hardening-progress-2026-10.md)。
