# 测试与隔离环境

在仓库根执行，使用 Node >=22、pnpm 10。`pnpm install --frozen-lockfile` 后先 `pnpm build` 构建依赖声明。server 的 NestJS 测试保留 SWC 装饰器元数据配置。

- `pnpm test` / `pnpm test:unit`：全仓纯单测，不创建/清空数据库，不执行 server e2e setup。
- `pnpm typecheck`：全仓类型检查。
- `pnpm test:integration`：真实 Postgres 数据库/API 测试，默认串行。

## 运行数据库集成测试

推荐单独的 Postgres 17 容器；不要使用开发库管理员连接。以下凭据仅用于临时测试容器：

```bash
docker run --detach --rm --name actiwave-integration-pg \
  -e POSTGRES_USER=actiwave_test -e POSTGRES_PASSWORD=test-only \
  -e POSTGRES_DB=postgres -p 127.0.0.1:55432:5432 postgres:17-alpine
docker exec actiwave-integration-pg pg_isready -U actiwave_test -d postgres
TEST_DATABASE_ADMIN_URL=postgres://actiwave_test:test-only@127.0.0.1:55432/postgres \
TEST_POSTGRES_CONTAINER=actiwave-integration-pg pnpm test:integration
docker stop actiwave-integration-pg
```

每次运行创建随机 `actiwave_test_<uuid>` 数据库、执行全部迁移并生成临时存储目录；结束后清理。配置缺失、非本机地址、非 `/postgres` 管理库或带 URL 参数时，在连接前拒绝。不会 DROP 已存在的固定库。失败或手动强杀进程可能留下本次随机库/临时目录，只在确认无其他测试使用后手动清理。

默认使用 mock 渠道，不注入生产密钥。globalSetup 显式设置测试 JWT/APP_SECRET、builder token、存储路径；测试从空库起步，不能依赖本机路由或资产。

## CI

GitHub Actions（ADR-046）：仓库托管在 GitHub 组织 Cloud-Reverie 下的私有仓库 `Cloud-Reverie/actiwave`（2026-11-22 起唯一远端，Gitee 已停用），`.github/workflows/ci.yml` 在推送 main 和 PR 时运行（Postgres 17 服务容器；依次为 frozen install、build、typecheck、`check:colors`（裸色值）、`check:shell`（通用壳盖章）、unit、integration，任一步失败后面全部跳过；集成测试不进入 Turbo 缓存）。推送前在本地按同样顺序跑一遍，两项检查不包含在 build 与测试里（P-106）。同一分支的新推送会取消旧运行。改动判断与构建测试在同一个任务里（GitHub 按任务向上取整到分钟计费）；build、typecheck、单测走 Turbo 本地缓存，缓存目录 `.turbo/cache` 经 actions/cache 在运行之间保留，没改动的包直接复用上次结果。推送到 main 时，如果合并的 PR 分支已与 main 同步、合并后代码与 PR 头提交完全相同，且 PR 上的构建测试已完整通过（「集成测试」一步成功），就沿用 PR 的结果跳过构建测试（运行结果仍是 success，Deploy 照常放行）；分支落后于 main 时照常跑完整 CI。想省掉这一轮，合并前先在 PR 页面点 Update branch。用 `gh run list` / `gh run watch` 查看结果。

## 本地构建纪律

开发服务的产物在 `apps/web/.next-dev`，构建与部署用 `.next`，开着开发服务也可以直接构建，两边不再互踩（P-31，2026-11-27 根治）。两边都会改写 `apps/web/next-env.d.ts` 里的类型路径，提交前用 `git checkout apps/web/next-env.d.ts` 还原。

## 浏览器 UI 验收

`apps/web/e2e/*.pw.ts` 使用 Playwright，配置默认访问 `http://127.0.0.1:3002`。先用独立 Postgres 17 测试库启动 server（3001）和 web（3002），执行迁移与 seed；server 的 `DATABASE_URL`、`STORAGE_DIR`、JWT / APP 密钥均使用测试专属值，不接生产或日常开发数据库。不要将 web 的 API 代理指向线上。

```bash
pnpm --filter @actiwave/web exec playwright install chromium
UI_TEST_ISOLATED=1 pnpm --filter @actiwave/web test:ui
```

已有浏览器可用 `UI_TEST_BROWSER` 指定完整可执行文件路径。`UI_TEST_ADMIN_TOKEN` 可从该隔离环境管理员正常登录响应取得；不提供时管理页面场景明确跳过，不能报告全部通过。令牌不写进代码或提交。

配置要求显式设置 `UI_TEST_ISOLATED=1` 且目标为本机地址。场景通过真实 API 新注册临时账号 / 作品并清理本次作品；账号记录留在临时库，整体验收后清理该隔离环境。AI 请求使用响应替身，意外付费请求会被浏览器阻断。生产环境只执行另行准备的只读检查和可清理的小范围冒烟，不能把这套批量测试指向生产。

默认结果输出至仓库外 `../tmp/ui-browser-results`（相对 `code/` 仓库根）；仅失败截图 / trace，录像关闭。可用 `UI_TEST_OUTPUT` 改到另一个仓库外目录。缺价、预算待核对、渠道协议与构建机离线的服务端分支还需结合全量集成测试，不能单靠页面截图断言。

### 平台截图矩阵

`e2e/visual-matrix.pw.ts` 在桌面（1440）与手机（390）两种宽度下截取 30 个页面，用来确认样式重构没有改变外观。只在设置 `UI_VISUAL_DIR` 时运行，基线放在该仓库外目录。它依赖隔离库里 seed 的管理员与演示作品「雾都疑云」：

```bash
UI_TEST_ISOLATED=1 UI_VISUAL_DIR=<仓库外目录> UI_VISUAL_ADMIN_PASSWORD=<seed 时的管理员密码> \
  pnpm --filter @actiwave/web exec playwright test e2e/visual-matrix.pw.ts --update-snapshots   # 改动前生成基线
UI_TEST_ISOLATED=1 UI_VISUAL_DIR=<同一目录> UI_VISUAL_ADMIN_PASSWORD=<同上> UI_VISUAL_THRESHOLD=0.03 \
  pnpm --filter @actiwave/web exec playwright test e2e/visual-matrix.pw.ts                      # 改动后比对
```

`UI_VISUAL_THRESHOLD` 是逐像素色差阈值，默认 0.2 会放过浅色底上的细微色相变化；审计颜色时用 0.03。监控页的实时数值、Next 开发角标会被隐藏，SVG 动画停在起点。

### 播放器截图矩阵

`e2e/player-matrix.pw.ts` 给播放器皮肤改造兜底（[执行计划](../archive/plans/player-skin-execution-2026-11.md) A0）。它不连 server，也不登录：被测页面是播放器试衣间 `packages/runtime-react/lab`，用固定示例作品「灯下来信」（`lab/fixture.ts`，画面全是内联 SVG）渲染 `ActiwavePlayer`，工作区依赖直接指向源码，改完不用先 build。

矩阵是主题（`none` 无主题、`lingbo`、`neon`、`tang`、`steampunk`、`future`、`extreme` 极端自定义主题）× 尺寸（桌面 1280×720、紧凑模式 844×390）× 语言（中、英），每组截标题、旁白、设置、对白、展开的操作栏、退出确认、选择卡、结局、回廊九个画面，另有选角、结局信息、剧情线画卷背景、回响、图鉴、出场与收录、身份卡、图鉴自定义名称与章节结算（`recap=voice|text`：顶栏章名、跨章的结算页、结局页的「继续」、结局之后的结算页，ADR-064）与回廊一章一卷（章节列表、分章画卷与卷尾出口，已解锁与未解锁各一组）、章节画卷背景（`backdrop=chapter`）各组，清单见文件头注释，共 896 张。时钟由 Playwright 接管，自动播放和过渡只在显式推进时发生，两次连续运行零差异。

```bash
pnpm --filter @actiwave/runtime-react lab   # 试衣间，http://127.0.0.1:3010/?theme=tang&lang=en&spoiler=names
UI_TEST_ISOLATED=1 UI_VISUAL_DIR=<仓库外目录> PLAYER_LAB_URL=http://127.0.0.1:3010 \
  pnpm --filter @actiwave/web exec playwright test e2e/player-matrix.pw.ts --update-snapshots   # 改动前生成基线
UI_TEST_ISOLATED=1 UI_VISUAL_DIR=<同一目录> PLAYER_LAB_URL=http://127.0.0.1:3010 \
  pnpm --filter @actiwave/web exec playwright test e2e/player-matrix.pw.ts                      # 改动后比对
```

`PLAYER_THEMES=none,tang` 只跑部分主题。`e2e/player-motion.pw.ts` 用同一个试衣间检查选择时画面「呼吸」：4× CPU 降速下帧率不低于 30，减少动效时没有动画（只需 `PLAYER_LAB_URL`）。试衣间另有两个开发用参数：`ready=title:menu,button:pack` 把还没上线的版式临时登记为已实现（就绪闸门，ADR-061 补充七），预览纹样包套装上线后的样子；`view=sheet&pack=tang-palace` 是纹样包图形样张，暗色与亮色语义色各一份，用来目测图形。规则：皮肤改造期间 `none` 的截图必须零差异；有主题的截图有变化时逐张确认后再更新基线。

## 媒体容量与真实备份恢复

先构建server，或显式设置RESTORE_SERVER_ENTRY为隔离构建的dist/main.js。TEST_POSTGRES_CONTAINER必须指向上述Postgres17容器，供pg_dump/psql使用；CI由service id自动注入。没有此配置会明确跳过真实备份恢复测试，不能据此宣称恢复通过。

```bash
TEST_DATABASE_ADMIN_URL=postgres://actiwave_test:test-only@127.0.0.1:55432/postgres \
TEST_POSTGRES_CONTAINER=actiwave-integration-pg \
RUN_LARGE_MEDIA_TEST=1 pnpm --filter @actiwave/server test:integration
```

默认跳过1GiB五路容量测试；设置RUN_LARGE_MEDIA_TEST=1才实际读取5GiB。MEDIA_BENCHMARK_REPORT与BACKUP_RESTORE_REPORT可指定仓库外JSON报告路径。真实恢复只创建随机隔离库，不覆盖业务库；付费生成渠道不参与。备份脚本的成功/数据库dump失败/异机失败分支由本地命令替身另测，禁止测试连接真实SSH接收端。
