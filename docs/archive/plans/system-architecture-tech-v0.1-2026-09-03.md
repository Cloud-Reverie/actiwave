# 千幕 系统架构与技术选型 v0.1

> 2026-09-03 · 深化自 artifact/qianmu-architecture-v0.1.md(蓝图)与 mvp-plan-v0.1.md(MVP 计划)
> 状态:选型建议已定稿,标注「待拍板」处等用户确认。

## 一、决策上下文与硬约束

- 团队假设:**约 2 名全栈**(MVP 计划口径)——架构必须是模块化单体,不能上微服务。
- 首发市场假设:**国内**(站内内容模式,规避逐作版号)——需要 ICP 备案、内容审核、国内云与 CDN。待拍板 ①。
- MVP 形态:全 Web(Studio + 公共站);生成为长任务,第三方依赖(LLM、LibTV)。
- 不可妥协项:三层内容格式(设定集/分支图/分镜)自有且版本化;运行时一套三用(预览/站内/独立包);生成后端可插拔。

## 二、总体架构:模块化单体 + Monorepo

单个 `apps/server`(NestJS)承载全部平台服务,内部按模块划界(模块边界 = 未来拆服务的接缝);异步任务由独立 worker 进程消费(BullMQ);存储与 CDN 走 S3 兼容抽象。前端两应用:Studio(Vite SPA,重编辑器)与公共站(Next.js,目录/详情/播放,要 SEO)。

```mermaid
flowchart LR
  subgraph Edge[边缘层]
    NG[nginx / SLB · HTTPS]
  end
  subgraph Apps[应用层 · Docker Compose]
    WEB[apps/web · Next.js 公共站]
    STU[apps/studio · Vite SPA 创作端]
    API[apps/server · NestJS 模块化单体]
    WK[worker · BullMQ 消费者<br/>LLM调用/LibTV轮询/媒体处理]
  end
  subgraph Data[数据层]
    PG[(PostgreSQL)]
    RD[(Redis · 队列/缓存)]
    OSS[对象存储 OSS(S3 兼容抽象)]
    CDN[CDN]
  end
  EXT[外部:LLM API · LibTV · 内容审核 API]

  NG-->WEB & STU
  NG-->API
  API-->PG & RD & OSS
  WK-->RD
  WK-->PG & OSS
  WK-->EXT
  API-.任务入队.->RD
  OSS-->CDN
  WEB & STU-->CDN
```

开发环境:docker compose 起 Postgres + Redis + MinIO(S3 兼容本地对象存储),应用本机跑;生产:阿里云 ECS 上同拓扑(备案后挂 SLB + CDN)。

## 三、Monorepo 结构(pnpm + Turborepo)

```
qianmu/code/
  packages/
    dsl/            # zod 定义三层格式 schema + TS 类型 + 校验 + 迁移桩(唯一事实源)
    runtime-core/   # 图解释器 + 分镜状态机(纯逻辑,零 DOM 依赖,可单测)
    runtime-web/    # DOM/音视频渲染器实现 Renderer 接口
    runtime-react/  # React Hook 封装(Studio 预览与播放页共用)
    ui/             # 共享组件(shadcn/ui 基座)
    config/         # tsconfig/eslint/prettier 共享配置
  apps/
    server/         # NestJS 模块化单体
    studio/         # Vite + React SPA
    web/            # Next.js 公共站
  tools/            # 脚手架、数据迁移脚本
```

要点:`dsl` 是全仓枢纽——schema 一份定义,zod 推 TS 类型,导出 JSON Schema 供文档与运行时校验;`runtime-core` 不依赖任何前端框架,保证未来独立包(Electron/Capacitor)与测试的纯净。

## 四、服务端模块与数据模型

### 模块(apps/server/src/modules/)

| 模块 | 职责 | 关键依赖 |
|---|---|---|
| auth | 注册/登录、JWT 双令牌、密码 argon2id | users |
| users | 资料、角色( MVP 人人创作者) | — |
| projects | 项目 CRUD、剧本文档(卡/图/分镜)读写、版本快照 | dsl |
| assets | 上传(OSS 直传+签名回调)、入库、引用计数 | storage |
| generation | 生成任务:LLM 两阶段、LibTV 适配;进度事件(SSE) | queue、llm、libtv |
| publishing | 发布状态机、快照编译(内联卡+资产清单)、文本机审对接 | assets、moderation |
| play | 作品目录/详情、播放会话、云存档 | dsl、runtime 无关 |
| admin | 审核队列、下线、运营工具 | — |

### 数据模型(PostgreSQL,主键 UUIDv7)

- `users`(email 唯一、password_hash、role、status)
- `projects`(owner_id、title、status: draft/submitted/published/offline)
- `cards`(project_id、type: character/location/prop、data JSONB、version)
- `graphs`(project_id、data JSONB、version)——每项目一张主图(MVP)
- `scenes`(project_id、data JSONB、version)——一场一行,分镜拍在 data 内
- `assets`(owner_id、kind、storage_key、meta、provenance JSONB、license)
- `generation_jobs`(project_id、user_id、target{doc/beat}、provider、payload、status、cost、result_asset_ids、error)
- `works`(project_id、version、snapshot_ref、review_status、published_at)——发布快照不可变
- `play_saves`(user_id、work_id、slot、state JSONB)——场景边界快照

剧本用 JSONB 存整文档 + 版本快照表;协同时再评估 Yjs/CRDT,不提前引入。

## 五、运行时技术设计

- **runtime-core(纯逻辑)**:图解释器(变量/条件/端口路由/存档序列化)+ 分镜状态机(拍级推进、事件驱动、随机数带 seed 存档保证确定性回放)。输入 = 发布 Bundle,输出 = 渲染指令流与状态快照。黄金剧本自动化回放测试在这里做。
- **runtime-web(渲染)**:实现 Renderer 接口——DOM/CSS 背景与立绘层、`<video>/<audio>` 媒体层(相邻拍预加载)、字幕与选择 UI;转场用 CSS/WAAPI;不引游戏引擎,确需粒子/复杂特效时局部上 PixiJS。
- **runtime-react**:`<QianmuPlayer bundle onLoad>` 一枚组件 + 受控 API,Studio 预览与播放页同源。
- 独立包形态(R3):Electron/Capacitor 壳 + 同一套包,本地存档与商店成就走壳桥接层。

## 六、技术选型总表

| 领域 | 选型 | 理由 | 备选 |
|---|---|---|---|
| 语言/运行时 | TypeScript 5.x strict / Node 22 LTS | 全栈同语言,DSL 类型共享 | — |
| Monorepo | pnpm workspace + Turborepo | 任务编排与缓存成熟 | Nx |
| 后端框架 | NestJS(Fastify adapter) | 模块化单体的结构化利器,DI 利于划界 | Fastify 裸写(结构自律要求高) |
| ORM | Drizzle ORM | TS-first、JSONB 友好、无二进制引擎、迁移即 SQL | Prisma(更成熟,引擎重) |
| 数据库 | PostgreSQL 16 | 关系 + JSONB + FTS 一库全包 | — |
| 队列/任务 | BullMQ(Redis) | 长任务、进度、重试、速率控制,TS 原生 | RabbitMQ(运维重) |
| 缓存 | Redis 7 | 队列 + 会话/限流复用 | — |
| 对象存储 | S3 兼容抽象(aws-sdk v3),生产阿里云 OSS | 一套代码,本地 MinIO/海外 R2 可换 | — |
| CDN/边缘 | 阿里云 CDN + SLB | 国内首发假设 | 腾讯云同级 |
| Studio | Vite + React 19 SPA | 重编辑器应用,无需 SEO | — |
| 公共站 | Next.js 15(App Router) | 目录/详情要 SEO 与 SSR;播放页 CSR 嵌运行时 | — |
| 编辑器关键库 | @xyflow/react(分支图画布)、zustand(编辑态)、react-hook-form + zod(表单) | 生态成熟,且 zod 与 dsl 同源 | 自绘画布(后置) |
| UI | TailwindCSS v4 + shadcn/ui | 两端复用,迭代快 | — |
| schema | zod v4 为源,导出 JSON Schema | 类型/校验/文档一体 | 反向(JSON Schema 为源) |
| LLM 接入 | OpenAI 兼容 SDK + baseURL(DeepSeek/GLM) | 换模型零成本,适配器隔离 | 各家原生 SDK |
| LibTV 接入 | 自研 REST 适配器(已源码调研) | 纯 HTTP,无 SDK 依赖 | — |
| 媒体处理 | ffmpeg(worker 内,spawn 封装) | 转码/封面/探针;完整管线 R1 再上 | — |
| 审核文本 | 阿里云内容安全(文本) | 国内合规最短路径 | 腾讯天御 |
| 认证 | JWT RS256(access 15m + refresh 轮换 httpOnly cookie)、argon2id | 无状态起步,后加 OAuth(微信/Google/Steam) | 服务端 session |
| 日志/监控 | pino + Loki(或阿里云 SLS)+ Sentry | 小团队可负担 | — |
| 测试 | Vitest(单元/回放)+ supertest(API)+ Playwright(E2E) | runtime-core 是命脉,自动化回放必做 | — |
| CI/CD | GitHub Actions → 构建镜像 → SSH 部署脚本 | 两台机器够用;K8s 后置 | — |
| 部署 | 阿里云 ECS,Docker Compose | 团队规模匹配;已有阿里云经验 | — |

## 七、关键架构决策(ADR 摘要)

1. **模块化单体,不做微服务**:2 人团队,以 NestJS 模块为未来服务边界;队列 worker 先行分离(生成/媒体是天然异步域)。
2. **TS 全栈 + zod 单源 schema**:DSL 格式定义一次,类型、校验、文档三用。
3. **runtime-core 零框架依赖**:保测试确定性与三端复用;渲染只是它的一个实现。
4. **剧本 = Postgres JSONB 文档 + 版本快照**:不引文档库;协作(CRDT)后置且有升级路径。
5. **BullMQ 而非消息中间件**:规模到不了 Kafka 的门槛,省运维。
6. **存储 S3 抽象 + 可换云**:合同与成本风险对冲。
7. **双前端(Next.js 公共站 + Vite Studio)**:SEO 与重编辑器诉求不同,monorepo 内共存代价低。
8. **生成层 Provider 接口先行,LibTV 仅为适配器 #1**:商业条款变化不伤架构(承接 LibTV 调研三风险)。

## 八、安全与合规基线

- 全站 HTTPS;上传走 OSS 预签名直传 + 回调校验(magic bytes + ffmpeg probe + 大小上限)。
- 登录与生成接口限流;生成成本逐任务计量记账。
- 发布链路挂文本机审;LLM 输出与用户输入双向过审;AI 生成内容显式标识字段随快照存储。
- 密码 argon2id;JWT 私钥托管在环境密钥,不入库。

## 九、待拍板项

1. **首发国内(阿里云 + 备案 + 国内审核)** —— 影响 CDN/审核/LLM 选型。若首发海外,本表需局部替换。
2. **Drizzle vs Prisma** —— 推荐 Drizzle,若团队更熟 Prisma 则替换,架构不变。
3. **公共站 Next.js + Studio Vite 双前端** —— 若想减一个框架,可全并到 Next.js,代价是 Studio 构建变重。
4. 剧本存储 JSONB 单文档方案接受(协作需求出现时再升级)。
