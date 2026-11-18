# 凌波 ActiWave · 创作流程 MVP 收尾计划 v0.1

> 2026-09-08 · 基线 commit `d834b98`(生产已部署,LLM 生成链路真机可用)
> 依据:artifact/mvp-plan-v0.1.md(原始计划)+ 2026-09-08 全项目评审(memory/decisions.md 当日条目)
> **本计划面向 AI 执行者**:自包含、指明文件触点与验收标准;执行前必读 §0 与 §1。

---

## 0. 给执行 AI 的必读(规则与纪律)

**权威文档**(冲突时以仓库内为准):
- `AGENTS.md`(工作区根):技术栈冻结、架构三原则、常用命令
- `code/docs/decisions.md`:ADR-001~024,**改架构前先查是否已有决策**
- `code/docs/pitfalls.md`:P-01~P-35 坑单,动手前通读一遍
- `memory/MEMORY.md`:会话级进度记忆(人类维护,可参考)

**架构三原则**(违反即返工):
1. 内容模型自有:三层剧本格式(设定集→分支图→分镜)是核心资产,schema 单源在 `packages/dsl`(zod)。
2. 一套运行时、两种壳:站内播放与独立导出共用 `runtime-core`(纯 TS 零依赖);平台能力(渲染/存档/音频)收进壳 port,不渗透核心。
3. 生成后端可插拔:第三方生成能力走适配器(`packages/llm`/`packages/generation`),不进核心。

**技术栈(已冻结)**:pnpm@10 + Turborepo monorepo(`code/`);server=NestJS+Fastify :3001;web=Next.js :3002(一站三区:消费端 `/`、创作端 `/create`、管理端 `/admin`);agent=纯 worker(pg-boss);库包(dsl/api/db/llm/generation/queue/storage/runtime-*)保持纯 TS;数据模型单源 `packages/db`(新表先写表定义再派生契约);API 契约单源 `packages/api`(drizzle-zod 派生响应 schema,DTO 手写)。

**执行纪律**:
- 在 `code/` 内工作;git main 分支;conventional commits(`feat: ...`);每个工作包独立成 commit 序列。
- **修 dsl/api 等库包源码后必须逐包 `pnpm --filter <pkg> build`**(server/web 引 dist,不重建会运行时 500/类型旧,P-30)。
- **dev/build 互踩(P-31)**:dev server 运行时不要跑全仓 `pnpm build`(next build 与 next dev 互踩 .next);按需 `pnpm --filter` 构建;要全仓 build 先停 web dev。
- 测试:`pnpm test`(vitest;server e2e 连真实 Postgres 测试库,需本地 Docker pg 在跑)。**验证退出码不要接管道**:`pnpm x >/dev/null 2>&1; echo $?`,或 zsh `echo ${pipestatus[1]}`(P-35)。
- 新端点必须同步:`packages/api` 契约(endpoint 定义 + client 方法)→ server controller(service 注释模式照抄现有 `assets.service.ts`)→ 必要时 admin 页面访问规则(casbin p 行,见 `packages/db/drizzle/0004_page_access.sql` 的种子模式)。
- schema 演进用 zod `.strict()`(P-28:默认 strip 会让旧数据静默"合法",懒迁移永不触发)。
- server 生产镜像新增 workspace 依赖时,Dockerfile 运行层补 `COPY --from=build`(P-06);新增带构建脚本的包补根 package.json `pnpm.onlyBuiltDependencies`。
- UI 新页面完成后用浏览器实测(browser-use 插件 control-browser skill,主 agent 专用;IAB 标签页);本地管理员 `admin/admin12345`;`localStorage.getItem("actiwave.token")` 可在页面 console 直测 API。
- 部署(仅在用户要求或工作包收尾时):`cd code && ./scripts/deploy.sh --server=<生产服务器>`;生产 .env=`/opt/actiwave/.env`(新增 env 键必须同步补进 compose/deploy,参考 APP_SECRET 教训 P-35)。
- 重大决策先给「推荐+理由+备选」请用户拍板,定稿登记 ADR 进 `code/docs/decisions.md`(下一个编号 ADR-025);技术坑登记 `code/docs/pitfalls.md`;不擅自扩大范围。

---

## 1. 现状基线(2026-09-08 评审结论)

### 已完成且质量良好(不要动)

| 能力 | 位置 | 备注 |
|---|---|---|
| 账号/RBAC(动态 Casbin) | server modules/auth,users,admin;web /login /register /account | 正交三角色,页面访问策略化 |
| 项目 CRUD + 三层画布 | server modules/projects;web /create/projects/[id]{,/codex,/graph,/graph/shot/[shotId]} | 乐观锁+历史版本+布局视图态;Beat 拍平 8 列(ADR-018);选择卡(ADR-023) |
| AI 生图全链路 | server modules/assets+llm;apps/agent;web /create/tasks | 图组按槽位失败+重试(ADR-024);MiniMax 国内站已配 |
| LLM 管理面 | server modules/llm;web /admin/llm* | 渠道/模型/路由/skill 覆盖/用量 |
| DSL v1 + 校验分层 | packages/dsl | validateGraph/validateShotChoices/choiceWarnings/extractMentions |
| 数据模型 | packages/db | 16 表;`c_project_versions`(发布快照表)**已建但无写入方** |

### 未完成(本计划范围)

1. **运行时 0%**:`packages/runtime-core|react|web` 合计约 100 行占位;状态机/选择卡执行/守卫求值/存档/播放器全无;无任何 app 引用 → 创作端无试玩(WP-R)。
2. **发布链路缺失**:无 publish 端点、无 bundle 构建、无状态机流转 UI(WP-P)。
3. **消费端未开工**:首页占位文案,无作品列表/详情/播放页(WP-P)。
4. **AI 剧本两阶段生成缺失**(MVP 必做项):只有 profile 扩写+图组,无分支图/分镜起草(WP-G)。
5. **素材上传/资产库缺失**:资产只能 AI 生成;`/create/assets` 侧边栏占位(WP-A)。
6. 质量债若干(WP-C)。

### 依赖关系

```
WP-R(运行时+试玩)──┬──> WP-P(发布+消费端)   # 播放器是消费端的核心组件
                    └──> WP-G(AI 剧本)      # 生成结果需要试玩验证可玩性
WP-A(资产上传)────> WP-P(封面) / 独立可做
WP-C(清理)任意时机
推荐顺序:WP-R → WP-P → WP-G → WP-A(穿插 WP-C)
```

---

## 2. WP-R · 运行时与试玩(M0 收尾,最高优先)

**目标**:demo《雾都疑云》(seed 注入,`apps/server/scripts/demo-project.mjs`)在浏览器完整可玩;创作端任一项目可一键试玩。

### 2.1 输入契约(全部已存在于 packages/dsl,不要另造)

- `Graph`:nodes(start 唯一 | shot{shot=slug} | ending{shot})+ edges{from,to,guard?:Condition,label?};守卫边序由 `ensureEdgeOrder` 保证(守卫在前,无条件兜边最后)。
- `Shot`:{slug,title?,intent,beats[≥1],choices[],effects[],bgm?{asset?:AssetRef,prompt?}};`Shot.effects` 进场全部生效。
- `Beat`(8 列):{id?,durationMs,description,shotSize,cameraMove,lighting,dialogue[],sfx};id 是选择卡锚点。
- `ChoiceCard`:{id,anchorBeat,narration,options[2-4]:{id,label,effects:VarEffect[],goto?,condition?}}。
- `Condition`:{all[]|any[]|not}递归 或 叶子{var,op:eq|ne|gt|gte|lt|lte,value};`VarEffect`:{key,op:set|add,value}(add 仅 number)。

### 2.2 呈现模型(MVP 决策,已按 ADR-018/023 数据形状定)

新 Beat 模型**没有** bg/sprite 指令(ADR-018 删除),画面按以下规则派生:
- **背景**:进入 shot 时,取本镜 beats(描述+对白)中 @ 引用的**场景类实体卡** → 其 `visual.slots` 的 establishing 图;无则沿用上一镜背景;再无则纯色底。
- **立绘**:beat 文本中 @ 引用的**人物类实体卡** → 槽位优先 full_front、fallback portrait(`MAIN_IMAGE_SLOT_ORDER` 可参考);@ 人物在当拍显示。
- **文本区**:beat.description 作旁白;dialogue[] 逐条显示(speaker+text)。
- **音频**:Shot.bgm.asset 存在则循环播放(经存储 URL),否则静音;sfx MVP 不播放(数据保留)。
- **不渲染**:镜头运动/光影氛围/时长自动推进(MVP 交互=用户点击推进,durationMs 不驱动);视频后置。
- **资产 URL**:实体卡 `visual.slots[].asset.assetId` → 资产行 storageKey → `/api/files/{key}`(dev)。组装 playdata/bundle 时解析成完整 URL 列表随数据下发,播放器不做二次解析。

### 2.3 runtime-core(纯 TS,零依赖,只依赖 @actiwave/dsl 类型)

删除现有 `BeatKind` 旧残留;实现:

- `EngineState`:{schemaVersion,vars:Record<string,number|boolean|string>,position:{shotSlug,beatIndex},bgm?:string,history?…}(定位当前拍;选择卡暂停态、结局态由 position 派生或显式 phase 字段)。
- `EngineEvent`:`START` | `ADVANCE`(用户点击推进)| `SELECT_OPTION{optionId}` | `LOAD{state}`。
- `EngineCommand`(输出,壳消费):`RENDER_BEAT{背景assetUrl?,立绘[{entity,assetUrl}],旁白,对白[],bgm?}` | `SHOW_CHOICES{narration,options[](已滤 condition?——MVP 不求值,全显示)}` | `GOTO_SHOT`(内部)`SHOT_EFFECTS`(内部)` | `END{endingShotSlug}` | `SAVE_POINT`(拍推进后)。
- **执行语义(照 ADR-023 原文实现)**:
  1. START:定位 start 节点指向的首个 shot;应用 Shot.effects(全部生效);输出首拍 RENDER。
  2. ADVANCE:beatIndex+1;若新拍有锚定 ChoiceCard → 输出 SHOW_CHOICES 并阻塞 ADVANCE(等待 SELECT_OPTION);拍尽 → 出边选择:同源边**按序**求守卫,取首个满足者(无条件边=兜边,由边序保证在后);命中 → 进目标 shot(应用其 effects,输出首拍);目标为 ending shot → 播完其 beats 后 END。
  3. SELECT_OPTION:按序应用该选项 effects;有 goto → 跳目标分镜(同镜后续拍跳过);无 goto → 顺序继续(镜内无下一拍则走 2 的出边逻辑)。
  4. 守卫求值:Condition 树递归,叶子 `{var,op,value}`;类型不匹配按 validate 同款规则报错(理论上编辑期已拦)。
- **纯函数**:`transition(state,event,bundle) → {state',commands[]}`;vars 不可变更新;同输入同输出(确定性回放)。
- **存档序列化**:`serialize/deserialize(state) → JSON{engineVersion,schemaVersion,vars,position}`;版本不符返回 null(拒绝读档)。
- **测试(vitest)**:守卫求值真假分支/组合树;选项 effects 应用与 goto/无 goto 两种继续;边序兜边;结局 END;存档往返;demo 剧本全流程跑通断言变量与结局(把 demo-project 的 DSL 构造直接 import 进测试)。

### 2.4 壳层

- `packages/runtime-react`:`<ActiwavePlayer bundle onExit>` 组件——持引擎状态(useReducer 包 transition)、点击推进/点选项、渲染分层 DOM(背景层/立绘层/文本框/选项浮层/BGM `<audio>`);存档 port 注入(默认 localStorage,key=`actiwave.save.{projectId}.{version}`);读档提示(有档→继续/重来);结束画面(结局标题+重玩)。改掉假注释。
- `packages/runtime-web`:MVP 可先只保留 `Renderer` 接口与 NoopRenderer 兜底,DOM 渲染允许直接实现在 runtime-react(react 本身就是 web 壳)——**不要**为此给 core 加 DOM 依赖。若实现独立 DOM Renderer 更好,但非必须。
- 预加载:背景/立绘图 URL 在 RENDER 前一拍 prefetch(简单 `new Image()`),防黑屏;MVP 可先同步加载+loading 态。

### 2.5 server 试玩数据端点

- `GET /api/creator/projects/:id/playdata`(登录态=作者):实时读草稿组装 `{schemaVersion, meta{title,premise}, variables, codex[](实体卡+已解析槽位图 URL), graph, shots{slug→Shot}}`;先跑 `validateGraph`(校验不过 → 400 带首个 issue,前端提示先修图)。bundle 形状在此定义好,**WP-P 的发布 bundle 复用同一组装函数**(放 server 侧 `projects.service` 或新 `publishing` service,导出 `assemblePlayBundle(projectId, {resolveAssets:true})`)。
- 资产 URL 解析:c_assets 表按 id 批量查 storageKey → `storage.publicUrl`(采纳过的资产);`ast_*` 占位 id(demo seed)→ 空串(播放器跳过显示,不报错)。

### 2.6 编辑器集成

- 分镜画布顶栏 + 作品画布作品卡各加「▶ 试玩」按钮(禁用条件:validateGraph 未过;tooltip 提示原因)。
- 路由 `/create/projects/[id]/play`(沉浸布局,复用画布退壳机制,参照 graph/shot 的沉浸路由),加载 playdata → `<ActiwavePlayer>`;退出按钮回画布。

### 2.7 验收标准

- [ ] demo《雾都疑云》浏览器完整可玩:三条结局按守卫(hp/clues/trustWan)正确到达;选择卡弹出→选项效果生效→goto 跳转正确;BGM 播放;存档→刷新→读档继续且变量一致。
- [ ] 自建最小项目(1 start→1 shot→1 ending)试玩通过。
- [ ] runtime-core 测试全绿;core 无 DOM/window 引用(grep 断言可在测试里做)。
- [ ] 浏览器实测记录(截图/步骤)留 memory。

---

## 3. WP-P · 发布与消费端

**目标**:用户 A 发布作品 → 匿名用户 B 在公开站发现、玩通;admin 可下线。补齐 app.module.ts 规划的 `publishing`/`play` 两模块。

### 3.1 发布(server `modules/publishing`)

- **状态机**:`draft → published → offline`(db 枚举 `project_status` 追加 `offline` 值:packages/db/src/enums.ts 值元组 + drizzle 迁移;append-only 安全)。visibility(private/unlisted/public)语义:public 进公开列表;unlisted 不进列表、直链可玩;private 仅作者。
- `POST /api/creator/projects/:id/publish`(body 可选 changelog):
  1. 前置校验:owner;`validateGraph` + 全部 shot `validateShotChoices` 通过;≥1 ending;start 有出边(校验已含)。
  2. `assemblePlayBundle(projectId)`(WP-R 2.5 的组装函数)→ 写 `c_project_versions`(version=max+1,bundle,changelog,publishedBy=当前用户)。
  3. `c_projects.status='published'`。幂等:重复 publish 生成新版本。
- `POST /api/creator/projects/:id/offline`(作者或 admin):status='offline',版本保留;再次 publish 走新版本。
- 编辑器 UI:作品列表行 + 作品画布作品卡加「发布/更新版本」按钮(changelog 输入)与状态徽标(draft/published/offline 可点击查看版本历史);发布前校验失败的 issue 列表展示。
- **版本兼容**:bundle 内嵌 schemaVersion;玩家存档记 `{projectId,version}`;runtime `SUPPORTED_SCHEMA_VERSION` 不符→提示版本过旧需重开(ADR:发布即快照,更新不影响已有存档——MVP 播放页默认播最新版,带版本参数可播历史版)。

### 3.2 消费端 API(`modules/publishing` 内 Controller,全部 @Public)

- `GET /api/works?cursor&limit` — published+public 列表(标题/简介/封面 URL/作者昵称/updatedAt/版本号),游标分页;SSR 直出消费。
- `GET /api/works/:projectId` — 详情(+版本列表摘要);unlisted/private → 404(直链语义:unlisted 详情可访问、列表不含,private 一律 404)。
- `GET /api/works/:projectId/versions/:version/bundle` — 播放数据(缓存友好,immutable);`latest` 别名。
- 详见契约要求:全部进 `packages/api`(新 `works.ts` 契约文件;响应 schema 手写)。
- 播放进度云存档:**MVP 降级为 localStorage**(WP-R 已含),云存档后置——见 §8 待拍板 #1。

### 3.3 消费端页面(web)

- `/`(改造首页):作品目录卡列表(封面/标题/作者/简介),空态引导去创作;数据 SSR(fetch 公开 API,同源)。
- `/works/[id]`:详情页(封面大图/premise/作者/「开始游戏」+「继续存档」若有);未发布跳 404。
- `/works/[id]/play`:沉浸播放页,`<ActiwavePlayer>` 消费 published bundle;**匿名可玩**(无登录门槛)。
- SiteHeader 加「作品」导航(公开);登录/未登录都可见。
- 页面公开性:消费页不走 RequireAccess(参照首页 `/` 现有模式);新增 casbin p 行仅当需要登录态 API 时才加。

### 3.4 admin 运营

- `/admin/works`(侧边栏「运营工具」占位接此,或新菜单项):published 全量列表(不分 visibility)、下线/恢复按钮、版本/发布人/时间;调 admin 端点(`GET /api/admin/works`、`POST /api/admin/works/:id/offline|publish`)。
- 文本机审:**后置**(原计划 M3 项,见 §8 待拍板 #3)。

### 3.5 验收标准

- [ ] 发布 demo → 匿名浏览器(无痕)在 `/` 看到、`/works/:id` 详情、play 页玩通一条结局;存档刷新可继续。
- [ ] 作者编辑草稿后再发布=v2;v1 播放页(带版本参数)内容不变。
- [ ] unlisted 不进列表但直链可玩;offline 后全 404。
- [ ] admin 下线/恢复生效;下线后消费端立即不可见。
- [ ] 契约漂移测试(server test 里已有 docs.e2e 的漂移检查模式,新端点纳入)。

---

## 4. WP-G · AI 剧本两阶段生成

**目标**:空项目 → AI 起草分支图 → AI 逐镜起草 beats → 试玩验证可玩。这是「AI 原生平台」的核心能力,也是 M4 onboarding 的地基。

### 4.1 skill 注册(复用 ADR-020 双层配置)

`apps/server/src/modules/llm/skills.ts` registry 新增(代码默认模板+变量,admin 可覆盖):
- `script.graph.draft`:输入=premise+设定集实体摘要(name/type/profile 截断)+变量表+期望规模(默认 5 场 3 结局);输出=**结构化 JSON**(zod schema:GraphDraft{nodes[{kind:shot|ending,slug 建议,title,intent 一句话}],edges[{from,to,guard?:Condition,label?}],variableSuggestions[]})。
- `script.shot.beats`:输入=shot.intent+图上下文(前驱/后继节点标题)+@ 可用实体表+变量表;输出=BeatsDraft{beats[](严格对齐 8 列:durationMs/description/shotSize/cameraMove/lighting/dialogue/sfx,**枚举值取自 ShotSize 12 值/CameraMove 9 值,zod enum 校验,非法即拒**) ,choices?[](可选建议,含 anchorBeat 对 beat 的引用)}。
- 输出走 `generateStructured`(`packages/llm`,JSON 校验失败即报错,MVP 单次不重试);prompt 模板遵守 skills.ts 现有措辞纪律注释。
- 路由:admin /admin/llm/routes 配 `script.* → MiniMax-M3`(部署后手工配置一次;计划文档写明操作步骤,参照 memory/decisions.md 2026-09-08 生产配置条目)。

### 4.2 server 端点

- 扩展现有 `POST /creator/projects/:id/ai/:skill`:skill 声明 `format:"json"` 时走**非流式**(LlmService.resolve → provider.chat → generateStructured,整体返回;超时用 provider 已有 300s 上限,网关侧建议 HTTP 无额外超时或 ≥310s)。
- 新端点(或复用 ai/:skill + 应用动作分离,推荐分离):
  - `POST /api/creator/projects/:id/script/graph-draft` → 返回 GraphDraft(纯预览,不落库)。
  - `POST /api/creator/projects/:id/script/graph-apply`(body=GraphDraft)→ 服务端:为每个节点创建 shot(占位 beats 1 拍,intent 填充,slug 冲突时后缀去重)→ 写 storyboard map(整图快照,版本+1)→ 变量建议可选并入(marge 进 variables,冲突跳过)→ 返回新图。**整体替换当前图**,仅当图为空或用户显式确认(前端 confirm 文案带"当前图将被替换",历史版本可恢复)。
  - `POST /api/creator/projects/:id/script/shots/:slug/beats-draft` → BeatsDraft 预览。
  - `POST /api/creator/projects/:id/script/shots/:slug/beats-apply` → 替换 beats;**先合并建议 choices 再跑 validateShotChoices**,失败→400 带 issue 拒绝应用(原子:校验过才写);已有 choices 锚点引用被删 beat 时一并返回冲突说明。

### 4.3 编辑器集成

- 分支图画布工具栏「AI 起草」→ SideSheet:参数(场数/结局数)+生成中态(非流式,转圈+预计 30~90s 提示)→ 预览(节点/边/守卫列表,守卫变量非法标红)→「应用到画布」。
- 分镜画布分镜卡菜单/顶栏「AI 起草本镜」→ 预览表格(与现有 beats 表同列对比)→「应用替换」。
- 生成中防重入(按钮 disabled);错误展示 message。

### 4.4 验收标准

- [ ] 空项目(有 premise+2 实体卡)→ AI 起草 7 节点 3 结局图 → 应用 → 画布正常渲染、保存通过校验。
- [ ] 任一 shot AI 起草 beats(≥3 拍,枚举全部合法中文值)→ 应用 → 分镜表可编辑、保存通过。
- [ ] 全链路:AI 图 + AI beats → 试玩玩通一条结局。
- [ ] 生成 JSON 非法时的报错可读(不白屏)。

---

## 5. WP-A · 素材上传与资产库

**目标**:创作者可上传自己的图/音频,实体卡可手动换图,作品可设封面。

- **multipart**:`apps/server/src/main.ts` FastifyAdapter `register(fastifyMultipart)`(新增依赖 `@fastify/multipart`;注意 Dockerfile 运行层 COPY 不受影响——它是外部依赖非 workspace)。
- `POST /api/creator/projects/:id/assets/upload`(multipart:file+可选 kind 覆盖):白名单 png/jpg/webp/gif(≤10M)、mp3/wav/ogg(≤20M);kind 按 MIME 推断;key=`{projectId}/assets/{assetId}.{ext}`(直接正式区,无 tmp/采纳语义,provenance={source:"upload",filename});status=ready。
- `GET /api/creator/projects/:id/assets?kind=&cursor=`(项目资产列表,上传+AI 采纳混合);`DELETE .../assets/:assetId`(被实体卡槽位引用 → 409 带引用清单;AI pending/generating 拒删)。
- web `/create/assets`(侧边栏去掉「即将上线」):两层——项目选择列表 → 项目资产网格(按 kind 分区 tab;上传拖拽/按钮;预览大图;复制 assetId;删除)。复用 ListView/SideSheet 风格。
- 实体卡编辑面板:槽位区每槽加「从资产库选」(弹层选图→visual.slots[slot].asset={assetId});保留现有 AI 生成入口。
- 封面:作品卡编辑面板加封面选择(资产库图片)→ `PATCH /api/creator/projects/:id` 接受 coverAssetId(契约补字段);消费端列表/详情显示封面(无封面→首张场景图或纯色占位)。
- 顺手项:bgm 编辑(分镜画布分镜卡面板:资产库音频下拉 → Shot.bgm.asset);mention-field.tsx 缩略图占位接真图(assetId→publicUrl)。

**验收**:上传 png/mp3 → 资产库可见可删;实体卡手动挂图显示缩略图;封面设置后作品列表显示;上传+AI 资产同库混排。

---

## 6. WP-C · 质量债清理(可穿插)

| 项 | 触点 | 说明 |
|---|---|---|
| dsl 补测 | packages/dsl/src/index.test.ts | validateShotChoices/choiceWarnings/extractMentions/ChoiceCard schema/Beat strict 拒旧结构(ADR-023 目前零测试) |
| runtime 残留清理 | packages/runtime-core/src/index.ts | WP-R 顺带:BeatKind 删除;runtime-react 假注释 |
| token 双令牌 | server auth + web | M1 遗留:refresh+httpOnly cookie;configureApi getToken 注入点已预留 |
| 改密码 | server users + /account | POST /api/users/me/password(旧密码验证+argon2) |
| 任务队列过滤 | web /create/tasks | ListView toolbar:kind/status 筛选(响应已可驱动) |
| 死代码 | web canvas-panels.tsx CodexPlaceholder;canvas-parts.tsx EntryNode 占位分支 | 删除 |
| 工作区根 README | ../README.md(相对 code/) | 还是「千幕」时期内容,更新为 ActiWave 现状 |
| 侧边栏「设定集模板」入口 | web create-sidebar.tsx | 做或删,二选一请用户拍板 |
| 立绘生成轮询→推送 | agent+web | 可选:SSE/WebSocket 推任务完成;MVP 保持轮询可接受 |

---

## 7. 里程碑总验收(MVP 完成定义)

按原始计划口径「注册→创作→发布→玩」:
1. 新用户注册 → 自助开通创作者。
2. 创建项目:写 premise/变量/实体卡 → AI 生图组采纳 → AI 起草分支图 → AI 起草 beats → 手动微调 → **试玩通过**。
3. 发布 → 匿名用户在公开站发现 → 玩通一条结局 → 存档继续。
4. admin 可下线该作品。
5. 全程无 500;`pnpm test` 绿;生产部署后复测 2-4。

## 8. 待用户拍板(执行 AI 遇到时停下问,不要自作主张)

1. **云存档降级**:MVP 播放存档用 localStorage(云存档需玩家身份+新表),是否接受?
2. **下线状态机**:已按 `draft→published→offline` 三态设计(db 枚举加值);若你想极简也可以 offline 并回 draft(不推荐,语义混)。
3. **文本机审**:原计划 M3 有第三方文本机审接入,MVP 建议后置(admin 人工下线兜底),是否同意?
4. **资产库入口**:已按全局页 `/create/assets`(选项目→资产网格)设计;备选=并入作品画布资产卫星卡。
5. **AI 剧本生成的路由**:生产需 admin 手工配 `script.*` 路由(部署后一次性操作),还是顺带做路由自动 seed(参照 imageset 三路由复制模式)?

## 9. 参考文档索引

- 架构蓝图:artifact/qianmu-architecture-v0.1.md;系统架构与选型:artifact/qianmu-system-arch-tech-v0.1.md
- ADR 全集:code/docs/decisions.md(本计划强相关:ADR-016/017 画布栈、ADR-018 Beat 拍平、ADR-021 槽位模板、ADR-022 图组、ADR-023 选择卡执行语义、ADR-024 生成超时/重试)
- 坑单:code/docs/pitfalls.md(P-31 dev/build 互踩、P-32 pg-boss 队列声明、P-28 zod strict、P-35 部署 .env 漂移)
- agent 服务方案:code/docs/agents.md;生产运维:memory/production-server.md
