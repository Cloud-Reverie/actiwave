# 架构决策记录(ADR)

> 随代码版本化的工程决策权威记录。格式:**背景 → 决策 → 备选与否决 → 代价/后果**。
> 按时间顺序追加编号;修改既有决策时新增条目并注明取代关系,不回头改写。

## ADR-001 · 项目定名「千幕」(2026-09-03)

- 背景:互动影游(AVG)创作与发布平台选名。
- 决策:定名「千幕」(qianmu)——千块幕布、千种一幕,平台体量感强。
- 备选与否决:影戏(影像×戏剧+皮影戏回声,未选)、岐光(稍生僻)、开滑(联想演出票务)、Storyfold(已被桌游占用)、互影(已有互影科技 AltStory,禁用)。
- 代价/后果:命名避坑共识——行业已有橙光、易次元、闪艺,避开「光」「次元」「艺」等用字。

## ADR-002 · Monorepo 与整体技术栈(2026-09-03,已冻结)

- 背景:MVP 启动前定工程骨架。
- 决策:pnpm@10 + Turborepo monorepo;后端 NestJS(Fastify 适配器,装饰器仅限 apps/server 接线层);前端全线 React 19,唯一站点 apps/web(Next.js 15);库包(dsl/runtime-core 等)纯 TS 零框架依赖,tsup 产 esm+cjs+dts;端口 server :3001 / web :3002。
- 备选与否决:Fastify+TSyringe/TypeDI 自拼(等于手搓 Nest 且维护差)、Ts.ED/Midway/FoalTS(生态小一个量级)、Awilix 函数式 DI(边界强制力回归自觉)。
- 代价/后果:NestJS 带来装饰器元数据对构建工具的硬约束(见 pitfalls.md P-04/P-05)。

## ADR-003 · DTO 校验用 zod(2026-09-03)

- 背景:server 请求校验方案二选一。
- 决策:zod 全仓单源,schema 推类型,server 模块内 `dto/` 用 zod + 统一校验管道。
- 备选与否决:class-validator(NestJS 默认)——装饰器风格,且与 dsl 形成双轨。
- 代价/后果:与 Drizzle 的 zod 集成(schema 推 infer)顺滑;后续演进为数据模型单源(ADR-007)。

## ADR-004 · 用户与权限模块(2026-09-03)

- 背景:第一个业务模块的范围与实现取向。
- 决策:登录标识 username(全局唯一,email 列留 nullable 备用);密码 argon2id(@node-rs/argon2);RBAC 用 roles + user_roles 两表、权限点为代码常量(common/rbac);主键 UUIDv7 应用侧生成;ORM = Drizzle + postgres.js;令牌单 access JWT(7d,payload 只放 sub,角色每请求查库);测试样板 vitest + unplugin-swc + fastify inject 连真实 Postgres。
- 备选与否决:email 唯一(架构文档原案,修订);permissions 表(等真需求出现再加);Prisma(已评估,Drizzle 胜出)。
- 代价/后果:角色变更即时生效但每请求多一次查库;refresh 双令牌与改密码归 M1。

## ADR-005 · 前端契约单源 @qianmu/api(2026-09-04)

- 背景:前后端接口类型与校验的一致性。
- 决策:契约包三层 contract(zod 单源)/ client(ApiClient + ApiError)/ react(TanStack Query hooks);同源策略——dev Next rewrites(/api → :3001)、生产 nginx 同域反代,client 无环境分支;表单 react-hook-form + zodResolver 消费同一份 schema;token 先 localStorage + useSyncExternalStore(401 在 client 层统一清 token 跳登录)。
- 备选与否决:OpenAPI 代码生成(多一步构建,类型体验差);各端手写类型(必然漂移)。
- 代价/后果:包出口必须满足 Node22 运行时与 TS Node10 双约束(pitfalls.md P-02/P-06):默认导出纯契约,浏览器内容走子路径。token 换 httpOnly cookie 归 M1。

## ADR-006 · 一站三区(2026-09-04)

- 背景:「web 与 studio 是同一个网站」——按角色进不同区域,而非两套应用。
- 决策:唯一站点 apps/web(Next.js),消费端 `/` 公开(SSR 保 SEO)、创作端 `/create`(creator)、管理端 `/admin`(admin),客户端路由守卫;角色正交三身份(user/creator/admin 互不嵌套、可并存、权限并集);注册默认 user,创作者自助开通(`POST /api/users/me/become-creator` 幂等);seed 管理员持全三角色,已存在的管理员幂等补齐;studio(Vite SPA)退役删除。
- 备选与否决:两种壳(web + studio 两应用)——被一站三区取代;admin 隐含其他角色——正交模型下不隐含。
- 代价/后果:区域入口统一在头部用户菜单(组件在 apps/web/components,布局层全局挂载);过程坑与解法沉淀于 pitfalls.md 及代码注释守卫。

## ADR-007 · 数据模型单一源(2026-09-04)

- 背景:Drizzle 表定义与契约 zod schema 手写两遍,字段漂移无机制约束;表量将在 M2 增长。
- 决策:表定义/迁移/枚举值元组唯一源头在 `packages/db`(`@qianmu/db`);响应型 schema 用 drizzle-zod 从表派生(`createSelectSchema` + Omit + extend),类型用 InferSelectModel 惰性别名(见 pitfalls.md P-11);请求 DTO(Register/Login/UpdateMe)刻意不派生——它们是接口策略,不是表的镜像;新表工作流:先写表定义 → 响应 schema 派生 → DTO 手写。
- 备选与否决:zod → drizzle 反向生成(信息不对称:zod 词汇表装不下外键/级联/列类型,无成熟工具);仅靠一致性测试(治标,表多后失效);维持手写(漂移风险随表量增长)。
- 代价/后果:浏览器 bundle 带上 drizzle-orm 表对象(MVP 可接受,有需要再拆出口);drizzle-zod 0.8.3 × zod v4 × drizzle-orm 0.45 实测兼容,但声明发射必须按惰性别名模式写。

## ADR-008 · 授权迁移 Casbin 路径规则(2026-09-04)

- 背景:权限点命名抽象(`admin:user:manage` 之类)对调用方无信息量;期望"路径规则 + 黑白名单,一处定义、新接口自动继承、全端适用"。
- 决策:授权引擎迁移 node-casbin(进程内,非独立服务)。请求判定 `enforce(userId, 路由模板, HTTP方法)`,路由模板取 Nest 元数据(非原始 URL,无规范化绕过面);策略 `p, 角色, 路径通配(keyMatch2), 方法, allow/deny`;默认拒绝。角色↔用户绑定继续以 `user_roles` 表为事实源(自定义 Adapter 实时读取),策略文件随代码演进。效果语义:默认拒绝 + deny 优先。
- 取舍:权限点命名抽象(admin:user:manage 等)整体退役——它对调用方无信息量且是双源隐患;细粒度需求出现时加路径规则而非拆权限点。用户↔角色变更后同步 `enforcer.reload()`(单实例即时生效;多实例需 watcher,未做)。
- 初始规则:`admin → /api/admin/*`;`* → /api/users/me、/api/users/me/become-creator`(登录即可用);@Public 路由(登录/注册/健康)旁路判定。
- 后果:新增接口默认继承所在模块的通配规则(模块未覆盖时 403,先补规则);细粒度需求(能看不能删)通过加规则实现,不再拆权限点;多实例部署需引入策略 watcher。

## ADR-009 · 权限金字塔:默认拒绝 + 角色层级(2026-09-04)

- 背景:期望明确的目标状态——admin 拥有全部页面与 API;creator 在其下禁用 admin 区;user 再禁用 creator 区(金字塔 admin ⊇ creator ⊇ user)。
- 决策:**加法实现,不做减法**。① admin 一条全量通配规则(`p, admin, *, *, allow`,新模块自动覆盖);② 显式角色层级 g 链(creator→user、admin→creator),新模块规则挂对应层、上层自动继承;③ 保留默认拒绝——"禁用某区"从未授权中免费获得,无需显式 deny。
- 否决:减法语义(先给全部再 deny 掉)。两条硬理由:① fail-open——新接口默认对 creator/user 开放,漏配 deny 即事故(默认拒绝体系下漏配 allow 只是 403);② deny-override 与多角色正交冲突——seed 管理员持全部三角色,user 角色的 deny 会把管理员锁在管理端之外,除非再引入优先级语义。
- 后果:deny 规则降级为"特例豁免"用途(如封禁单项能力),当前无场景;admin 详情页规则显示为通配一条;creator/user 直接规则为空(继承 user 层全局自助规则 + 未来模块规则)。
- UI 入口可见性(如头部「管理端」菜单项)属**业务限制**:前端按 me.roles 条件渲染、硬编码在页面组件中,不从 Casbin 策略派生——策略只管服务端 API 边界,入口藏不藏是产品决策(例:创作端对所有人可见以引导自助开通,管理端仅 admin 可见)。被撤角的账号因 me 缓存(staleTime 60s)可能短暂看到入口,点击仅得守卫提示页,数据边界仍由服务端兜底。

## ADR-010 · 权限所见即所得:废弃 * 主体,规则全部挂角色(2026-09-03)

- 背景:登录自助能力(`/api/users/me`、`/api/users/me/become-creator`)最初以 `*` 为主体授权——任何角色页都看不到这两条规则,"网页里看到的"不是权限的完整真相,违背所见即所得。
- 决策:一切 Casbin p 规则的主体一律是具体角色,不使用 `*` 主体;登录自助规则移交 user 角色名下(注册即 user,creator/admin 经 g 链继承到);无任何角色的账号无任何 API 权限(软封禁语义,可见可解释)。角色管理页(列表继承列 + 规则页自有/继承分区)= 权限的完整呈现。
- 实现:迁移 0002(幂等:DELETE v0='*' 的 p 行 + 补齐 user 角色两条自助规则);INITIAL_POLICY_RULES 同步改写;规则页继承区自近及远列出上级自有规则(只读,带维护跳转)。
- 备选与否决:`*` 主体 + UI 增设"所有登录用户"虚拟行展示——机制仍是隐形的,只是描了边;保留双轨(角色规则 + 代码内 @Public 之外的隐式授权)——双源漂移,重蹈 ADR-008 覆辙。
- 代价/后果:纯自定义角色(无 user 角色)的账号连自助接口也 403——正确且页面可见(该角色 0 规则、无继承);未来若要"自定义角色默认继承 user",属角色层级管理 UI 的演进(层级仍代码定义,见 ADR-009)。

## ADR-011 · 角色层级入库可配置(2026-09-03)

- 背景:层级此前由代码声明(role-hierarchy.ts 加载时注入 enforcer),UI 只能看不能配——"角色配置里可以选择继承"才算补全 ADR-010 的所见即所得;且自定义角色无法参与继承。
- 决策:层级入库 casbin_rule 的 g 行(v0=子角色, v1=父角色),迁移 0003 种子系统金字塔(creator→user、admin→creator);新建/编辑角色均可勾选继承,服务端校验:父角色须存在、不含自身、DFS 防环(剔除该角色现有出边后自各 parent 向上追溯,能回到自身即拒);删除角色清理其双向 g 边;层级变更后 enforcer.reload() 即时生效。
- 连带修复:RoleKeySchema 从系统角色枚举放开为 string——枚举状态下自定义角色既无法分配给用户(用户管理 roles 字段 400)也无法增改其路径规则;用户卡的角色候选改为动态(useAdminRoles,候选=roles 表全量)。
- 备选与否决:保留代码声明 + UI 只读——层级是权限真相的一部分,只读即不完整;独立 role_inheritance 表——casbin_rule g 行本就是 Casbin 的层级事实源,另立表是双源;写操作走 Casbin API 而非业务仓库——自定义 Adapter 本为 no-op 写(ADR-008),业务 API 直写数据库 + reload 是既有模式。
- 后果:role-hierarchy.ts 退役;层级图不变式 = 无环(校验在写入前);非 admin 实例的多实例场景仍需策略 watcher(未做)。

## ADR-012 · 页面访问纳入策略——一套规则管全端(2026-09-03)

- 背景:页面守卫 RequireRole 按角色名硬编码,与动态 RBAC 冲突——自定义角色无法被授予任何区域访问权;角色页也看不到页面级权限,所见即所得缺了一角。这是用户原始设想「路径规则 + 黑白名单,适用全端」的最后一环。
- 决策:页面路径与 API 路径同表管理(casbin_rule p 行;页面规则如 `/admin`、`/admin/*`、`/create`,method GET)。自查端点 `GET /api/users/can?path=&method=` → `{allowed}`(user 角色种子规则放行),判定与 API 边界完全同源(同一 enforcer)。前端 RequireRole 退役,改为 RequireAccess:按当前 pathname 经 useCan(缓存 staleTime 60s)查策略;头部「管理端」菜单显隐同样随 can("/admin")。种子(迁移 0004):user→/api/users/can、admin→/admin 与 /admin/*、creator→/create。
- 修订 ADR-009:「入口可见性属业务限制」部分撤回——管理端菜单显隐改由策略派生;「创作端入口常显」保留为产品决策(引导自助开通,守卫页仍走策略并给开通引导)。账户页 /account 仍仅要求登录(RequireAuth),不入策略。
- 备选与否决:前端内置路由→角色映射表——与策略表双源,又回到隐形规则;/me 返回派生布尔(isAdmin 等)——派生层遮蔽策略,自定义角色语义无法表达;下发全量策略到前端——泄露面大且需双端判定。
- 边界与代价:页面守卫仍是体验层(页面壳对谁都可达),数据安全始终由 API 鉴权兜底——本决策统一的是「表达」而非新增防线;每次进入区域多一次 can 查询(缓存共享,量小);策略变更后前端至多 60s 收敛(与 me 缓存一致)。

## ADR-013 · 项目更名「ActiWave · 凌波」(2026-09-05)

- 背景:项目由此前定名「千幕」(ADR-001)更名——新品牌 **ActiWave · 凌波**,描述「AI原生互动影游创作平台」;中文 slogan「凌波逐浪,梦起千章」,英文 slogan「Act on waves, where stories rise.」;新域名 actiwave.ai,新服务器(地址见工作区 memory/production-server.md)。
- 决策:① 包名空间 `@qianmu/*` → `@actiwave/*`,标识符全小写 `actiwave`,品牌书写 `ActiWave · 凌波`;② 一切用户可见文案(站点标题/登录注册/API 文档/健康检查 service 名/库包头注释)随新品牌;③ 基础设施同步:DB/容器/卷名 actiwave、部署目录 /opt/actiwave、nginx conf nginx-actiwave.conf;④ 历史文档(ADR-001~012、pitfalls 旧条目)不改写——记录当时事实。
- 连带发现与修复:P-20(postgres 无 require 条件 × Node 23.3+ require(esm) 解析变化)与 P-21(改名后须干净重建)。
- 部署迁移:老服务器(旧域名与地址见工作区 memory/archive)不再更新,新服务器首次部署需 DNS A 记录生效后 certbot 首签(见 scripts/deploy.sh 头注);本地 dev 数据随旧卷弃用重建。

## ADR-014 · 独占服务器部署拓扑:CF 代理 + 宿主 nginx(2026-09-05)

- 背景:新服务器(地址见工作区 memory/production-server.md)(Rocky 9,6C/5.5G)起初与 Dify 共存(Dify nginx 占 80/443),曾按「Dify nginx 按 Host 分流」方案设计;用户拍板 Dify 下线,服务器独占。
- 决策(业界通用形态):Cloudflare 代理(橙云,A 记录已指向源机)+ 源站宿主 nginx 监听 80/443 + Let's Encrypt 证书(acme.sh DNS-01,CF API Token 注入,含 *.actiwave.ai 通配,自动续期 reload nginx)+ 反代 127.0.0.1:3001(server)/3002(web)。80 与 443 都直接服务内容——CF zone SSL 无论 Flexible 还是 Full(strict)都可用,源站不做 http→https 跳转(Flexible 下会成环),浏览器侧跳转交给 CF Always Use HTTPS。
- 否决/弃用:与 Dify nginx 共存分流方案(耦合两系统,弃);容器化 nginx 绑 bridge 网关 IP 方案(多一层无谓间接,弃);CF Tunnel(建 tunnel 需额外权限,标准 nginx 足够)。
- Dify 处置:`docker compose down`(数据保留:/opt/dify 目录与 docker 卷,可恢复);ollama systemctl stop+disable。恢复方式:cd /opt/dify/docker && docker compose up -d。
- 代价/后果:CF→源站若 zone 处于 Flexible 则该跳为明文 HTTP(与 Dify 时期同等安全水位);收紧需在 CF 面板把 SSL 模式设为 Full (strict)(本 API token 无 zone settings 权限,属用户面板操作)。

## ADR-015 · 创作端内容模型:DSL schema v1 + Postgres JSONB 存储与版本管理(2026-09-05)

- 背景:M0 落地创作端。经多轮评审定稿:三层内容(设定集/分支图/分镜)+ 双轴锚点 + 变量条件树 + 版本管理;存储选型经「Postgres JSONB vs MongoDB」评审(访问模式整读整写、schema 单源纪律、事务/快照需求均倾向前者)。
- **DSL schema v1**(packages/dsl,SCHEMA_VERSION=1):Project = meta/premise/style/variables/codex/graph/shots;双轴锚点——叙事轴(premise→profile→intent,自动注入;text 开放记录默认不注入)、视觉轴(style.prompt→visual.prompt→镜头 prompt);条件树守卫({all|any|not}+{var,op,value},结构化不做自由表达式);Beat 拍级时间轴(bg/sprite/shot/line/narration/bgm/sfx/choice/wait)带 provenance;实体卡 type 开放枚举;稳定 slug ID(EntityId);文本字段上限校验层设。
- **存储**:单 Postgres。表:c_projects(平台配置固定列+variables jsonb+premise)、c_codex_entities/c_shots(slug 抽取列+doc jsonb 事实源,CHECK 防漂移)、c_storyboard_maps(1:1)、c_assets(元数据/生成状态/provenance,文件在对象存储)、c_project_history(编辑历史 append-only,保留策略:每项目 200 条/90 天)、c_project_versions(发布快照 append-only 永久,UNIQUE(project_id,version))。内容子表 ON DELETE CASCADE。
- **版本语义**:当前态小表热路径;恢复=旧快照拷贝为新当前态+source=restore 记录(历史只追加);发布回滚=切 releases 指针(表将来发布功能时加),旧版本永不删。整份快照不做 diff 存储;diff 仅 UI 展示时现算。
- 否决:MongoDB(文档库优势用不上,第二套运维+双 schema 源);变量行表(整读整写,唯一约束防御过度);settings 大 JSONB(固定形状配置拆列);items 独立表(type 开放枚举一张表);守卫自由表达式字符串(不可校验/不可视化/运行时需解析)。
- 代价/后果:MVP 单作者,图 JSONB 整文档乐观锁够用;多人协作→拆行表(机械迁移)+ops log 同步层,届时再演进;变量改名靠编辑器一键同步重命名(validate 兜底)。

## ADR-016 · 分支图画布编辑:整图快照保存 + 布局视图态分列(2026-09-06)

- 背景:画布从只读 spike 转正式编辑器(节点/边增删改 + 守卫编辑);同时卡片布局此前仅存 localStorage,跨设备丢失。
- **保存模型**:整图快照 + 乐观锁——`PUT /graph` 携带 `baseVersion`,c_storyboard_maps 加 `version int`(baseVersion=0 约定"尚无图"),不匹配返回 409(多 tab 覆盖防护)。否决节点/边级 CRUD:分支图是强关联结构,局部校验意义小,单作者场景下十几个端点+级联事务属过度设计,留给多人协作时再演进。
- **布局持久化**:同表新列 `layout jsonb`({nodePositions, edgeSourcePrefs}),布局是视图状态绝不进 DSL Graph(内容模型自有);结构与布局分两个端点——结构 `PUT /graph` 手动保存(乐观锁),布局 `PUT /graph/layout` 自动保存(debounce ~1s,后写赢,不 bump version 以免干扰结构乐观锁)。localStorage 降级为迁移源(服务端无布局且本地有缓存→自动上传)。
- **快速建分镜**:`POST /projects/{id}/shots {title,intent?}` 服务端补全最小合法 Shot(beats=[narration 占位];scene 取项目首个场景实体,无则自动建「默认场景」实体)。守卫编辑 MVP 为单条件(变量/op/值),组合树(且/或/非)后置;保存前自动把同源无守卫边排到守卫边之后(求值按序的兜底边语义)。
- 授权:Casbin 迁移补 `/api/creator/projects/*` 的 PUT/POST(原仅 GET/PATCH/DELETE)。

## ADR-017 · 画布栈架构:作品→分支图→分镜 三层画布,栈即 URL 函数(2026-09-06)

- 背景:用户提出三层画布(/project/{id}、/graph、/graph/shot/{id})+ 左上角悬浮球栈导航 + "旧画布收缩到左上角、被点卡片展开为新画布"的下钻动效。
- **栈是 URL 的函数,不设独立栈状态**:层级已编码在路由(/graph/shot/x ⊃ /graph ⊃ /project/id),当前 URL 即可推导栈;点悬浮球=导航,栈自动截断;刷新/分享链接无损重建。否决"历史栈 state"方案(与浏览器历史/多标签语义纠缠)。
- **路由制而非嵌套挂载**:任何时刻只有一个画布实例挂载(React Flow DOM 开销不叠加),子页面 URL 可直达;性能结论:RF 是 DOM/SVG 无空闲渲染循环,单层几十节点毫秒级,两层画布零压力。
- **动效**:View Transitions API(next-view-transitions@0.3.5 解 Next App Router 时机),旧画布收缩向左上角球、新画布自被点卡片位置展开(--vt-x/y CSS 变量);不支持的浏览器降级为直切。
- **交互约定**:双击分镜卡=下钻(高频),编辑分镜移至右键;下钻前 dirty/layoutDirty 拦截并提示先保存(路由卸载即丢)。悬浮球三层字标:作/剧/镜;左→右=后退球+栈层,当前层高亮。
- 占位与后续:分镜画布暂为标题/意图占位(拍级时间轴编辑器后置);作品详情页保持现有形态(点分支图卡带动效下钻),详情页自身"画布化"(设定集/资产卡自由摆放)留待内容模型细化后立项。

**2026-09-07 落地记录**:栈全面落地并扩展——作品页画布化(栈底:hub + premise/style/vars/codex/graph 五卫星 + 变量子卡,变量卡带引用数徽标,新端点 variables/usage);`/codex` 设定集画布成为栈第二层分支(与 /graph 平级,球「设」,分区布局:场景上/人物下/物品左/其它右);分镜画布落地分镜表(ADR-018)。动效收尾:悬浮球快照固有尺寸渲染(P-27)、连线流光光珠(SMIL animateMotion)全站三画布统一。

## ADR-018 · Beat 拍平为分镜表行 + @ 语法资产引用(2026-09-07)

**背景**:分镜详情页立项(画布 + 分镜表);原 beat 判别联合(bg/sprite/shot/line/narration/bgm/sfx/choice/wait)与"每行一拍、行行同构"的分镜表模型不匹配。

**决策**:
- **Beat 同构行**(8 列):durationMs(默认 2000)/ description / shotSize(12 值中文枚举,默认"中景")/ cameraMove(9 值,默认"固定")/ lighting / dialogue({speaker,text}[])/ sfx;镜号=视图序号不存。
- **资产引用 = @ 语法**:description 与 dialogue 中 `@名`(实体 name/slug 精确匹配);分镜页自动布局提取 @ 并集为上方资产卡;validateProject 校验未知 @。**Shot.scene/characters 移除**,引用单轨走 @。
- **类型收敛**:choice/wait 移除;bg/sprite 移除(画面=描述+镜位+运镜+光影,生成时自动拼实体卡);bgm 升分镜级 Shot.bgm。
- **不做向前兼容**:消费端未上线,v1 内直接重定义;存量 c_shots 懒迁移(读到旧结构即转换回写:shot→行、line/narration 并入前行 dialogue、sfx 并入前行、bgm→Shot.bgm、scene/characters→首行 @ 前缀;choice(选项效果互斥,并入进场会全部生效,语义错误)与 bg/sprite/wait 丢弃)。
- 镜位/运镜用**中文枚举值直接存储**(受控词表即导演语言,零映射;AI 中文语境生成直出)。

**后果**:runtime/生成管线未落地故无下游改造;beats 编辑 = 表行 CRUD;后续资产系统接入时 @ 解析即关联卡数据源。

## ADR-019 · 资产生成服务拆分为 apps/agent:队列 + 适配器,MVP 起步(2026-09-07)

**背景**:资产生成(图/声音/视频)由 agent 代替用户完成(调第三方生成 API → 写对象存储 → 落库)。任务形态(分钟级异步、可积压、需重试)与 apps/server 的同步 API 完全不同,用户拍板拆分。方案详见 `docs/agents.md`。

**决策**:
- 新建 `apps/agent`:**纯 worker 常驻进程**(非第二个 API 服务,不用 NestJS HTTP 那套),MVP 起与 server 同机部署,独立容器可先行分开。
- **通信只走队列 + 共享库**:server 入队后秒回 assetId;agent 消费 → 生成适配器 → 存储适配器 → 更新 assets 表。**禁止两服务互调 REST**。
- MVP:pg-boss(Postgres 队列,不引 Redis)+ MinIO(dev 存储 prod 换 OSS/R2,接口隔离)+ Mock 生成适配器先跑通全链路;标准形态(多实例/BullMQ/死信/SSE 推送/成本熔断)按 `docs/agents.md` 触发条件逐项升级。
- 内部目录 `jobs/`(资产生成 worker)+ `skills/`(将来创作 agent 的 LLM 能力),命名不焊死 agent 唯一职责。
- 配套地基:`@actiwave/db` 增 assets 表(status pending/running/ready/failed + provenance,DSL `Provenance` 单源);`@actiwave/storage`(dev=MinIO/prod=OSS)、`@actiwave/generation`(LibTV 等,Mock 即契约)两个适配器包。

**备选与否决**:server 内嵌 worker module(同进程双跑,资源隔离落空,否决);NAS(资产要出公网给玩家,否决;仅留作个人冷备)。

**后果**:生成请求异步化,前端以轮询起步;两服务共享 `@actiwave/db` 迁移单源,agent 不得私建表;新 Docker 依赖 minio(MVP)。

**2026-09-07 落地记录**:MVP 全链路完成——`@actiwave/queue`(pg-boss 封装 + job 契约单源)、`apps/agent`(裸 ts worker,`tsx watch` dev / tsup 产物运行,SIGTERM 优雅退出)、server 资产生成从进程内 fire-and-forget 改入队。配套下沉:密钥加解密 `@actiwave/llm`(crypto)、drizzle client 工厂 `@actiwave/db/node` 子路径(仅 ESM,postgres 驱动不污染 api/web 主入口)。存储仍是 LocalDisk(dev=仓库根 var/storage,prod=两容器共享 volume),MinIO 推迟(接口已隔离)。pg-boss v10 的两个坑见 P-32(未声明队列 send 静默 null)/P-33(非本 ADR:tsup 增量漏产物)。

## ADR-020 · Skill 配置双层:代码 registry 为默认单源,admin 按字段覆盖 prompt/输出格式(2026-09-07)

**背景**:ADR-019 定过边界"admin 管资源与路由,不管 prompt"。落地后发现该边界偏硬:扩写简介这类文案,调一句话不值得发版;但 skill 的输入输出结构、模板能引用什么变量(name/typeLabel/profileHint…)又是代码逻辑,放页面改必坏。

**决策**:
- **双层结构**:代码 `skills.ts` 的 SkillDef 从「build() 自由组装」重构为**声明式默认配置**(vars/systemPrompt/userTemplate/format/参数 + `variables()` 变量计算);新表 `c_llm_skills` 存 admin 覆盖(systemPrompt/userTemplate/format,**字段级 NULL=用代码默认**)。执行时 `buildMessages()` 字段级 coalesce。
- **admin 可改**:三段文案 + 输出格式(text/json,json 时运行时追加「只输出合法 JSON」约束);不可改:skill 是否存在、变量列表、maxTokens/temperature(在路由层)。
- **写入归一化**:保存时值=代码默认的落 NULL——overridden 计数只数真实差异,「改来改去又改回去」后显示回「代码默认」。
- skill 清单对 admin 只读:新 skill 立项仍是代码活(进 git 走评审)。

**备选与否决**:prompt 全量搬 DB、代码只留执行器(内容模型自有原则要求默认值在 git,且模板与变量逻辑耦合,全搬出去等于把半个应用逻辑挪进数据库,否决);只加注释式 env 覆盖(运维性差,否决)。

**后果**:创作端体感 prompt 调优零发版;「上周谁改了 prompt」靠 c_llm_skills.updatedAt + 管理端操作可审计(暂不做版本历史,需要时再升级)。

## ADR-021 · 视觉槽位类型模板 + 采纳回填:开放槽位之上的推荐默认(2026-09-07)

**背景**:AI 立绘采纳后需要挂进实体卡。讨论中确认不同实体类型的图片需求不同(人物头像+全身、场景定场、物品单图),问题:槽位模型要不要按类型结构化。

**决策**:
- **DSL 不焊死**:`visual.slots` 维持开放数组(slot 名开放,snake_case 受控词表);多角度/表情/时段变体都是"加一个槽",不改 schema。不同游戏形态(galgame 差分流/影视运镜流)需要的槽位集不同。
- **类型模板层**(`@actiwave/dsl` VISUAL_SLOT_TEMPLATES,进 git):character=portrait(头像特写)+full_front(全身·正面);scene=establishing(全景定场);item/custom=main(本体图)。模板=生成入口的推荐默认+构图要点(compositionHint 拼进 prompt),非约束。人物"前后左右"降级为按需槽位——多角度一致性必须图生图(以正面照为参考),MVP 无此链路;场景俯视图同理推迟,时段/天气变体走 AssetRef.variant(已有语义)。
- **采纳回填**:生成请求带 entitySlug+slot(存 provenance,生成本身不消费);adopt 时 server 把 AssetRef 写进实体卡对应槽位,**同 slot 覆盖旧引用**(残稿靠 tmp 生命周期过期),坏 doc/实体已删静默跳过不阻塞采纳。
- **媒体视图**:CodexEntityInfo.media 加 slots[{slot,url}](codexList 一次 in 查询批量补 URL);实体卡展示主图按 MAIN_IMAGE_SLOT_ORDER 优先级(portrait>全身>定场>本体)。

**后果**:多图角色的一致性生成(图生图参考)成为 agent 将来的明确任务;旧样例数据的 slug 风格 assetId(ast_*)视为悬空引用(url=null,非 uuid 不进查询,P-34)。

## ADR-022 · 设定集图组三 skill 化:prompt 落库 seed + server 端渲染(2026-09-07)

**背景**:实体生图 prompt 原由前端拼(白底/无文字约束措辞两度翻车:纯色被画成彩色底、「设定图」引导出带标注卡片)。用户拍板:出三个类型化 imageset skill,prompt 直接 seed 进数据库,admin 可改;人物默认全家桶=头像特写+前后左右全身 5 张。

**决策**:
- **三个 imageset skill**(ADR-020 registry 内):`codex.entity.character.imageset.generate`(5 槽位)/`codex.entity.scene.imageset.generate`(定场 1 张)/`codex.entity.item.imageset.generate`(本体 1 张,item/custom 共用)。systemPrompt 留空(图片模型只收 prompt);vars=name/profile/visualPrompt/compositionHint——**同一模板渲染出 N 张图**,compositionHint 由 server 按槽位填。
- **启动 seed(LlmService.onModuleInit,幂等)**:①三个 skill 的 prompt 物化进 c_llm_skills(onConflictDoNothing,不动 admin 改过的值;「还原默认」设 NULL 后回落代码默认,ADR-020 语义不变);②复制 image.entity 的模型路由到三个新 skill ×3(agent 按精确 skill 匹配路由,缺路由=必失败)。配套:listSkills 的 overridden 标记改为「值≠代码默认」(seed 物化的行=默认,不算已自定义)。
- **prompt 渲染收敛到 server**:新端点 POST /api/creator/projects/{id}/assets/imageset(entitySlug+可选 slots 子集)→查实体卡→按类型选 skill→读配置(代码默认+admin 覆盖)→逐槽位渲染 prompt→建 pending 资产+入队。**复用单张生成全链路**(agent/状态机/任务队列/采纳回填零改动);单槽位入队失败标 failed 不拖垮整组。槽位尺寸按构图:full_*=1024×1536 竖图,establishing=1536×1024 横图,其余方形。
- **前端**:codex 面板单槽位生成改走 imageset(删前端 buildEntityImagePrompt);新增「生成全套设定图」按钮;任务队列页详情加「采纳并挂卡」(ready+有挂卡目标时),闭环不依赖 codex 页。

**后果**:人物四朝向从「按需槽位」升级为默认槽位(ADR-021 修订:full_back/full_left/full_right 进 character 模板,MAIN_IMAGE_SLOT_ORDER 同步);5 张图各自独立生成,跨图长相一致性仍是已知缺口(图生图参考,agent 后续);skill 措辞纪律沉淀在 skills.ts 注释(肯定式「纯白色背景」、禁「设定图/设定卡」、文字禁令句尾)。

**修订(同日晚)· 图组=一个 task**:用户反馈 5 张图实际是一套、不可分——改为**单行 c_assets + provenance.items[](每槽位 prompt/尺寸,agent 回写 ext)**:agent 循环生成、**整组 ready/failed**(任一槽位失败整任务失败,已生成 tmp 留待整组重生成覆盖),产物 key=`{projectId}/tmp/{assetId}/{slot}.{ext}`(storageKey=目录前缀),采纳=整组转正+一行资产挂 N 槽(AssetRef 同 assetId,槽位区分)。旧单张任务(顶层 prompt/slot/storageKey=完整文件 key)全链路兼容读取。侧/背构图提示词强化(严格正侧面 profile view 单眼单肩/完全背面不见面部)。

**修订(同日)· 连线路由分类器(edge-path.ts)**:选择线按「源×目标方位对」生成专用曲线——上上/下下=单段 U(弧带在卡外空带);左左/右右=竖直投影不相交才单段 U,否则两段绕环;左出右进对峙=两段绕环(G1 连续,入段上升点强制在源锚外侧,避免近距自交叉);正向对进/垂直混搭=标准贝塞尔。**自动选边:回跳场景优先同侧 U**(上拱/下拱按走廊远近),侧出侧进仅手动拖锚出现。判定线交互与路径保持原样。绕环两段的走廊取两卡上/下缘外更近侧,控制点延伸随落差缩放。web 引入 vitest,8 条单测钉形态。

## ADR-023 · 交互选择卡:beat 级弹出 + 选项效果/跳转 + 选择线派生(2026-09-07)

**背景**:互动影游需要玩家选择。用户拍板的形态:选择卡挂 Beats 表左侧、连到锚定 beat 行(该拍播完弹出);卡=一行叙述+选项×N;每个选项可 @ 项目变量做属性变化;关联变量卡在自动布局时出现并连到选项卡。评审补全:选项可带 goto(属性+可选跳转双语义)、选项显示条件 schema 预留、删除保护、运行时多平台语义。

**决策**:
- **数据模型**:`Shot.choices: ChoiceCard[]`(锚本镜拍);ChoiceCard={id, anchorBeat(beat.id), narration, options[2..4]};ChoiceOption={id, label(游戏内按钮文案), effects: VarEffect[](复用), goto?(目标 **shotId**,故事层目标而非图节点 id——选择卡存分镜文档,引用故事内容), condition?(预留,MVP 运行时不求值/UI 不开放)}。**Beat 加 optional id**(旧数据 server/编辑器保存时归一化补齐)——锚定不靠数组下标,重排不破坏。
- **选择线=派生视图,不落 Graph.edges**:getGraph 服务端从 choices 展开 choiceLines{fromShot,toShot,label},分支图画布渲染琥珀色虚线(⇄ 前缀),与判定线(guard 边,灰/靛)视觉区分;不进布局算法、不可拖拽编辑(编辑入口在分镜画布选择卡)。同理**变量卡=派生视图**:从 effects 扫描生成节点+连线,不落库——单一数据源零漂移,变量删除卡自动消失。
- **校验分层**:硬错误(server 拦保存,dsl/validate.ts validateShotChoices):锚点拍不存在(=删拍保护:拍被删而卡还在)/一拍多卡/goto 分镜不存在/effects 变量未声明或类型不匹配;软警告(画布黄色,dsl choiceWarnings):同卡选项 goto 重复/goto 自环。UI 侧:锚定行的 ✕/⇄ 直接禁用; effects 编辑=变量下拉(@key+类型)+op(set/add)+值(按声明类型),非自由文本——可校验、运行时零解析。
- **执行语义(runtime 消费契约)**:拍播完→有锚定选择卡则暂停弹出(叙述+当前满足 condition 的选项)→玩家点选→**按序执行该选项 effects**→有 goto 跳目标分镜(同镜后续拍在本路径跳过),无 goto 顺序继续(镜内无下一拍则走分支图判定线:同源多边按序求守卫首个满足者)→玩家所选必须可记录进存档(读档恢复变量与进度一致)。
- **runtime-core 多平台约束(用户点名)**:核心包保持纯 TS 零依赖——不碰 DOM/window/localStorage,只用纯数据进出;平台差异收进壳(port 接口):渲染(帧/拍/选项 UI)、音频、**存档存储**(web=localStorage/IndexedDB、macOS·win=文件+Steam Cloud、iOS/Android=沙盒文件+云存档)、输入(触屏/键鼠/手柄)。状态机=(state,event)→(state,commands) 纯函数,确定性回放;导出包=runtime-core+平台壳。M0 状态机落地时按此实现。

**后果**:Beat.id 为新增可选字段,旧 shot 文档 parse 通过(可选),保存时归一化;选择卡文案 MVP 纯文本(不支持 @ 实体,叙述场景多为氛围句,后续按需);goto 以 shotId 表达,若一 shot 被多图节点引用,选择线画到首个节点(罕见,运行时取同 shot 不受影响);condition 求值与 UI 编辑留待后续迭代。

## ADR-024 · 资产生成超时 + 图组按槽位失败标注 + 任务重试(2026-09-08)

**背景**:生产实测图组任务挂死在 generating——第 5 张的 MiniMax 生成请求无限 pending(fetch 无超时),worker 走不到状态回写;后虽自然完成(5 张共 6 分钟,单张 1~2.5 分钟),但慢/挂死请求无限占用任务的问题必须治。用户拍板:单请求加超时;任务可重试;失败按单个请求(槽位)标注,重试只补失败的。

**决策**:
- **超时**:MiniMaxImageGenerator 单次生成默认 300s(可配 timeoutMs,按实测单张 1~2.5min 留余量);MiniMaxProvider chat/stream 总超时 300s(stream 的 signal 同时管握手与 body 读取);agent 产物下载 fetch 120s。AbortSignal.timeout(+any 组合调用方 signal),DOMException 转可读中文错误。
- **图组按槽位失败(修订 ADR-022「整组 ready/failed」)**:items[].error 记失败原因、成功槽位保留 ext;**每槽位落一次库**(进程被杀/超时后重试只补缺 ext 槽位,已生成产物不重生成);有失败→整任务 failed,meta.error 汇总「N/M 槽位失败: slot(原因)」。成功 ready 时清 meta。
- **重试端点**:POST /api/creator/projects/{id}/assets/{assetId}/retry——仅 failed 可重试,置回 pending + 清 meta + 重新入队(入队失败回滚 failed);复用 worker 幂等门(status!=="pending" 跳过),双击安全。任务详情页失败态:重试按钮(图组显示「只补失败的 N 张」)+ 分槽位错误列表;listTasks/get 的 items 透出 per-slot error(部分失败时已成功槽位仍可预览)。
- **单张任务**:重试=整体重生成(无槽位语义);chat 流式(codex.profile.expand)超时由前端 SSE 断连提示,不自动重试。

**后果**:pg-boss 侧仍无自动重试(ADR-019 MVP 约定不变),重试是用户手动触发;挂死任务现在最坏 5 分钟超时转 failed,可从任务页一键重试。

## ADR-025 · 资产库:目录树 + 上传工作流抽象 + AI 子树只读 + 槽位换图 variant(2026-09-08)

**背景**:资产此前只能 AI 生成(采纳后平铺),创作者无法上传素材、无法在实体卡上手动换图。用户拍板的形态:资产库按项目组织(项目=根目录,不可操作),项目内自由建目录+上传(MVP 仅图片);AI 生成图自动归类到 `AI/{实体名}` 且只读;实体卡展示全部槽位,SideSheet 内点槽位→浮层选图→确认框切换;上传抽象出「标准工作流+多实现」以备多云。

**决策**:
- **数据模型**:新表 `c_asset_folders`(projectId/parentId 自引用/kind=`user|system`/entitySlug;兄弟唯一 = `(project_id, coalesce(parent_id,'∅'), name)` 表达式唯一索引);`c_assets` 加列 folderId(FK set null)/displayName/size/mime/**source**(`ai|upload`,存量回填 ai;默认 ai——漏写的行获得只读保护,安全侧倾斜)/backend(默认 'local',多云 locator 预留)。目录深度 ≤5,顶层保留名 `AI`。
- **AI 子树物化而非虚拟派生**:adopt() 时幂等 ensure `AI → {entitySlug}` 系统目录链并挂 folderId(displayName=实体当前名);存量行 server onModuleInit 幂等回填。系统目录 name 存 entitySlug(稳定键),显示名读时 join 实体表解析(实体改名跟随、删除回落 slug)。库内可见条件:ready 且 storageKey 不含 `/tmp/`(未采纳残稿只活在任务队列页)。
- **上传标准工作流(server AssetsService.upload,与后端解耦)**:白名单 png/jpg/webp/gif ≤10M(单源 UPLOAD_RULES,扩展音视频只改此表)→ 建 pending 行 → `storage.put({projectId}/assets/{assetId}.{ext})`(物理 key 只含 id,不含用户输入)→ ready;put 失败删行。multipart 在 controller 手动 `req.files()`(truncated → 413),校验/入库全在 service。**多实现**:StorageAdapter 补 `delete()` + `createStorage(env)` 工厂(STORAGE_BACKEND,server/agent 同配);FakeStorage 内存第二实现跑同一套语义测试钉住抽象;S3 系只留 case 位不写死代码。
- **槽位换图与 variant 语义**:`PUT /codex/{slug}/slots {slot, assetId|null, variant?}` 立即落库(实体卡本就是逐行 CRUD 无草稿)。**图组资产引用显式写 `AssetRef.variant`=来源文件槽位**(DSL 已预留,跨实体/跨槽位挂图解析不悬空);URL 解析统一 `variant ?? 槽位名 → 单张 null 键` 兜底。assetId=null 清空槽位(引用移除,文件保留)。清空/切换确认走应用内 Modal。
- **删除保护**:source=ai 一律 403;上传资产被实体卡槽位或 cover/styleRef 引用 → 409(message 带引用清单「实体「X」的槽位「Y」」);删行前连带 storage.delete(幂等),文件清理失败不阻塞行删除。目录仅空且 user 可删。归属校验:全部新端点 ownerId join,顺手补齐旧 generate/get/adopt 的归属缺口。
- **前端**:SideSheet 支持 width 覆盖(CSS `--side-sheet-w`,默认 300;codex 编辑面板 480);新通用 Modal 组件(内嵌 webview 无原生 prompt/confirm,确认文案要带预览);画布实体卡槽位条 = 类型模板槽 ∪ 卡上已有槽,有图缩略/无图虚线+,点击直达面板对应槽;选图浮层 = 全项目扁平文件卡(4 列,带库内路径与 AI 徽标)。

**后果**:移动/重命名、音视频上传、缩略图压缩、库分页、浏览器直传(presign)、封面选择后置(WP-A 收尾项顺延);casbin 顺带修了 creator 只有 `/create` 精确规则导致纯 creator 进不了任何 `/create/*` 深页面的存量缺口(迁移 0011 补 `('creator','/create/*','GET')`,此前只有 admin 账号在用未暴露);adopt/retry 补 @HttpCode(200) 对齐契约 successStatus。

## ADR-026 · 拍级视频 Prompt 聚合:落库快照 + 双提示词对齐 LibTV 契约(2026-09-08)

**背景**:三层剧本到视频生成之间缺「beat → 视频 prompt」的桥接。用户提供 LibTV 两段产物样例反推出契约:①双提示词(分镜提示词=画面定格 / 视频运动提示词=运动时间轴文档,自动拼接模式两者同文);②分段词表(镜头规格/画面内容/光影氛围/运镜/声音/视觉风格)与 Beat 8 列几乎一一对应;③参考图使用规则块(角色多视图不重复/场景只取结构/道具正反面)正好对应我们的槽位多视图资产;④AI 版带「前一拍」跨拍连续性;⑤禁止/约束/分段秒表是 AI 的创作性增值。用户拍板:**落库为快照**(LibTV 同款哲学,源改不追踪),允许手改,origin+edited 状态前端判断。

**决策**:
- **数据模型**:`Beat.videoprompt?: {shotPrompt, motionPrompt, origin: template|ai, edited}`(可选字段,旧 doc 零迁移,P-28 strict 兼容)。生成置 edited=false;用户一改任一文本即 true(前端写草稿时置位)。beats 行徽标「模/AI ·改」。
- **聚合两层**:①确定性模板 `assembleBeatVideoPrompt`(server 纯函数):分段命名对齐 LibTV,cameraMove 枚举→导演短语映射表(9 条代码单源),@名→「实体名(视觉摘要=profile 截150+visual.prompt 截200)」,悬空 @/时长>15s 进 warnings,空段省略;模板模式双提示词同文(快照自包含)。②AI 润色 skill `shot.beat.videoprompt`(ADR-020 registry,format=json 输出 {shotPrompt,motionPrompt}):system 内嵌参考图规则固定样板+产物结构指引(出场角色/背景场景/参考图规则/前一拍/分段描述含禁止约束站位/输出约束)+措辞纪律(肯定式/不添新事实/对白原样);vars 含 entities roster(@ 命中实体摘要)与 prevBeat(同镜上一拍;首拍兜底文案)。maxTokens 12000(M3 推理段+双长文档)。
- **生成无副作用**:`POST …/shots/{slug}/beats/{beatId}/videoprompt/generate?beatIndex=` 返回结果不落库——前端写进画布草稿(beatIndex 兜底旧数据未保存拍 id 的场景),随顶栏「保存」走既有 PUT shot+乐观锁。**原因:画布是草稿模式,服务端直写会被未保存草稿覆盖(丢更新)**,也符合「AI 产先进草稿可改再存」家法。
- **执行链**:LlmService 补 `runSkillOnce`(非流式 resolve→chat(已滤 think)→可选 zod schema 校验,text 路径记 usage);路由 onModuleInit 自动复制 codex.profile.expand 的路由给新 skill(§8 已拍板的自动 seed 模式)。
- **前端**:分镜画布 beats 行「🎬」+徽标 → Modal(680):状态行/双 textarea(编辑即草稿+edited)/参考图缩略行(ShotDetail entities 现算,character 取 MAIN_IMAGE_SLOT_ORDER 首个命中)/warnings/复制×2/自动拼接/AI 生成(loading+30~90s 提示)。

**后果与顺手修复**:getShot 的实体轻表此前不解析槽位 URL(toCodexInfo 无 urlOf)——抽 `buildUrlOf` 共享助手(codexList/getShot 两用,顺手加 projectId 过滤),分镜画布资产卡与参考图从此有真图;转录时引入过 UUID 正则多一段的笔误(6 段 vs 正确 5 段,assetIds 恒空),靠最小复现 e2e 定位修复——**长正则转录必须对照原文**。sfx 不进模板文本段(视频模型不吃音频,保留在 segments 供适配器);跨「镜」的 prevBeat(上一镜末拍)未做(需图遍历,首版同镜内连续性);后续接 LibTV/可灵时适配器消费 {shotPrompt, motionPrompt, refs, durationMs} 同构中间表示。

## ADR-027 · 视频生成接入 P0:MiniMax 海螺首发 + 首帧先行 + 两段任务状态机(2026-09-08)

**背景**:三层剧本与拍级双提示词(ADR-026)就绪后,缺最后的视频生产通道。渠道调研矩阵:MiniMax 海螺(I2V 首帧成熟、REST 任务式、零新增供应商关系)/ 可灵(首尾帧双参,需新开户)/ Seedance(方舟全系 I2V)/ Vidu(参考生视频);LibTV 结论是**会话/IM 式 API**(POST /openapi/session + 自然语言指令 + 轮询消息解析产物),非确定性编排不适合直连后端,记观察项。计费边界已核实:**MiniMax 积分不覆盖视频**(Token Plan 原文 H3 在「暂不支持」列表,套餐额度只有文本/图像/语音),视频一律按量扣现金——Hailuo-2.3 768P 6s ¥2.00/条(Fast 1.35),H3 0.50 元/秒;首帧生图 ~0.2~0.5 元,每拍约 1.6~2.5 元。用户拍板:**首发渠道 MiniMax 海螺;路径首帧先行(shotPrompt→首帧图→首帧+motionPrompt 走 I2V);MVP 范围弹层单拍试产**。密钥用视频专用 key,新建独立 provider 行(type="minimax",与 LLM/图片 key 分离),AES-256-GCM 加密落库只写不读。

**决策**:
- **渠道无关两段接口**(packages/generation):`VideoGenerator { submit(req)→{taskId}; query(taskId)→{status: processing|succeeded|failed, videoUrl?, error?} }`;请求字段 `{prompt, firstFrameDataUrl?, lastFrameDataUrl?(预留), refDataUrls?[](预留), durationSec?, signal?}`——首帧即通即预留,可灵首尾帧/H3 参考图二路径(P1)不改接口。MiniMaxVideoGenerator 三步:POST /v1/video_generation → GET query/video_generation(file_id) → GET files/retrieve 换下载 URL(**9 小时过期,成功即转存**,下载 120s 超时);base_resp.status_code≠0 是业务错误(1008 余额不足/1026/1027 敏感内容),原样透出。MockVideoGenerator 无路由降级+测试。
- **任务模型:一资产行=一任务,provenance DB 单源**。pg-boss job 只带 assetId;`queue.send` 加 `{delaySec}`(pg-boss startAfter 秒)供轮询自调度。状态机(apps/agent asset-video.ts):pending→submit(读首帧 storage→base64 dataURL→提交→vendorTaskId+submittedAt 落库)→generating→`send(delaySec:10)` 自调度轮询→succeeded 下载转存 tmp/ready,failed 落 meta.error;**15 分钟总超时**(submit 起算)转 failed。
- **重试语义(防重复扣费)**:generating+有 vendorTaskId 的 retry 只续轮询不重新 submit(渠道侧已计费);failed+有 vendorTaskId 同;failed 无 vendorTaskId(提交即败)回 pending 完整重提交。幂等门 status!=="pending" 跳过不变。
- **server**:`POST /api/creator/projects/{id}/assets/video` {shotId?, beatId?, skill 默认 video.beat, prompt ≤2000(MiniMax 上限), firstFrameAssetId, durationSec 6|10}:归属 join 校验 + 首帧校验(ready 单图且有 storageKey,采纳过/上传/tmp 生成均可,否则 400「首帧资产不可用」)→ 建行入队。generate() 图片路径顺带透传 shotId/beatId/durationSec 溯源(首帧任务同拍标记)。adopt() 视频分支:tmp→assets、落 AI 根目录、displayName `视频·{shotId} 拍{beatId}`。
- **前端**:videoprompt 弹层底部「视频试产」区块——① 首帧(生成中/失败可重试/缩略+重生成,复用图片任务轮询)→ ② 视频(首帧 ready 且 motionPrompt ≤2000 字可点,渠道费用提示;成功弹层内 `<video>` 播放 + 到资产库链接)。`useCreatorAssetWatch`(3s 轮询直到 ready/failed)与 `useCreatorAssetVideo` 入 api 包。任务详情修复两个存量缺口:ready 产物按 kind 分渲(视频 `<video controls>`,此前一律 `<img>` 对 mp4 破图);**采纳按钮不再要求 entityName**(视频/自由生成无实体挂点也可采纳进 AI 根目录——tmp 产物有生命周期过期,不采纳即丢)。
- **admin 配置(手动)**:provider(视频专用 key)→ 模型行 {MiniMax-Hailuo-2.3, modality:video} → route skill=video.beat;首帧路由 shot.beat.frame→image-01。无路由优雅降级 Mock。

**后果与实测**:casbin 存量缺口:keyMatch2 下 `/api/creator/projects/*` 不匹配兄弟路径 `/api/creator/tasks`——该规则从未存在,此前被 admin 伞规则掩盖,迁移 0012 补 `('creator','/api/creator/tasks','GET')`。真实渠道全链路实测通过(本地 dev,同视频 key):弹层生首帧(image-01 真图 481KB)→ 生成视频(Hailuo-2.3,提交→ready 约 85s,862KB MP4,时长 5.875s,首帧构图保持)→ 弹层内播放 → 任务队列采纳 → 资产库 AI 目录视频卡播放。余额边界实测:余额为 0 时 submit 即 1008「insufficient balance」,状态机正确落 failed+meta.error,重试续成语义验证通过(用户充值后同链路成功)。已知待打磨:displayName 拍号是 beat 内部 id 而非拍序号(需 join 图数据,P1);跨拍首尾帧/subject_reference 注入立绘/H3 直出第二路径/整镜批量/音频轨均留 P1。

### ADR-027 后记 · 视频渠道密钥统一到积分账号(2026-09-08 晚)

**计费口径核实**(官方 Token Plan FAQ/视频定价页/迁移公告三处交叉):「已购积分」(1,000 积分=¥7,与按量刊例价 1:1 折算)覆盖文本/图像/语音/**视频部分档位**,排除项仅点名 MiniMax H3——即 Hailuo-2.3 / -Fast / 02 均可积分抵扣,按刊例价 Hailuo-2.3 768P 6s(¥2.00)≈286 积分/条、Fast(¥1.35)≈193 积分/条;此前「积分不覆盖视频」的结论只对 H3 成立,对 Hailuo 系是误读。套餐另含每日/一次性免费视频额度(用户账号送 3 次)。

**决策**:视频生成与 LLM/生图**统一用同一账号(MM3/国内站)的 key**,废弃独立视频专用 provider——两账号并行时按量扣的是无积分账号的现金,统一后视频消费走积分池。`api.minimax.chat/v1` 同域即可调视频接口,无需独立域名。生产 `video.beat` 路由改指 MM3,minimax-video provider 停用留档;切换后生产真任务验证 ready。

**运维坑两条**:①provider/model 表 id 无 DB 默认值,SQL 直插必须显式 `gen_random_uuid()`;②同一逻辑渠道在 dev 叫「MiniMax 国内站」、生产叫「MM3」——按名字操作 provider 的脚本必须先查名再执行,不能跨环境复制。

## ADR-028 · 消费端试玩与发布:多剧情流/选角卡/实体变量 + runtime-core 状态机 + works 公开域(2026-09-08)

**背景**:MVP 收尾计划 WP-R(运行时试玩)+ WP-P(发布消费端)落地。用户五条需求:创作端发布、消费端首页卡片、点击试玩(localStorage 存档)、开局标题画面+选角、运行时核心多端复用。

**多视角内容模型(四轮迭代定稿,核心争论点全记录)**:
- **选角卡 `Project.selection`**:candidates 行内绑 character↔storyline(2~6 行,人物实体+简介覆盖+绑定的线)。绑定关系长在选角卡上而非 storyline 上——剧情流保持 POV 中性(「讲什么」归线,「以谁身份进」归卡);卡同时是选角画面配置的归宿(引导语/行序/简介)。
- **剧情流 `Project.storylines[]`**:一视角一张 Graph;`shots` 保持 project 级平铺。**镜象卡=同 shot slug 被多线引用**(数据上就是 node{shot} 出现两次,编辑器派生徽标,不发明引用类型)——单一事实源,同 shot=同拍同资产同视频,跨视角复用不重复生成。**镜象语义收窄**:只共享完全 POV 无无关的镜(开场旁白/公共结局;软校验:共享镜含 choices/effects 提醒)。**视角分歧(POV 视频/选项/对白不同)=兄弟镜**(每线一份,videoprompt 各含视角描述,生成管线零改动)。「幕(act)」层级否决:纯标注复杂度高收益低;图内 select_character 节点方案否决:选角卡+storylines 结构化后节点类型冗余。
- **实体变量**:VariableDecl/VarEffect/Condition 叶加可选 `entity`(复合键 `$(entity??全局).key` 联合唯一,存量零迁移)——顾晚秋.好感度 类状态。**不做「主角.X」间接引用**:多线结构下 playerCharacter 线内恒定,直接写死实体名;存档/确定性回放因此更干净。运行时不感知 POV 上下文。
- 兄弟镜参照生成(以另一视角对应镜为参照克隆)、结构化镜位字段、admin /admin/works 运营页后置。

**runtime-core(纯 TS 零依赖,多端复用红线)**:`newGame/transition` 纯函数状态机 (state,event,bundle)→(state',commands),确定性回放;指令流 SELECT_STORYLINE/RENDER_BEAT/SHOW_CHOICES/END;执行语义照 ADR-023(进镜 effects→拍推进→锚定选择卡暂停→选项按序 effects→goto/顺序→边路由数组序求守卫兜边殿后→ending 播完 END)。呈现推导在核心内:拍文本 @mention→场景实体主图为背景(沿用制)/人物实体 full_front 为立绘——导出包无服务端也能跑。存档 serialize/deserialize(版本不符或内容漂移 null 拒读,读档重放等待位指令)。grep 断言源码无 DOM/window/localStorage 进测试。

**发布链路**:状态机三态 draft→published→offline(枚举 append-only,迁移 0013);`POST :id/publish`{changelog?}(全量校验 400 带 issues→不可达线阻断→c_project_versions 快照 version=max+1 append-only→status=published;重复发布出新版);`POST :id/offline` 版本保留。消费语义:offline 一律 404、unlisted 直链可玩不进列表、private 一律 404。**works bundle 信封 {version,bundle}**:玩家存档 key `actiwave.save.{projectId}.v{version}` 按版本隔离,发布新版=开新档;草稿试玩 tag=draft 独立。admin 运营后置(作者侧 offline+visibility 闭环)。

**存储(关系分表,非单 doc)**:c_storyboard_maps 复合主键 (project_id,storyline_slug) 一线一行(存量迁移归 'main');图历史按线;selection 落 c_projects.selection jsonb;casbin 补 creator 对 /api/creator/projects/* 的 POST(0006 只有 GET/PATCH/DELETE)。**旧 doc 归一化**:dsl Project 转 strict——顶层 graph 是未知键 parse 直接拒,逼调用方先走 normalizeProjectDoc(包成单条默认线;ADR-023 beat.id 同款「读时归一化」哲学)。

**PlayBundle 组装(草稿试玩与发布快照共用)**:doc(归一化后)+变量+codex(槽位 URL 解析,ast_* 占位跳过)+storylines+shots+selection(候选立绘/简介全解析)+meta(封面优先级 coverAssetId→首个场景 establishing)。core 呈现推导消费解析后的 codex——播放器零二次解析。发布逻辑收在 ProjectsService(避免 ProjectsModule↔PublishingModule 循环依赖);publishing 模块只留 works 匿名查询(@Public)。

**前端**:首页 SSR(API_INTERNAL_URL 内部直连,失败降级空态),卡片直达 /works/[id]/play(标题画面即详情面,独立详情页后置);ActiwavePlayer(runtime-react,全内联样式):标题画面(封面降级渐变+菜单 开始/加载存档(有档才显)/结束游戏→onExit)/选角画面(候选大卡)/AVG 画面(背景/立绘/文本框/点击推进/选择卡浮层/BGM)/结束画面;SaveStorage port+localStorage 默认实现。创作端:graph 页剧情流 tab(切换/新建/双击改名/删除,dirty 拦截;布局/历史/乐观锁随线);项目画布「选角卡」entry 卡+SideSheet(人物↔线绑定+简介,即时落库);发布弹窗(可见性/封面资产网格/changelog/下线);变量编辑实体选择器(复合锚 `${entity}.${key}`);作品列表 ▶ 试玩。

**实测与坑**:demo《雾都疑云》重构为双线全特性验收件(选角卡双候选/镜象共享 s0+end_lost/兄弟镜对峙与结局/双实体变量 gu.trust+shen.trust)。浏览器全流程通过:首页卡片→标题画面→选角→镜象序章两线一致→选择卡(实体变量效果)→守卫双线各自好结局→存档刷新加载恢复到拍→退出。**两个实测抓出的真 bug**:①画布变量子卡边 key 用裸变量名——实体变量同 key 时 React key 冲突崩溃(layout/edges 三处全部复合锚);②query 未就绪时 `lines ?? []` 每渲染新引用——下游 setNodes effect 无限循环(lines 必须 useMemo)。turbo dev 并发需 ≥ 任务数(--concurrency=16)。测试:server 99(新增 works-publish e11)/api 21/core 17/dsl 35。

## ADR-029 · 跨分镜一致性:定妆照/定场图成为生成锚点(subject_reference + S2V-01)(2026-09-09)

**背景**:文生图/文生视频逐拍独立生成 → 同一角色跨分镜人脸漂移、场地构图漂移。关键洞察:「跨镜视频一致性」收敛为「各拍首帧图之间的一致性」——I2V 那一跳是无损的,锚住首帧就锚住视频。

**决策**:
- **人物**:MiniMax image-01 `subject_reference`(同 `/v1/image_generation` 端点,零新渠道)——首帧生成带定妆照参考;视频侧 S2V-01 `subject_reference`。坑:两个接口字段名不同——图片是 `image_file`,视频是 `image` 数组,适配器两处映射分开。
- **场地**:不加新渠道。场景拍复用定场图当首帧(零生成消耗);人物+场景同框以人脸锁定为主、场景靠 prompt 文字锚定。多图参考(豆包 Seedream 4.0/即梦,人物+场景同锚)与 MiniMax H3 全能参考评估后置(`VideoSubmitRequest.refDataUrls` 预留字段即为此)。
- **数据流**:契约 `referenceAssetId`/`subjectRefAssetId`(uuid)→ server 校验(复用「可用图」三类规则:ready 单图/已采纳图组/上传图)→ provenance 落库(DB 单源)→ agent worker 读字节转 dataURL 透传适配器(共享 `jobs/asset-ref.ts`)。`CodexEntityInfo.slots` 增 `assetId` 字段,前端从设定集直接拿到定妆照资产 id。
- **UI(拍级视频试产弹层)**:①首帧加「人物参考」选择器(默认自动取本拍 @ 到的第一个人物的定妆照,可切无参考/其他人物)+「用场景定场图当首帧」快捷;②视频加生成方式二选一(首帧 I2V 构图准 / 主体参考 S2V-01 锁人脸,两者至少其一,server 校验)。
- **守卫**:S2V 模式路由模型名不含 "s2v"(不区分大小写)时 fail-fast,文案指向 admin /admin/llm 配 S2V-01 路由——不给渠道 400 猜谜。

**实测(本地真实渠道)**:萧彻定妆照(image-01)→ 走廊夜话首帧带参考生成,人脸特征(五官/额饰/发际)跨图保持;S2V 守卫按预期拦截非 S2V 路由(任务 fail 且文案指明配法)。S2V-01 正向链路待生产配路由后验证。

## ADR-030 · 视频生成标准化接口:能力声明 + 模型能力降级引擎(2026-09-09)

**背景**:视频 worker 对渠道差异的处理散落各处——S2V 守卫是 `/s2v/i` 模型名正则硬编码,provider→适配器映射是每个 worker 内联三元(未知 type 静默当 Mock),时长/提示词上限等差异无统一适配。需求:按业界主流模型能力设计标准化接口,调用时按模型降级。

**业界能力矩阵(2026-09 调研;能力单源是代码内适配器声明,矩阵仅选型参考,以各官方文档为准)**:

| 模型 | 首帧 | 尾帧 | 主体参考 | 时长 | 分辨率 | 原生音频 |
|---|---|---|---|---|---|---|
| MiniMax Hailuo 2.3 | ✅ | ❌ | ❌ | 6/10(10s 仅 768p) | 768p/1080p | ❌ |
| MiniMax Hailuo 02 | ✅ | ✅ | ❌ | 6/10 | 768p/1080p | ❌ |
| MiniMax S2V-01 | ❌ | ❌ | ✅ 单主体单图 | 仅 6 | 720p | ❌ |
| MiniMax H3(V2 content API) | ✅ | ✅ | ✅ ≤9 图(**与首尾帧互斥**) | 4-15 | 多档 | ✅ |
| 可灵 Kling 3.0 | ✅ | ✅ | ✅(Omni,参考+元素 ≤7) | 3-15 整数 | 720p/1080p/4k | ✅ |
| 即梦 Seedance 2.0 | ✅ | ✅ | ✅ ≤9 图+参考视频/音频(**与首尾帧互斥**) | 4-15 整数 | 480p/720p/1080p | ✅ 默认开 |
| Vidu Q3 | ✅ | — | ✅ 多主体 | 5/8 | 540p/720p/1080p | ✅ |
| Sora 2 | ✅ | ❌ | ❌ | ≤25s | 1080p | ✅ |

**决策**:
- **能力声明 `VideoCapabilities`**(八轴:firstFrame/lastFrame/subjectRefs 上限/refsExcludeFrames 互斥/durations 离散档或 durationRange 区间/resolutions/audio/maxPromptChars)。`VideoGenerator` 接口加 `capabilities()`,**同一适配器按模型名细分**——MiniMax 三张表:S2V-01(仅参考,仅 6s/720p)/Hailuo-02(首尾帧)/默认含 Hailuo-2.3 与未知模型名(仅首帧;未知按最保守表,不虚报能力)。Mock 全开(降级引擎对它零触发)。
- **降级引擎 `degradeVideoRequest(req, caps)` 纯函数**,策略(用户拍板):**参数级自动降级+记录**(超额参考截断/不支持的首尾帧丢弃/时长就近档或 clamp/提示词截断/不支持的分辨率音频丢弃),**语义级 fatal**(模型不收主体参考、参考与首尾帧互斥)——人脸一致性是产品核心卖点,静默丢参考=烧钱产废片,宁可失败得明明白白。时长离散档平手取小(省钱)。
- **工厂 `createVideoGenerator(providerType, cfg)`**:minimax/mock 显式映射,**未知 type 抛错**(原行为是静默 Mock,真实渠道配错会拿 mock 产物账单对不上)。
- **worker 改造**:submit 前过降级引擎,fatal 直接 fail(文案带模型名+admin 指引,替代 `/s2v/i` 正则);`degradations` 记入 provenance(任务详情可见实际适配)。请求模型增 `resolution`/`generateAudio` 字段(`lastFrameDataUrl`/`refDataUrls` 原本预留,今起有消费)。
- **包拆分**:generation 单文件拆为 `video.ts`(标准层)/`image.ts`/`mock.ts`/`minimax.ts`/`http.ts`(内部工具)/`index.ts`(再导出+工厂);tsup entry 不变。
- **新渠道接入指南**:实现 `VideoGenerator`(含能力表)+ 工厂加 case + admin provider type 下拉加选项;契约 durationSec 仍 6|10(接区间模型时再扩,引擎已支持任意值)。

**明确不做**:图片 worker 工厂对称化(后续);豆包/可灵/Vidu 真实适配器(等有账号;能力轴已为它们预留:多参考上限/互斥/区间时长);server/api 契约不动。

**实测**:generation 19 测(原 10 全保+新增:三张能力表/降级规则全覆盖/工厂映射与未知抛错);server 99 全绿(asset-video e2e 走 mock 路由全链路 submit→poll→ready);agent+server typecheck 通过(顺手修掉 ADR-029 遗留的两处 `string|null` TS 错,坑见 P-45)。本地真实渠道冒烟:S2V 模式路由 Hailuo-2.3 → fail-fast 新文案「模型 MiniMax-Hailuo-2.3 不支持人物主体参考(需 S2V 类模型;admin /admin/llm 调整路由或改用首帧模式)」,零渠道费用;Hailuo I2V 6s 正常路径回归 ready。**坑**:dev 常驻 `tsup --watch` 会在 git stash 窗口用旧 src 覆盖 dist(P-44),stash 验证基线后必须强制重建涉改库包。

## ADR-031 · 能力声明+降级推广:图片生成器与 chat 生成器(2026-09-09,ADR-030 续)

**背景**:ADR-030 在视频侧建立「适配器能力声明 → 纯函数降级引擎 → 工厂」三层后,图片与 chat 两条链路仍各留旧形态:图片 worker 内联三元(未知 provider type 静默当 Mock,视频侧已修的同款毛病)、路由配置的模型名根本没传给图片生成器(永远用适配器默认 image-01);chat 侧 switch 私有在 server `LlmService.instantiate`,参数(maxTokens/temperature)无任何按模型能力的适配。

**决策**:
- **图片侧(与视频完全同构)**:`ImageCapabilities{subjectRefs, maxPromptChars}` + `degradeImageRequest`(语义级 fatal:模型不收人物参考图——静默丢定妆照=烧钱产废片;参数级:prompt 截断)+ `createImageGenerator` 工厂。**尺寸/宽高比轴明确后置**:image-01 的尺寸边界没有可信官方数据,不发明数字(宁可少降级不虚报)。agent `resolveImageGenerator` 改工厂并 **model 透传**(修正:路由配的模型名此前没进适配器,能力表按模型名细分也无从谈起)。
- **chat 侧(轻轴但真实)**:`LlmCapabilities{temperature, streaming, maxOutputTokens?}`(可选=不限,同样不发明数字);`degradeChatRequest` 两轴皆可安全降级故 **无 fatal**——temperature 模型不收→丢弃, maxTokens 超上限→clamp;**降级仅 console.warn 留痕**:chat 是同步请求/响应,没有任务资产 provenance 可挂。`streamOrChat` 能力感知流式入口(不支持流式的模型自动降级为 chat 单 delta 流,SSE 消费方无感);`createChatProvider` 工厂下沉 @actiwave/llm,server `instantiate` 委托之(未知类型维持 400 语义)。消费点:controller.run(SSE)与 runSkillOnce(非流式/JSON)统一走 `LlmService.fitRequest`。
- **共享形状**:generation 包提取 `Degradation{field,from,to}`(视频/图片同源);llm 包独立定义同形 `LlmDegradation`(两包互不依赖的既有边界不动)。

**明确不做**:audio 模态(消费为零);chat 的 context window 轴(prompt 无法可信截断,不做假降级);DB 侧能力覆盖列(代码声明为单源)。

**实测**:generation 23 测(19→23)、llm 18 测(14→18,含 streamOrChat 降级包装)、server 99 全绿、agent/server typecheck、P-43 干净构建。真实渠道冒烟:SSE skill 执行(codex.profile.expand,M3 真渠道)经 fitRequest+streamOrChat 增量流正常;带定妆照参考的图片生成 ready、`provenance.model=image-01`(model 透传生效)、零降级记录。运维注:重启 agent 前留意在途任务——图片 worker 是单发 handler,进程被杀任务卡 generating,需手工置 failed 再 /retry(视频侧有 vendorTaskId 续传,图片侧无)。

## ADR-032 · chat 生成器:非流式语义、流式传输(2026-09-09)

**背景**:`MiniMaxProvider.chat()` 此前用非流式请求等完整响应。长生成(beat-videoprompt 30~90s、M3 推理段计 token)期间连接上没有任何字节流动,两层风险:①provider 侧被网关/中间层当空闲连接掐断;②浏览器侧——nginx 默认 `proxy_read_timeout 60s`,90s 的同步请求(AI 生成 mutation)在生产必被 504。需求拍板:generator 内部流式接收,收完聚合返回;网页不需要流式,等结果即可。

**决策**:
- **`chat()` 改非流式语义、流式传输**:请求体带 `stream:true + include_usage`,逐 chunk 聚合完整正文(结束统一 `stripThink`,与逐段 ThinkFilter 等价)、收末尾 usage,返回值仍是 `ChatResult`——调用方(`runSkillOnce`/`generateStructured`)与网页零改动,这正是「内部流式保活、外部一次交付」。超时语义不变(withTimeout 管握手+读尽,总时长 300s 上限)。
- **顺手修既有缺口**:`parseSSEChunk` 此前对 SSE chunk 里的业务错误(`base_resp≠0`,200 状态码)返回 null 静默吞掉——补 `error` 字段,chat 聚合与 stream 增量两条路径遇错误 chunk 都抛可读错误。抽取 `post()`(握手校验)与 `sse()`(data 行遍历)共用。
- **nginx `/api/`(生产 80/443 + 本地 docker conf)补两行**:`proxy_read_timeout 180s`(长 AI 请求;更外层是 CF free 边缘 ~100s 上限,beat-videoprompt 30~90s 在界内,超过得走任务化)与 `proxy_buffering off`(否则 SSE skill 执行会被 nginx 缓冲攒住,前端逐字渲染失效)。
- **边界**:视频/图片生成不受影响(本就是异步任务+轮询);mock provider 契约即实现,不动。

**实测**:llm 20 测(18→20:流式聚合含 think 过滤/usage/请求体断言 stream:true、错误 chunk 双路径抛错);server 99 全绿;真实渠道直连 M3 冒烟——`chat()` 3.3s 返回完整正文+usage。nginx conf 待下次部署生效(deploy.sh 安装并 reload)。

## ADR-033 · skill 覆盖层结构化:三段 system / json 字段级产物 / 正反例 / 参数三级优先级(2026-09-09,ADR-020 续)

**背景**:admin skill 编辑器此前只有一个整段 systemPrompt 覆盖 + 300px 窄 sheet。需求:拆三段(背景设定/产物描述/禁止事项)、json 产物按字段编辑、正反例、参数覆盖,且要所见即所得。

**决策**:
- **SkillDef 拆三段**:`systemBackground / systemOutput / systemForbidden`(+ json 格式的 `jsonFields[{name, desc}]`);`assembleSystemPrompt(parts)` 拼装纯函数放 **@actiwave/api 前后端单源**——server `buildMessages` 与 admin 编辑器「最终 System Prompt」实时预览共用,杜绝两端漂移。拼装顺序:背景 → 产物/字段清单约束 → 禁止事项(带标题行突出)→ 【正例】→【反例·不要这样输出】;空段跳过。
- **json 字段名代码写死**(用户拍板):与 `generateStructured` 消费端 zod schema 一致,admin 只能编辑每个字段的「内容描述」——杜绝填错字段名导致校验失败;运行时拼成「只输出 JSON 对象,仅含字段 {a, b}…a:<desc>」。覆盖层 `json_field_descs` 只存被改字段的差异(server 归一化剥除与默认相同/未知的键)。
- **参数三级优先级**(用户拍板):skill 覆盖 > 路由(c_llm_routes)> 代码默认。skill 页是唯一同屏看到 prompt 与参数的地方,所见即所得;路由退为渠道默认。c_llm_skills 加 `max_tokens`/`temperature`(×100 整数,沿 c_llm_routes 惯例)。
- **legacy 迁移**:拆分前整段 `system_prompt` 列保留——三段/字段描述全空且老列非空时整段兜底生效(保住存量 admin 覆盖);onModuleInit 把「值=历史代码默认」的行清 NULL(含 profile.expand 拆三键时物化的三个旧默认,`LEGACY_FLAT_SYSTEM_PROMPTS` 比对集合);**任何保存都置 system_prompt=NULL(保存即迁移)**;listSkills 对 legacy 行打 `legacySystem` 标记,前端提示。
- **删除物化 seed**:原「imageset/videoprompt prompt 物化进 c_llm_skills」不再做——listSkills 本就是代码+覆盖合并视图,物化反而引入「代码默认更新后 DB 残留旧默认生效」的漂移隐患。
- **UI**:SideSheet 680px;`AutoTextarea` 抽共享组件(shot 页移出),内联 `overflowY:hidden + resize:none + flexShrink:0` 兜底——flex 容器会压缩直接子级 textarea 到一行高(side-sheet-body 实测),flexShrink:0 是结构性修复;图片类 skill 打 `systemless` 标注(不发消息组,system 配置不参与生图)。

**实测**:server 111 测(skills.test 重写:三段拼装顺序/json 字段约束文本/字段级 coalesce/legacy 兜底/正反例)、web/api 全绿;本地迁移+onModuleInit 清理后 legacy 全 NULL;浏览器全链路:编辑(字段描述/正例/参数)→预览联动→保存(归一化只存差异:json_field_descs 仅 motionPrompt、maxTokens 8000、temperature=默认归 NULL)→重开回显+「已自定义 3 项」→还原默认全 NULL。

## ADR-034 · 离线产物导出:builder worker + .awpkg 内容包 + Flutter player(2026-09-10)

- **背景**:创作端需要把已发布作品导出为可分发产物(第一期=Mac 应用),供 Steam 上架/本地分发;此前 Flutter PoC(tmp/awplayer-poc)已验证引擎桥(flutter_js 跑 runtime-core IIFE)与视频双缓冲可行。
- **决策**:
  - **构建域独立 worker `apps/builder`**:与 agent(AI 生成域,跑 LLM/视频 API)分治。构建任务(打包/平台构建/将来 Steam 上传)必须在构建机上跑——`flutter build macos` 需要 macOS+Xcode,不能锁死在 Linux 服务器的 agent 里。通信只走 pg-boss 队列 + 共享 DB(同 ADR-019:server 只入队,禁止互调 REST)。
  - **`.awpkg` 内容包(平台核心资产,不绑定任何生成后端)**:目录形态 `content/{manifest.json, bundle.json, data/{key}}`;bundle 内全部 `/api/files/{key}` 深遍历重写为 `awpkg://{key}`(抗字段演进,比手写字段清单可靠);manifest 带 sha256/size(将来 Steam depot 增量更新可直接用)。分发两形态:目录内嵌 Mac app Resources(零解压)/zip 封装(Steam/热更单元)。
  - **导出源=发布版本快照**(c_project_versions,append-only):导出=正式版本语义,产物可追溯;草稿不导出(草稿试玩已有 playdata)。缺省导最新版,body 可指定 version。
  - **Flutter player 正式工程 `apps/player`**:从 PoC 结构化迁移(engine/bridge + content/source 双模式 + player/dual_buffer)。**无 package.json**——pnpm workspace/turbo 只认含 package.json 的目录,零配置自动忽略;Flutter 单工程多平台(将来 Windows/Linux 是同工程平台子目录,builder 加 job 即可,不新建工程)。
  - **引擎单源**:builder 用 esbuild 把 runtime-core 打成 IIFE(BigInt shim 补 QuickJS 全局)+ __aw 胶水(init/send/peek/serialize),注入 player assets;TS 引擎不重写,Dart 只发事件收命令。
  - **并发与僵尸**:存在进行中任务 409;创建时把超 30 分钟无心跳的 pending/running 置 failed(builder 崩溃兜底);失败重试=重新发起(无独立 retry)。
- **备选与否决**:worker 塞 agent(部署平台锁死,将来还得拆)/ 手写字段清单扫 URL(bundle 加字段即漏资产)/ 裸 .awpkg 先作 UI 交付物(本期聚焦 Mac app,zip 内部产出留作扩展)/ 正式 Apple 签名(本期 ad-hoc + 右键打开,正式签名接 Apple Developer 账号后补)。
- **代价/后果**:builder 是第三进程(server/agent/builder),生产需 mac 构建机连回 Postgres;engine.js 是构建产物不进 git(改动 runtime-core 需重跑 build:engine);Flutter 侧坑(P-51)全量带入正式工程。

**远程模式(2026-09-10 补)**:builder 不连 DB,改为纯出站 HTTP 轮询线上 server——领任务(`GET /api/builder/tasks/next`)/心跳(`POST /tasks/heartbeat`)/交产物(`POST /tasks/result`,multipart zip)。鉴权=BUILDER_TOKEN Bearer(环境注入,不落库;@Public() 旁路用户 JWT)。bundle/资产经 server 转发(`/tasks/:jobId/bundle` + `/api/files/*`),产物落线上 storage。本地模式(连本机 Postgres+storage)保留作 dev 全链路验证。**构建机与线上解耦**:mac 构建机偶尔在线时任务在线上堆着,开机后 builder 自动续跑;生产 compose 只传 BUILDER_TOKEN,builder 不在 compose 里(是外部常驻进程)。

**队列收尾与产物体积(2026-09-10 补二)**:① pg-boss job 的 id 直接用 c_export_jobs 行 id,交产物端按同一 id `complete`;claim 端见终态/缺行就地 complete(幂等清历史重投)——fetch 抢占式消费不 complete 会被 maintenance 过期重投,无限重跑已完成构建(P-53)。builder 断联未交产物的,靠过期重投自动重试(与 30 分钟僵尸清理并存双保险)。② `totalBytes` 语义=产物 zip 实际字节(下载体积),不是资产合计——远程/本地两模式一致;消费端 `/api/works` 列表与详情内嵌 `downloads` 投影(每 target 最新 done 导出:url/sizeBytes/version),下载弹层按平台点亮,后续 Windows/Steam/iOS/Android target 上线即自动亮。

## ADR-036 · 服务监控:按通信约束分通道采集,server 聚合(2026-09-11)

- 背景:管理端 /admin/monitor 需要展示 apps/ 四服务(server/web/agent/builder)所在服务器的实时指标。四服务通信约束各异,不存在统一的上报通道。
- 决策:**采集通道按各服务既有纪律分治**,不做统一 agent:
  - server:监控端点进程内实时自采(node:os + fs.statfs);
  - web:无采集面(Next 容器),由 server 内网探活(WEB_PROBE_URL,生产=http://web:3002)——同宿主三件套(server/web/agent)的宿主指标以 server 自采为真值;
  - agent:禁与 server 互调 REST、共享 DB 状态回写是合法通道 → 30s upsert `service_heartbeats`(0018,一实例一行无历史);
  - builder:远程模式不连 DB、HTTP 是其原生通道 → 轮询循环内 30s 节流 POST /api/builder/ping(BUILDER_TOKEN),server 代写心跳表。
- 聚合:GET /api/admin/monitor/services(admin 通配自动放行)统一投影 MonitorSnapshot;心跳 90s 阈值(3×30s)判离线。前端 1 分钟 refetchInterval + 手动刷新。
- 采集形状单源:contract/monitor.ts(HostMetrics/ProcMetrics);三处各自维护 ~30 行同款实现(跨 app 共享需新包,重复优于新包)。
- 后果:心跳表容量恒定(实例数行);未来多实例/历史趋势(采样表+保留窗口)在此基础上扩展。

## ADR-037 · 全站视觉体系「深水剧场」:深色单主题 + 浪青/梦紫/月金三母题(2026-09-11)

- 背景:全站无 design token(globals.css 4231 行纯硬编码 hex),且风格割裂——管理/创作端是亮白 SaaS 风(indigo #4f46e5),消费端卡片与播放器已自发长成深色游戏风(#131a26 + #7dd3fc);UI 主色 indigo 与 logo 青蓝水色不同源;图标 emoji/SVG 混用;裸 button 全局样式是覆盖注释重灾区。用户提出整体设计升级:现代、游戏感、关联品牌与 slogan。
- 决策:
  - **全站深色单主题**:消费端(水下剧场)/创作端(浪潮工坊,游戏引擎风)/管理端(舰桥)一套 token;不做亮暗双主题切换(维护成本×2,现阶段不值)。
  - **品牌三原色从 slogan 提炼**:浪青 #22d3ee(ActiWave 的 Act/Wave,主色)、梦紫 #a78bfa(「梦起千章」,辅色)、月金 #f0d98c(logo 月牙,点缀);indigo 全退场。深水三档底:深渊 #070d16 / 深海 #0d1523 / 浮岛 #141e30。用户明确授权:主色与 logo 配色均可重新设计,不必沿用现状。
  - **token 落地形态**:globals.css 头部 `:root` CSS 变量层(绿地,无历史冲突);裸 button/input 全局样式收口为 `.btn` 类体系;emoji 渐进替换为 icons.tsx 内联 SVG 集。
  - **logo 保造型调配色**:卷浪含播放三角+月牙不变,出深色砖变体(深渊底+浪青浪身)供站内暗色界面;浅色砖原版继续作 favicon/app icon。
  - **节奏**:先规范文档(code/docs/design-system.md)+ 静态预览稿(artifact/design/preview.html)确认方向,再按 基建→消费端→创作端→管理端+播放器 分四阶段落地,每阶段独立部署。
- 备选与否决:消费端深色+创作端亮色双主题(两区风格永远割裂)/ 青→indigo 渐变过渡(水与紫电气质不合)/ 引入 CJK webfont(体积过大,中文用系统栈+字距,拉丁展示字用 Space Grotesk)。
- 后果:播放器 runtime-react 只调 INK/ACCENT 常量,不动 inline-style 架构;`.site-nav-link` 浅色字残留、「AI原生」写法不统一等顺手修复项列入落地清单;新增全站页脚(slogan 露出)。

## ADR-038 · 新建向导:skill 化三段生成 + SSE 心跳编排 + 预览确认落库(2026-09-12)

- 背景:新建作品原是 window.prompt 输标题建空壳,创作者面对空白画布无从下手。用户定义四步引导(灵感+画风→风格模板→命名→AI 生成完整最小项目),并拍板:AI 能力全部按 skill 体系管理;skill 失败不自动重试(用户手动)。
- 决策:
  - **四 skill 一等公民**:wizard.polish(润色+标题建议)/wizard.design(叙事根画风简介+4~6 实体+1 变量)/wizard.story.shots(5 分镜+选择卡)/wizard.story.endings(双结局)。story 拆两段是实测教训——单次大 JSON 任务让 M3 的思考段吃满 token 预算,正文为空;拆段后任务小思考短,稳定。
  - **传输形态**:polish/create 同步 JSON(≤90s);generate 是 SSE 阶段事件+15s 心跳(design→shots→endings 顺序,总时长 3~5 分钟,心跳防 CF/nginx 空闲掐断;心跳是 ADR-032 基建的延伸用法)。LLM 内层调用走 chatDirect 非流式直取(出站连接不过 CF,流式聚合对长思考输出偶发断流)。
  - **AI 产物先进预览**,确认才落库(agents.md §3.6);失败显示原因+手动重试+「跳过 AI 空白创建」兜底。
  - **assemble 修正层**:语义产物(中文实体名/自由景别)在 server 修正为合法 DSL——id/slug 生成、景别运镜受控词表映射、变量 clamp、守卫刻度无关(变量>初值=净正向→good,AI 变量刻度任意都成立)、选择卡挂 atShotIndex 末拍、守卫边先于兜底边;validateProject 先行校验后单事务写四表(remix 事务同款)+ 左→右画布开箱布局。
  - **路由复制不带参数**:onModuleInit 复制 chat 主路由到 wizard 键只带 model_id——参数三级优先(路由>代码默认)下,继承 profile.expand 的 max_tokens=4000 会把生成掐死在思考段(finish=length,排查一小时的真凶)。
- 后果:向导产出的项目开箱即试玩(7 shot/单线/1 变量/双结局);casbin 零新增(creator /api/creator/projects/* POST 通配覆盖,静态段 wizard 优先于 :id 匹配);usage 按 skill 记账(projectId null)。


## ADR-039 · 主角集绑定模型:剧情线独立存在,单主角也建完整结构(2026-09-13)

- 背景:线上实测暴露两个结构性问题——①向导产出的单线项目无选角卡(旧规则「仅一条线禁配」),后续在主角集加主角时只能自动新建线,原 main 线变成玩家永远进不去的孤儿线;②旧编辑面板「线随主角」生命周期(加主角自动建线/删主角连带删线)与手选绑定互斥,用户无法把已有线绑给新主角。
- 决策:
  - **去掉单主角特例**:`ProjectSelection.candidates` min 2→1(DSL/契约同步);单候选照常走选角画面(runtime `if (bundle.selection)` 原本就按此分支,零改动);saveSelection 去掉「仅一条线时禁配」拦截。
  - **剧情线独立存在,主角集只是绑定**:主角集面板每行手选已有剧情流或选「自动新建」;新增行默认绑定第一条未绑定的已有线(反孤儿默认值;占用线在下拉置灰);移除主角只解绑不删线。
  - **孤儿线硬拦 + 显式管理**:配了 selection 后未绑定线从软警告升为 validateProject 硬 issue(拦试玩/发布,消息指引「绑定主角或删除该线」);主角集面板新增「未绑定剧情流」区,列出线名+分镜节点数(StorylineSummary 加 shotCount,server 从图 doc 计数),可显式删除(有内容的线二次确认;至少保留一条线由 server 拦)。
  - **向导开箱即配主角集**:buildProjectSkeleton 取首个 character 实体绑 main 线(skill 提示词约定 entities 第一张 character 即主角);create 事务随 c_projects 落 selection 列。
  - **deleteStoryline 摘行阈值**:删线自动摘 selection 绑定行,摘后 ≥1 行卡保留(原 <2 清卡),摘空才清。
- 后果:旧「线随主角」隐式删线行为移除(防误删有内容线);存量孤儿线项目在下次试玩/发布时会被明确报错,引导用户在面板里绑定或删除;运行时选角画面可能出现单候选(预期行为)。

## ADR-040 · 分支图节点自由拖拽 + 松手吸附列中心;布局 x 采信打通(2026-09-13)

- 背景:分支图节点横坐标原被锁死在拓扑层位(只放行纵向拖动),但实际创作有跨列挪动的需求;同时发现服务端保存的 x 坐标从未生效(初始加载一律按拓扑深度重算丢弃),手调布局留不住。
- 决策:
  - **拖动全程自由,松手吸附最近列中心**:卡宽 230/列距 LAYER_GAP=300,左上坐标 `Math.round(x/300)*300` 即等价卡中心贴列中心;列背景带 LayerBands 本就 `round(x/300)` 归列,吸附后对位零改动。y 完全自由,同列重叠允许(自动布局仍是整理去处)。
  - **松手同步 basePos**:吸附坐标写回布局基准,让选择线 U 环/侧向判定(tx <= fx + 10 同列判定)吃到真实列关系——修掉此前 basePos 与实际节点长期脱钩导致的锚点方位失真。
  - **初始加载采信服务端 x**(经一次性吸附归整,幂等),缺省才回 assignY 深度列位;本地 localStorage 仍只当迁移源。布局保存路径(GraphLayout 绝对坐标、后写赢)格式不变。
  - **自动布局只动 y**:插值目标 x=节点当前列位(from.x),只插值 y;不再「纠回历史乱坐标」。历史版本恢复仍按 assignY 全量重排(语义不变)。
  - 连线锚点/走廊/MiniMap/fitView/服务端零改动——边每帧按 handle 实测矩形重算,节点任意移动自动跟随。
- 后果:用户手调的列分配被服务端真正记住;拖到另一列后连线方位立即正确(回跳 U 环/正向侧出随列关系自动切换);存量布局首次加载被吸附归整到列位(存量本就落列,视觉上无感)。

## ADR-041 · 上线前加固:备份/防爆破/日志/健康检查/成本闸门/改密/CORS(2026-09-16)

> 触发:架构复盘(memory/research/architecture-review-2026-09.md)判定六项上线必改 + 用户反馈修订(备份只留 1 天、锁定为账号状态、日志消费端=SSH grep、探针并入监控页、配额可扩展、CORS 分环境)。方案全文 memory/research/launch-hardening-plan-2026-09.md(v2)。

### ① 备份(简版)
- `scripts/backup.sh`:每日 03:30 一份 `db-latest.sql.gz`(固定名永远只留最新)+ `deploy.sh` 迁移前 `db-predeploy.sql.gz`(各留 1 份);cron 由 deploy.sh 装 `/etc/cron.d/actiwave-backup`。**正式上线后升级规范流程**(多份滚动/异地/对象存储,与 S3 阶段合并)。
- 取舍:不做 storage 卷备份与异地副本(上线简版),但保留一次性恢复演练要求。

### ② 登录防爆破:双层
- nginx 层:`CF-Connecting-IP` 限流键(map 兜底 remote_addr),login/register 精确 location 10r/m burst=5,其余 `/api/` 30r/s burst=60,超限 429(SSE 长连接不受影响)。
- 应用层:`USER_STATUS_VALUES` 加 `locked` 账号状态(users 表加 login_failures/locked_until,迁移 0019),连续 5 次失败锁 15 分钟,**懒自动解锁**(过期后下次登录正确密码即恢复)——防「恶意锁他人账号」DoS;`/admin/users` 列表锁定徽标 + 解锁按钮(POST /api/admin/users/:id/unlock)。
- 取舍:locked 只拦登录不踢 JWT 会话(已登录用户输错密码不该被踢出);guard 仍只硬拦 banned。

### ③ 日志 + trace-id + 异常过滤器
- pino + nestjs-pino(server)、裸 pino(agent/builder):JSON 单一格式,`LOG_LEVEL` 可调;compose 三服务 + postgres 统一 json-file 50m×3 轮转(防 P-48 磁盘重演)。
- reqId:尊重入站 `x-request-id` 并回写响应头;ALS 中间件贯穿后续链路,业务 `log.*`(common/log)自动携带——wizard 三段 skill 链路可按同一 reqId grep。
- 全局异常过滤器(AllExceptionsFilter):HttpException 透传;**Fastify 原生错误按 statusCode 透传**(multipart 413 等);未知异常 500 统一文案 + 堆栈仅入日志;错误响应恒 JSON(见 P-60)。
- 消费端(一期明确不建日志系统):SSH `docker compose logs` 跟流/按 reqId grep/拉 5xx,命令入 memory/environment.md;多实例或检索需求出现时再加 Loki(否决 ELK)。

### ④ 深度健康检查 + env zod
- `GET /api/health/deep`(Public):DB select 1 / pgboss.version / storage 写读删三探针,任一失败整体 503;机器面给 deploy.sh(curl 升级为 deep),人看的入口在 /admin/monitor「依赖探针」区(与探针同源,随 1 分钟轮询)。
- compose healthcheck:server=fetch /api/health(bookworm-slim 无 curl,用 node fetch)、web=fetch /、agent=DB 连通探针(`@actiwave/db/node` 一次性连接);均 start_period 兜底启动期。
- env:config.ts 改 zod 全量校验,失败一次性报全部问题退出;生产强校验 JWT_SECRET 非默认 + APP_SECRET 必填。

### ⑤ 成本闸门(可扩展配额模型)
- `c_llm_budgets`(迁移 0020):scope(platform/tier/user)× period(daily/weekly/monthly)自然日历对齐(UTC);求值 user 覆盖 > tier > platform,多窗口并存任一超限即拒(平台 503/个人 403);配置行缓存 60s。**会员体系接缝 = QuotaService.tierKeyOf 一个函数**(现映射 creator 角色,会员表上线只改它+插配置行)。
- 默认 seed(onModuleInit 幂等,env LLM_PLATFORM_DAILY_MILLI/LLM_USER_DAILY_MILLI 可调):platform/daily 50 元 + tier/free/daily 5 元/人。
- 检查点:runSkillOnce(wizard 覆盖)、skill SSE 入口、assets 四个生成入口(单张/图组/视频/重试)。
- usage 补齐(成本黑洞封口):agent 图(按成功槽位数)/视频(1 次)生成成功直插 c_llm_usage(按次价:c_llm_models.price_per_image_milli / 新列 price_per_call_milli——**价格配置暂走 SQL,UI 属 P1**);generateStructured 回传 usage 并落流水(此前 JSON skill 旁路不记)。
- 并发:agent 图片队列 2 worker(pg-boss v10 无 teamSize,多注册 worker 实现)、SSE/wizard 各 4 槽信号量(排队 30s 超时 429)。
- 面板:/admin/llm/usage 顶部配额卡片(GET /api/admin/llm/budgets,平台窗口带消耗进度条)。

### ⑥ 改密码
- `POST /api/users/me/password`(验旧密码,casbin 迁移 0019 插 `* /api/users/me/password *` 放行)+ /account 改密卡片;admin 重置沿用既有 PATCH /api/admin/users/:id 的 password 字段。**一期不做全 token 失效**:JWT 无版本号,旧 token ≤7 天自然过期,refresh 双令牌立项时一并解决。

### ⑦ CORS 收紧 + builder 令牌
- `enableCors({origin: allowlist})`,env CORS_ORIGINS(dev=localhost:3002,prod=actiwave.ai),空列表不注册——dev rewrites 与 prod nginx 实际均同源,收紧只为防第三方页面借浏览器跨域调 API;credentials 恒 false(Authorization 头方案)。
- BUILDER_TOKEN 比较换 crypto.timingSafeEqual(防时序侧信道);全站 API 签名评估结论=不加(公开读无意义/登录靠限流锁定/业务靠 JWT+TLS),HMAC 防重放与 Turnstile 列 P1。

### 验证
- 全仓 vitest(含新增断言)+ 11 包 tsc 全绿;本地 dev 栈浏览器走查锁定/解锁/改密/deep/监控探针/配额面板;生产部署后逐项复核。


## ADR-042 · 技术完善路线与第一批止损(2026-10-30)

触发：技术架构审查确认并发槽位泄漏、视频续查超时、额度覆盖错误，以及改编读取未发布草稿和共享文件被删除的问题。用户已确认按执行方案推进。保持现有模块化单体、Postgres/pg-boss、纯 TS 核心与可插拔生成后端。

以下四项已采纳，按 W0–W7 分批实现；本 ADR 不表示全部功能已经交付，也不授权生产部署。

| 决策 | 采用方案与理由 | 备选与取舍 |
|---|---|---|
| 发布与改编 | 发布版本同时保存 PlayBundle、可编辑源快照、文件 manifest；改编绑定具体源版本，避免读实时草稿 | 停用改编改造少但损失功能；只有播放 Bundle 无法恢复完整编辑源 |
| 文件所有权 | 不可变物理 blob + 项目/发布版本引用；最终采纳只更新引用，删除只移除自己的引用 | 每份复制文件较直观，但增加容量、失败恢复与清理成本 |
| 预算 | 平台总额独立生效；个人额度按周期取 user > tier；受理前原子预占、实际调用幂等结算 | 事后熔断不能约束已排队成本，会超支 |
| 受理事务 | 同一 Postgres 事务写业务行与 pg-boss job；先验证锁定的 v10 和 Drizzle 适配 | 适配不能通过真实事务测试才改同库 outbox，增加派发与清理流程 |

实施顺序：R1=W0 验证环境/W1 确定缺陷止损；R2=W2 执行租约恢复/W3 预算预占结算；R3=W4 编辑 revision/W5 文件引用/W6 原子发布与安全改编；R4=W7 流式媒体与备份恢复。

旧版本只有播放快照，不得从今天的草稿伪造历史创作源。旧版本继续播放、导出；安全快照协议完成后，作者重新发布产生合格源快照才恢复改编。文件引用回填完整并通过备份恢复演练前禁止自动物理回收。


R1 实现边界：W0 已建立独立随机测试库/存储与队列事务验证；W1 修复信号量交接、共享 SSE 四槽位、断线取消、视频续查窗口和个人额度覆盖。迁移期服务端暂停所有无源快照改编(409)，公开入口禁用；资产删除只删逻辑记录，采纳复制并保留原 key。部署备份失败阻断迁移，首次初始化须显式 `--initial-deployment` 且数据库卷不存在；旧运行镜像以 `actiwave-rollback/<service>:previous` 保留，健康检查成功后才清理悬空镜像。

过渡措施会增加磁盘占用；恢复物理清理须等待 W5 引用回填和恢复演练。W1 没有实现预算预占、执行租约、编辑 revision 或新的发布源快照；这些按 R2–R4 继续，不能把 R1 本地验收当作全方案完成。


W2 实现：`c_generation_executions` 保存每次实际调用身份、槽位、attempt、租约和冻结渠道/价格上下文；受理与队列同事务，过期安全阶段可恢复，calling 结果不明必须核对。转存采用事先保存的 key/大小/SHA-256 接续，usage.operation_id 防重复记账。导出部分唯一索引 + server/本地/远程 builder 同一租约协议，旧结果不能覆盖终态，交付响应丢失先查状态。详细升级门槛与兼容语义见 docs/task-protocol.md；预算预占仍待 W3。

### ADR-042 · W3 实施补充(2026-10-30)

预算使用调用身份账本、UTC 窗口投影和平台永久在途窗口。server/agent 共用 `@actiwave/db/budget`,以同库 global 行锁序列化短金额事务,读当前配置;user 按周期覆盖 tier,平台独立约束。新任务/预占/入队原子提交,旧视频查询不重新申请额度。普通聊天、SSE、structured 与向导阶段统一通过计量包装器,先结算再解析。

单价冻结于 providerId/modelId/版本;缺价拒绝新调用,显式零价可用。视频支持统一按次或完整 6/10 秒价格,按上界预占、实际提交规格结算。结果不明保留预占,仅确认未调用渠道才释放;人工核对追加有原因和幂等键的调整,不重放生成。上线默认 shadow 对账,核对后显式启用 enforce。字段与迁移见 [budget-protocol.md](budget-protocol.md)。这一实现落实此前已采纳方案,不包含生产模式切换。

### ADR-042 · W4 实施补充(2026-10-30)

配置/实体/分镜各自revision,CAS必须有客户端基础版本;分支图沿用version。项目行锁与显式绑定tx的仓库统一多行编辑,图历史/新线与主角绑定均原子提交。GET不回写旧内容,显式迁移可重跑。409保留草稿,用户比较后选择重新加载或继续编辑,不自动重放写请求。见[editing-protocol.md](editing-protocol.md)。

### ADR-042 · W5 实施补充(2026-10-30)

采用c_blobs物理身份、c_asset_files槽位引用、c_version_files历史URL引用及导出blobId。新文件唯一key并校验,采纳只改显式状态与引用。旧URL/Bundle兼容,回填扫描全部历史版本与遗留副本,缺文件阻断完成。GC默认关闭,全量回填/恢复演练/观察期/无引用保留期与备份租约共同约束,blob行锁和deleting状态防止回收时新增悬空引用。见[file-references.md](file-references.md)。

### ADR-042 · W6 实施补充(2026-10-30)

发布采用Repeatable Read整事务有限重试、项目锁计数、请求UUID幂等键；同时保存PlayBundle、格式版本1源快照、manifest及blob引用并更新发布指针。公开内容来自发布版本，ACL实时检查。改编显式sourceVersion，只复制快照允许的内容与文件，重映射标识并完整校验后提交。历史无源版本继续播放/导出，重新发布后恢复改编。builder标题及文件校验固定到选定版本。见[publication-protocol.md](publication-protocol.md)。

### ADR-042 · W7 实施补充(2026-10-30)

媒体和导出采用带背压的流式存储，完整落盘才登记blob/终态，文件key不可变；HTTP提供HEAD/单Range/条件请求。备份以Postgres导出快照绑定数据库、文件与受控配置，GC租约保护复制，SHA-256内容池增量复用，保留7日/4周/2份部署前快照；SSH专用接收目录可配置，缺目的地显示未配置。隔离恢复校验摘要/迁移/关键行数，监控展示过期/失败/磁盘水位。真实异机与生产体量恢复仍须环境配置及演练。见[media-and-recovery.md](media-and-recovery.md)。

### ADR-042 · 备份启用暂缓(2026-10-30)

用户了解容量后明确表示资源不足，暂时不做备份。保留W7实现与隔离验收证据，BACKUP_ENABLED默认关闭，周期备份注释，不申请异机接收端、不自动恢复。用户进一步明确自动数据库迁移仍需保留：备份禁用时各模式明确跳过并返回0，不触碰数据库/文件，部署继续迁移；已启用备份却执行失败、或迁移失败时才阻断上线。此前曾将暂停备份与迁移绑定，已修正。媒体传输等其他改进继续保留，GC仍关闭。此前本地验收记录不代表生产已启用，线上原有配置未在本次修改。

## ADR-043 · 「起浪」品牌标识与设计稿整合（2026-11-15）

- 背景：用户要求在吸收现有产品定位、品牌语义与新网页风格后重设计 Logo，随后明确确认“可以，整合到设计方案和设计稿里吧”。旧标识的月牙、浪花与海面在小尺寸中难以辨认。
- 决策：采用「起浪」主形——向前涌起的浪、透明播放入口和下方短浪；主版青蓝轻渐变，墨色 / 白色 / 纯蓝作为同形变体。保留 ActiWave · 凌波名称、域名和既有 slogan。月金与梦紫保留为界面辅助色，不再要求 Logo 含月牙。
- 取舍：主形简化以支持页头、favicon 和播放器，16–24 px 另用省去短浪的简化版。页头优先无底色横向组合，深色应用图标与蓝底白形 favicon 各有明确用途；不通过拉伸或额外装饰兼容场景。
- 范围：已更新设计规范 §8，并整合到整体方案和离线网页稿 v2.6；公共 / 创作 / 管理页头、登录、播放器署名、图标与设计对照使用同一资产族。固定页脚、分页信息栏、卡片规格和创作工作台沿用已确认规则。
- 实施边界：本次不切换生产组件、主题或线上图标。正式实施时将主形纳入仓库资产单源并统一派生 `BrandLogo` 与 metadata 图标，避免双源漂移。ADR-037 的旧 Logo 造型约定由本条更新，其他架构与业务约束不变。

## ADR-044 · v2.6 工作台与 Logo 在现有单站落地（2026-11-15）

- 用户已批准技术方案并授权实施、全面验收、提交与部署。沿用 Next 单站、TanStack Query、React Flow、现有编辑草稿与 runtime-core，不另建前端，不改变生成适配器或内容模型。
- 根采用浅色工作台，分支与播放器采用深色表面；SiteFrame 管理页头/内容/页脚，集合内容独立滚动，底部信息栏占据实际高度。只有两个播放器入口全屏退壳。
- 全宽页面 + 固定档位卡片：360×450、300×375、240×300，手机单列等比；尺寸共享，筛选/模式/分页按集合保存。公开作品保持 SSR。
- 新增作品概览和完整发布页。概览为归属检查后的固定数量聚合查询；搜索分别查询公开发布快照或作者作品，数量与筛选采用同一条件。无需新增业务表或迁移。
- 人物/场景资料浏览和分镜工作台复用原编辑器控制逻辑，旧画布入口保留。关系图、空间参考明确规划占位。AI 润色先对照，生成预览后再创建；不扩张付费能力。
- Logo 原生资产纳入 web/public/brand；BrandLogo、metadata、登录和播放器统一引用。runtime-react 只接受可选 branding 槽，不反向依赖 Next 或网站组件。
- 表面随 portal 传递；弹层统一焦点管理；dirty 草稿采用站内放弃确认、链接/历史返回与刷新保护。保留 revision/baseVersion 冲突处理、发布幂等、任务核对、预算和引用保护。
- 发布从指定提交的干净目录执行，排除宣传中间产物；保留上一版镜像。遵循既有用户决定：备份关闭、GC 关闭、自动数据库迁移与 seed 正常执行。验收记录见 ui-redesign-acceptance.md。
