# 架构复盘报告(2026-09-16)

> 触发:用户要求整体复盘,重点考察上线后的**运营能力、可观测性、可扩展性、容错性**。
> 方法:三路并行代码勘察(架构部署/可观测性/扩展容错),关键结论已对照源码核实。
> **用户拍板:只出报告,改进项不立项、逐个点名再做。**本文件为评估与路线图,不构成 ADR;任何一项实施时再入 `code/docs/decisions.md`。

---

## 一、现状画像(已核实)

- **拓扑**:模块化单体 `server`(NestJS+Fastify,:3001)+ 两个 worker(`agent` 资产生成 / `builder` 导出构建,后者常驻本机、远程 HTTP 出站轮询)+ `web`(Next.js standalone,:3002,一站三区)。单机 docker-compose + 宿主 nginx + Cloudflare 前置。
- **数据面**:Postgres 一库三用——业务表 18 张 + pg-boss 队列 + `service_heartbeats` 心跳;**无 Redis/独立缓存**。
- **流量形态**:LLM 调用=请求内 SSE 同步流式(nginx 180s、CF free ~100s 上限);资产生成/导出构建=队列异步;产物落本地共享卷 `storage`(server/agent 同挂载)。
- **对外**:契约单源 `@actiwave/api`(drizzle-zod 派生),OpenAPI 文档由契约自动生成;认证 JWT + Casbin 动态 RBAC(策略入库)。

架构三原则(内容模型自有/一套运行时两壳/生成后端可插拔)在代码中贯彻良好,未发现需要推翻的结构性问题。**本次复盘结论:骨架健康,缺的是运营期的"仪表盘与安全带"。**

## 二、做得好的(继续保持)

1. **队列层容错成熟**:pg-boss + 30s 心跳 + 僵尸任务清理(`STALE_JOB_MS`)+ 终态幂等自愈;导出以业务行 id 当 boss job id,崩溃恢复/重复投递天然安全(P-53 教训已内化)。
2. **LLM 成本有账本**:`c_llm_usage` 流水表(token+估算成本,按用户/项目索引);渠道 apiKey 经 APP_SECRET 派生 AES-256-GCM 加密落库,接口只回掩码。
3. **监控面板已有可用雏形**(ADR-036):四服务实例卡片、web 内网探活、心跳 90s 判离线,admin `/admin/monitor` 在产。
4. **契约零漂移 + 文档自动化**:OpenAPI 从契约对象生成,漂移测试守护;工程知识版本化(pitfalls/decisions 进 git)执行到位。
5. **基础工程习惯扎实**:wizard 四表事务、发布快照 append-only、casbin 默认拒绝、生产密钥集中 `/opt/actiwave/.env`。

## 三、差距清单

> 格式:问题 / 现状证据 / 风险 / 建议方向。优先级见第四节路线图。

### A. 运营能力

| # | 问题 | 现状证据 | 风险 | 建议方向 |
|---|------|----------|------|----------|
| A1 | **无数据库备份机制** | `scripts/` 只有 deploy/run,无 pg_dump;单机单库 | 磁盘事故(P-48 已发生过一次 postgres PANIC)即数据全损,**全场最高风险** | cron pg_dump 每日 + 异地/对象存储保留 N 天;deploy.sh 前自动备一份 |
| A2 | LLM 成本黑洞 | agent 侧图片/视频生成零 `cLlmUsage` 引用;`generateStructured` 旁路不记 usage;admin 页注释"预算熔断待接入" | 按次计费的图/视频恰恰是成本大头,账本算不全;无预算闸门 | usage 记录下沉到 provider 调用出口统一打点;按用户/项目日预算熔断 |
| A3 | 无审计日志 | 全仓 grep `audit` 零命中;admin 改用户/角色/LLM 渠道无留痕 | 误操作/入侵无法回溯 | `admin_audit_log` 轻表(actor/action/target/payload 摘要) |
| A4 | 监控无历史趋势 | 心跳表容量恒定、指标实时计算不落库 | 出故障时没有事前曲线,无法区分渐变恶化与突变 | 快照定时落时序表(或后期接 Prometheus),至少保留 7 天 |

### B. 可观测性(当前最薄弱维度)

| # | 问题 | 现状证据 | 风险 | 建议方向 |
|---|------|----------|------|----------|
| B1 | 无日志框架 | 全仓裸 `console.*`;NestFactory 未配 logger;无 pino/winston 依赖 | 非 JSON、无级别、无持久化;容器日志随 `docker logs` 即抛 | pino + nestjs-pino 统一 server/agent/builder,JSON 输出,compose 侧配日志轮转 |
| B2 | 无请求日志、无 trace-id | grep 拦截器/中间件零业务命中;无任何链路标识 | 线上排查全靠猜;wizard SSE 三段 skill 链路出问题无从定位 | 全局拦截器记 method/path/status/耗时;AsyncLocalStorage 贯穿 request-id,日志全带 |
| B3 | 无全局异常过滤器 | grep `APP_FILTER` 零命中;5xx 走 Nest 默认格式 | 错误响应格式不统一;5xx 无结构化留痕、无告警出口 | `APP_FILTER` 统一 `{message, issues?}` + 5xx 打点(接 B5 告警) |
| B4 | 健康检查太浅 | `/api/health` 仅返回进程存活;compose 仅 postgres 有 healthcheck | deploy 后 curl 绿≠能服务(DB 挂了照绿) | health 加深探针(DB select 1 / queue / storage 写探针);server/agent/web 补 docker healthcheck |
| B5 | 无外部告警 | 无 Sentry/webhook;"告警"实际是 `console.warn`(builder.controller.ts:178) | 故障发现靠用户报 | 轻量 webhook(企业微信/飞书/Server酱)接 B3 5xx 打点与监控离线判定;Sentry 可后置 |

### C. 可扩展性

| # | 问题 | 现状证据 | 风险 | 建议方向 |
|---|------|----------|------|----------|
| C1 | **本地磁盘存储是唯一实现** | `createStorage` 只有 local,`STORAGE_BACKEND=s3` 直接抛"预留未接入" | 多机部署硬阻塞;磁盘即单点(与 A1 叠加) | `packages/storage` 补 S3 兼容适配器(接口已在),产物同步上对象存储 |
| C2 | Casbin 进程内 enforcer | `casbin.service.ts` 头注自认"多实例需 watcher" | 多实例策略漂移 | 版本号轮询 reload 或 watcher;多实例前必做 |
| C3 | 监控假设同宿主 | `SERVICE_INSTANCE` 单值,monitor 以"三服务同宿主"为真值 | 多实例后监控投影失真 | 实例身份维度化(心跳表已有实例行,扩展即可) |
| C4 | 导出单活跃任务靠应用层检查 | 每项目一个进行中任务=409 前置检查,无 DB 约束 | 并发双发起存在竞态窗口 | 部分唯一索引 `WHERE status IN ('pending','running')` 兜底 |

**扩展友好面(如实记录)**:pg-boss 队列状态在 Postgres 天然共享;无 websocket(SSE 无跨实例状态);agent/builder 无内存会话可水平扩;builder 远程轮询模式天然 NAT 友好。**结论:一库一栈撑到数百创作者无压力,C1/C2 是多实例化的唯二硬门槛。**

### D. 容错性

| # | 问题 | 现状证据 | 风险 | 建议方向 |
|---|------|----------|------|----------|
| D1 | **登录/注册零防爆破** | 无 throttler/自研限流;auth 只有查重+argon2 校验,无失败计数 | 公网暴露面被爆破/撞库只是时间问题 | nginx `limit_req` 先行兜底 + 登录端点应用层失败计数锁定 |
| D2 | LLM 无重试无 failover | 路由只取 `limit(1)` 一条 enabled;wizard SSE 断连即全败重来(设计如此,注释明写) | 主渠道抖动=功能不可用;长链路一断全丢 | 瞬断错误指数退避重试(至多 2 次);路由表加 fallback 链(主→备) |
| D3 | 无并发控制 | server/agent 无 semaphore/p-limit,LLM 并发取决于前端触发量 | 突发流量打爆渠道配额/本机资源 | 队列侧 p-limit(agent)、SSE 侧信号量(server) |
| D4 | env 无 schema 校验 | 仅 JWT_SECRET fail-fast;DATABASE_URL 缺失等运行时才炸 | 部署配置错误发现晚 | zod 校验 env,启动即报缺项(现成栈,零新依赖) |
| D5 | 前端零错误边界、零 toast | 无 error.tsx/ErrorBoundary;失败提示=各页面行内 formError;TanStack Query `retry:false` | 局部渲染异常白整页;瞬断无自愈 | app/error.tsx + global-error.tsx;轻量 toast;GET 查询 retry 1~2 次 |
| D6 | 超时链错位 | CF free ~100s < nginx 180s < LLM 300s | wizard 长任务必然被 CF 掐(靠 SSE 心跳续命,属侥幸) |  wizard 任务化(入队+轮询)或压缩 LLM 超时至 <100s 并明示上限 |

## 四、改进路线图(供点名,预估工作量按单人含验证)

### P0 —— 上线刚需(合计约 1.5~2 天)
| 项 | 内容 | 预估 |
|----|------|------|
| A1 | pg_dump cron + 保留策略 + deploy 前快照 | 0.5 天 |
| B1+B2 | pino 统一三进程 + 请求日志 + request-id 贯穿 | 0.5~1 天 |
| B3 | 全局异常过滤器统一错误格式 + 5xx 打点 | 0.25 天 |
| B4 | health 深探针 + 三容器 healthcheck | 0.25 天 |
| D1 | nginx limit_req + 登录失败计数 | 0.25 天 |
| D4 | env zod 校验 | 0.25 天 |

### P1 —— 运营早期(各 0.5~1 天)
A2 usage 打点下沉+预算熔断;A3 审计表;B5 webhook 告警;D2 LLM 重试/fallback;D5 前端错误边界+toast;D6 超时链对齐(wizard 任务化较大,单列)。

### P2 —— 扩容前夜
C1 S3 适配器;C2 Casbin watcher;C3 监控多实例化;C4 唯一索引;A4 指标时序化。

## 五、一句话总结

**骨架(队列容错/契约单源/监控雏形/密钥管理)是健康的,上线后最先咬人的是 A1 无备份、B 系可观测性缺失、D1 零防爆破**——P0 六项补齐后,这套单体架构足以支撑到需要多实例的那天(P2 两项届时再做不迟)。
