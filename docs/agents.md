# Agent 服务方案(apps/agent):MVP 与标准形态

> 2026-09-07 立项设计(用户已拍板拆分;决策记录见 decisions.md ADR-019)。
> 本文档回答三个问题:为什么拆、MVP 长什么样、未来的标准形态长什么样、以及什么时候升级。

## 0. AI 能力全景(五大能力块)

| # | 能力块 | 内容 | 落点 |
|---|---|---|---|
| 1 | **LLM 管理面** | 渠道密钥/模型注册/skill 路由/计量预算/总开关(admin 页);后端 = llm_providers/llm_models/llm_usage 三表 + `@actiwave/llm` provider 接口 | admin /admin/llm + server |
| 2 | **统一资产存取与管理** | assets 表(状态机/provenance)+ `@actiwave/storage`(dev=MinIO/prod=OSS)+ 上传/下载/URL/生命周期 | `@actiwave/db` + packages |
| 3 | **Agent 服务** | 任务调度与编排(队列/重试/死信):**文本走 LLM provider,图片/视频走生成适配器**(`@actiwave/generation`,MiniMax/LibTV…,计费与产物形态是两套,不得混) | apps/agent |
| 4 | **Skill/prompt registry** | 用户可见能力(简介扩写/beats 起草/立绘生成…):prompt 模板 + 输入输出 schema,**进 git 走评审**;admin 只配路由 | packages 代码常量 |
| 5 | **创作端 UI 触点** | AI 产出一律先进草稿/预览,用户确认才落(AI 是副驾不是自动驾驶) | apps/web |

依赖关系 = 实施顺序:**1 后端(表+provider+MiniMax-M3)→ 2(assets+storage)→ 3(agent+队列)→ 4/5 逐个 skill 上线**。admin 页面后补,表设计先行。

## 1. 背景与定位

资产生成(图/声音/视频)由 agent 服务代替用户完成:调第三方生成 API(LibTV 等,经生成适配器)、产物写入对象存储、状态落库。这和 apps/server 的 API 服务是**两种任务形态**:

| | apps/server | apps/agent |
|---|---|---|
| 任务形态 | 毫秒级同步请求 | 分钟级异步任务(出图秒级~出视频分钟级) |
| 并发特征 | 随流量波动,请求快进快出 | 任务可积压,慢慢消化 |
| 失败处理 | 立刻报错给用户 | 重试/退避/死信队列 |
| 可用性要求 | 挂了全站不可用 | 挂了任务暂停,不丢数据 |
| 伸缩单位 | HTTP QPS | 队列深度 |

**关键认知**:agent 不是计算密集型服务——重算力在第三方生成后端那边。我们的 agent 本质是**编排 worker**:接任务 → 调生成适配器 → 轮询进度 → 下载产物 → 写存储 → 更新资产状态。它的资源需求是"长驻、I/O 密集、并发任务上限可控",这正是独立 worker 进程的形状。

### agent 的两类职责(现在与将来)

- **现在:资产生成 worker**。消费生成任务,产出图/声音/视频资产。
- **将来:创作 agent**。帮用户写剧情/配分镜/改设定的 LLM 循环(LLM 的长耗时、流式、多轮特性同样不适合塞进同步 API 服务)。

内部目录按此预留:`jobs/`(队列消费,确定性任务)+ `skills/`(LLM 能力,概率性任务)。命名上不把"资产生成"焊死为 agent 唯一职责。

## 2. 职责边界(拆分线)

```
web ──HTTP──> server ──enqueue──> queue(Postgres)──> apps/agent
                                                        │
                                          生成适配器(可插拔,LibTV/…) 
                                                        │
                                          存储适配器(可插拔,dev=MinIO / prod=OSS) 
                                                        │
              web <──CDN/HTTP── 对象存储 <──────────────┘
              资产状态:agent ──写──> assets 表(共享 @actiwave/db)──读──> server
```

- **server 只做**:鉴权/业务校验/扣额度 → 建资产记录(status=pending)→ 入队 → 返回 assetId。生成请求秒回,不等产物。
- **agent 只做**:消费任务 → 调生成适配器 → 写存储 → 更新 assets(status/产物 key/provenance)。不暴露 HTTP 面给公网。
- **通信只走两条线**:队列(server→agent 单向任务流)+ 共享数据库(状态回流)。**禁止 server 与 agent 互相调 REST**——这是拆分不烂掉的核心纪律。
- **复用单源包**:`@actiwave/db`(assets 表)、`@actiwave/api`(资产状态 schema,zod 单源)。生成/存储适配器放 `packages/`(如 `@actiwave/generation`、`@actiwave/storage`),server 与 agent 都能引,适配器不渗进核心(架构三原则之三)。

## 3. 数据与存储地基

### assets 表(`@actiwave/db`)

| 列 | 说明 |
|---|---|
| id | UUIDv7(= 现有 DSL `AssetRef.assetId` 的最终指向) |
| project_id | 归属作品(鉴权/清理单位) |
| kind | image / audio / video(枚举) |
| status | pending / running / ready / failed |
| storage_key | 正式对象 key(ready 后可拼 CDN URL) |
| provenance | jsonb:.model / seed / prompt(DSL 已有 `Provenance` 类型,单源复用) |
| error | 失败原因(人话,给前端展示) |
| timestamps | created/updated |

设计要点:**生成产物先写 `tmp/` 前缀,用户/agent 采纳后才"转正"**到正式 key——重生成的旧版本、拒绝稿靠存储生命周期规则自动过期,不占长期成本。

### 存储适配器(`@actiwave/storage`)

接口:`put(key, body) / get(key) / publicUrl(key) / move(from, to)`。
- dev:MinIO(Docker,S3 兼容)——本地零云依赖,CI 不烧钱;
- prod:阿里云 OSS / 腾讯 COS / Cloudflare R2(**出口流量费是长期最大成本项**,视频为主时 R2 权重高;选型在接入 prod 时再定,接口已隔离)。
- 读一律走 CDN 域名(`cdn.actiwave.ai/...`),换厂商只改源站。

### 生成适配器(`@actiwave/generation`)

接口:`generate(req, onProgress) → { artifact, provenance }`。LibTV 是第一个实现,MVP 阶段用 **Mock 适配器**(延迟几百毫秒返回占位图)跑通全链路——适配器可插拔,Mock 即契约测试。

### LLM Provider 抽象(`@actiwave/llm`,接口先立、实现后置)

与生成适配器**不是一个东西**,不要混进同一个包:

| | 生成适配器 | LLM provider |
|---|---|---|
| 产物 | 文件(图/视频/音频)→ 进存储、进 assets 表 | 文本/结构化数据 → 直接消费,无产物 |
| 计费 | 按张/按秒 | 按 token |
| 调用方 | 只有 agent(任务队列里) | **server 和 agent 都会调**(轻量同步场景如起标题在 server;创作 skills 在 agent) |
| 形态 | 提交任务 → 等完成 | 请求-响应/流式 |

接口三件事:`chat(messages, opts)` / `stream(...)` / `structured(schema, ...) → T`(zod 单源,与全仓 zod-first 对齐)。

三层分离,边界必须守住:
- **provider**(OpenAI/GLM/DeepSeek/通义…):只管协议对接、重试、failover;
- **skill/capability**:管"做什么任务"(剧情改写/分镜表生成),模型路由配在 skill 上(改写用便宜模型、写剧情用强模型),不写死 provider;
- **prompt 组装**:管"往模型塞什么上下文"(premise/设定集/分镜表拼装)——**这是我们的核心资产,必须模型无关**(架构三原则之一"内容模型自有")。

计量/预算与生成产物**同闸**(token 也是钱,走同一套计量熔断,不做两套)。流式输出到前端的通道走 server 的 SSE,LLM 调用本身可以发生在 agent(skills 异步任务)或 server(轻量同步),所以它必须是两边都能引的 `packages/llm`。

**节奏:接口现在定形状(本文档),实现等第一个 LLM skill 立项再落地**——现在没有消费方,先实现就是空转。定的目的是防止将来生成适配器把 prompt 组装/LLM 调用吸进去,污染两层抽象。

## 3.5 LLM 管理面(admin /admin/llm)

接入 LLM 后,渠道密钥/模型/路由/预算是运营资源,需要一个管理页。底座现成:动态 RBAC(ADR-008~012)+ /admin 页面框架,新开 `/admin/llm` 路径规则即可。

**定位(最重要的边界):admin 管"资源、路由与文案调优",不管"能力定义"。**

- 管:渠道密钥、模型注册、skill→模型路由、预算限额、总开关——运营资源,环境相关、改动频繁,进 admin 合理。
- 管(ADR-020 修订):skill 的 **prompt 文案与输出格式**——代码 registry 仍是默认值单源(有哪些 skill、模板能引用什么变量是代码活),admin 页面按字段覆盖 systemPrompt/userTemplate/format(c_llm_skills 表,NULL=用默认,可一键还原)。
- 不管:skill 的存在与变量逻辑。新增 skill、改输入输出结构,仍走代码 + git 评审。

四个功能块:

1. **渠道管理**(llm_providers 表):类型(minimax/openai/glm/deepseek…)、base URL、API key(**只写不读**:落库加密,页面永远显示 `sk-****`)、启停。MiniMax-M3 是第一条记录。
2. **模型注册**(llm_models 表):渠道下挂模型,标模态(text/image/audio)、单价(进/出 token 或按张)、上下文长度——单价是计量计费的基础数据。
3. **Skill 管理**(c_llm_skills 覆盖表):prompt 文案/输出格式的 admin 覆盖层(ADR-020);参数(temperature/maxTokens)与模型指向在路由页配。换厂商零代码零部署。
4. **计量与治理**(llm_usage 表):流水(谁/哪个作品/哪个 skill/token 数/按单价估算的成本)+ admin 列表页;按用户/作品的日预算熔断;**全局总开关**(出事一键停 AI)。

## 3.6 创作端用户触点(网页上哪儿用到 LLM)

| 触点 | skill(示例) | 产出 |
|---|---|---|
| 设定集实体卡 | 简介/_PROFILE 扩写、视觉描述生成 | 文本回填编辑框(可改再存) |
| 设定集实体卡 | imageset 图组生成(ADR-022 三 skill:人物 5 槽位/场景定场/物品本体;prompt 落库 admin 可改) | N 图 → assets 表 → 任务队列页/codex 面板采纳回填 visual.slots |
| 作品画布 | premise 润色/扩写 | 文本回填 |
| 剧情流/分镜 | 分镜表 beats 起草(按 intent 生成多拍) | 结构化(JSON schema)→ 预览后写入 |
| (后续)对话式创作 | 多轮 LLM 循环 | agent skills + server SSE |

交互原则:**AI 产出一律先进"草稿/预览",用户确认后才落草稿**——AI 是副驾不是自动驾驶;文本可改再存,图片可拒绝(拒绝稿走 tmp 过期)。

## 4. MVP 方案(第一阶段落地清单)

原则:**单机、单实例、最少新基建**。全部新东西只有 pg-boss(复用现有 Postgres)。

> 2026-09-07 更新:用户拍板**首个 LLM 即刻接入(MiniMax-M3,文字/图片产出)**,LLM 有了真实消费方,`@actiwave/llm` 实现从"后置"提进 MVP(下表第 2~3 步)。

1. ✅ **队列:pg-boss**(基于现有 Postgres,不引 Redis)。`@actiwave/queue` 包一层 QueueAdapter(`send/ensure/on`),换实现不动业务。
2. **`@actiwave/llm` 落地**:Provider 接口(chat/stream/structured)+ **MiniMax-M3 provider**(文本)+ 图片生成走生成适配器(MiniMax 同渠道第二个实现)+ Mock provider(测试/CI,无 key 不烧钱);llm_providers/llm_models/llm_usage 三表迁移。
3. **admin /admin/llm 最小页**:渠道 CRUD(key 只写不读)+ 模型注册 + skill 路由 + 全局开关;计量流水先只记列表(MVP 不做熔断)。
4. **首组 skills**:实体卡简介扩写(文本,SSE 流式回填)+ 立绘/场景图生成(图 → assets 表 → 挂 visual.slot,预览确认后采纳);prompt 模板全部在代码 registry。
5. ✅ **assets 表迁移 + API 契约**(`@actiwave/db` + `@actiwave/api`):`POST /api/creator/projects/{id}/assets:generate`(入队,返回 assetId)、`GET /api/creator/projects/{id}/assets/{assetId}`(状态轮询)。
6. ✅ **apps/agent 骨架**:裸 ts 常驻进程(不走 NestJS——控制器/守卫全用不上,不背 HTTP 框架的重量),启动 = 连 DB + 起 pg-boss worker + 优雅退出(SIGTERM 停止取新任务,跑完在途任务)。
7. ✅ **一条最小任务链**:web 设定集实体卡"AI 生成立绘"→ server 入队 → agent 用适配器生成 → 写存储 → assets 转 ready → 前端刷新实体卡缩略图。
8. ✅ **部署**:agent Dockerfile + prod compose 加 agent 服务与共享 storage volume(仍是 LocalDisk 共享卷;MinIO 推迟——存储适配器接口已隔离,升级时换实现不动业务);pg-boss 用现有 pg 无新容器。

**前置 spike(✅ 2026-09-07 已完成,key 已入 server/.env,git 外)**:
- **国内站 `https://api.minimax.chat/v1`**(国际站 .io 对此 key 401);OpenAI 兼容。
- **文本**:`POST /chat/completions`,model `MiniMax-M3`(另有 M2.7/M2.5/M2.1/M2 及 -highspeed 变体,列表全是文本模型);支持 `stream:true` SSE(OpenAI chunk 格式);usage 报 prompt/completion tokens。**坑:M3 在 content 里内联 `<think>…</think>` 推理段**(流式/非流式都有),provider 层必须剥离后再交给业务。
- **图片**:`POST /image_generation`,model `image-01`,同步返回 `data[0].image_urls`(阿里云 OSS **签名临时 URL,会过期**)——印证"产物必须落自己存储"的设计,拿到 URL 即下载转存。
- **计费**:chat 按 token(usage 字段);图片按张(metadata.success_count)。

**MVP 明确不做**:多实例、并发上限/预算熔断(流水先记着)、SSE 推送资产状态(资产用 5s 轮询;文本生成走 SSE 流式,两者不冲突)、死信队列、更多 provider。

> **2026-09-07 全链路落地完成**:server `POST assets/generate` 入队(建 pending + send)→ agent 消费(`generating` → 生成 → 下载转存 tmp → `ready`)→ 前端轮询 → adopt 转正,真机验证通过(image-01 出图 119KB,agent SIGTERM 优雅退出)。生成逻辑已从 server 进程内迁出;server 与 agent 只经 `@actiwave/queue` + 共享 DB 通信。密钥加解密下沉 `@actiwave/llm`(crypto),drizzle client 工厂下沉 `@actiwave/db/node`。

## 5. 标准方案(目标形态)

按 MVP 顺序逐项升级,不动架构只换实现:

1. **部署与伸缩**:agent 独立容器/独立机器,按队列深度横向扩多实例(pg-boss 天然支持多消费者竞争);server 保持无状态水平扩。
2. **队列升级**:任务量上来后 pg-boss → BullMQ(Redis),或独立消息中间件;QueueAdapter 保住业务层。
3. **任务状态机完善**:指数退避重试(生成 API 抖动是常态)、最大重试后入死信队列(人工排查)、任务超时强杀、按项目/用户的并发上限与预算熔断(成本治理:生成是烧钱操作,必须有闸)。
4. **推送替代轮询**:资产状态变更走 SSE(server 订阅 Postgres LISTEN/NOTIFY 转推),前端去掉轮询。
5. **真实生成接入**:LibTV 适配器(出图/出视频)、TTS 适配器(角色配音);一致性方案(角色卡 visual.prompt 作为生成上下文组装)单独立项。
6. **创作 agent(skills/)**:剧情改写、分镜表生成、设定集扩写的 LLM 循环;复用同一队列与状态机,任务类型不同而已;对话式交互走 server 的 SSE 长连接,重活丢给 agent。
7. **多租户治理**:对象 key 按项目前缀隔离 + 存储生命周期(tmp/ 7 天过期)、按用户计量生成成本(计量模块 server 侧已有位置)。

## 6. 演进触发条件(什么时候升级)

| 信号 | 动作 |
|---|---|
| 生成任务排队明显(P95 等待 > 分钟级) | agent 加实例(标准#1) |
| pg-boss 单表竞争/清理吃力(日任务 > 1w) | 换 BullMQ(标准#2) |
| 接入真实付费生成 API | 先做标准#3(重试+熔断),再接入 |
| 用户抱怨轮询延迟 | 标准#4 SSE |
| Mock 链路稳定跑通两周 | 立项 LibTV 适配器(标准#5) |

## 7. 风险与已知取舍

- **MVP 用 Postgres 做队列**:任务量小完全够;坑在于死信处理要自己建(标准#3 补)。
- **agent 与 server 共享 DB schema**:两边迁移都要走 `@actiwave/db` 单源,禁止 agent 私自建表。
- **第三方生成 API 的回调形态不一**:有的支持 webhook、有的只能轮询——统一在生成适配器内部消化,对 agent 主流程只暴露 `generate/onProgress`。
- **产物大文件不过 server**:下载产物直传存储由 agent 内存中转,分镜级视频将来考虑流式管道(stream pipeline),避免内存峰值。
