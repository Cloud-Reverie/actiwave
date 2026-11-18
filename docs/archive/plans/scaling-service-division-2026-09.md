# 可扩展性与服务划分方案(2026-09-16)

> 承接 [architecture-review-2026-09.md](architecture-review-2026-09.md) 的 C 维度,用户要求单独深化「可扩展性 + 功能/服务划分」。
> **用户拍板:只出方案,不改代码。**任何阶段启动时再入 ADR。

---

## 0. 设计立场

**单体优先、按需拆分。** 拆服务只在四个判据至少命中两条时进行:

1. **独立伸缩**——该域的流量/资源曲线与其余部分显著不同;
2. **独立发布节奏**——改它需要不等别人;
3. **故障隔离**——它挂了不该拖垮别人(或反之);
4. **数据所有权冲突**——一张表两个写主、谁也管不住。

判据不满足就不拆——拆早了的代价(分布式事务、跨服务调试、部署复杂度)远大于单体模块化的代价。本方案的骨架是:**先把单体内的模块纪律做成"准服务化",让将来的拆分只是改部署单元,不是改代码。**

## 1. 现状边界盘点(实测,非印象)

### 1.1 进程版图(已合理,不用动)

```
Cloudflare → 宿主 nginx ┬─ /        → web(Next.js standalone,SSR)
                        └─ /api/*   → server(NestJS 单体)
agent(资产生成 worker,pg-boss 消费,共享 storage 卷)
builder(导出构建 worker,远程 HTTP 出站轮询,NAT 友好)
Postgres(业务表 + pg-boss 队列 + 心跳,一库三用)
```

四个进程的划分判据当时就是对的:web=渲染、server=请求响应、agent/builder=慢任务隔离。**这条边界保持。**

### 1.2 模块间耦合(实测 import 图)

| 调用方 | 依赖 | 方式 | 评价 |
|--------|------|------|------|
| auth → users | UsersService | Service 接口 | ✅ 规范 |
| admin → users | UsersRepository / toPublicUser | 直用 Repository | ⚠️ 同域内可容忍,见 §3.1 |
| assets → llm | LlmService / skills | Service 接口 | ✅ 规范 |
| projects → llm | LlmService | Service 接口 | ✅ 规范 |
| **publishing → projects** | **ProjectsRepository** | **跨域直用 Repository** | ⚠️ 唯一越界点,需收编 |

### 1.3 表归属(实测 db 符号引用)

- **一表一主基本成立**:users 域(users/user_roles/roles/casbin_rule)、创作域(c_projects/c_codex_entities/c_storyboard_maps/c_shots)、资产域(c_assets/c_asset_folders)、智能域(c_llm_* 五表)、导出域(c_export_jobs/c_project_versions)、监控(service_heartbeats)。
- **publishing/works 读了七张表**(projects/codex/maps/shots/assets/versions/export_jobs)——表面是越界,实质是**跨域读投影**:works 公开域天然要聚合「作品+内容+产物下载」。这不是坏味道,是 CQRS 雏形,应该**显式承认它的投影角色**,而不是假装它是普通模块。
- assets 读 c_projects/c_codex_entities(归属校验)属轻度越界读,可接受,写不能越。

### 1.4 packages 层(干净)

dsl/runtime-core 零框架依赖;queue/storage/llm/generation 全是适配器层(接口+实现可换)。架构三原则的「可插拔」在包层已兑现。

## 2. 目标版图:五个业务域 + 两条异步管线 + 一个横切运营面

```
┌─ 接入层 ─────────────────────────────────────────────
│  Cloudflare(缓存/WAF) → nginx → web(SSR)
├─ 应用层(现=server 单体内模块,拆分时=部署单元)─────────
│  ① identity  身份域:users/auth/roles/casbin
│  ② studio    创作域:projects/codex/graph/shots(创作者私有,写密集)
│  ③ assets    资产域:资产库/上传/文件夹(创作域的支撑域)
│  ④ intelligence 智能域:LLM 网关(providers/models/routes/skills/usage)
│  ⑤ publishing 发布消费域:works 公开读投影 + 版本快照(匿名流量,读密集)
├─ 异步管线(已是独立进程)───────────────────────────────
│  生成管线:server 入队 → agent 消费 → 产物落 storage → 状态回写
│  导出管线:server 入队 → builder 远程轮询 → 构建 → 产物回传
├─ 运营面(横切)────────────────────────────────────────
│  ops:admin(用户/角色/LLM 配置)+ monitor(心跳/指标/告警)
├─ 数据层 ─────────────────────────────────────────────
│  Postgres(一库,表按域分主)→ 对象存储(产物/资产)→ CDN
└──────────────────────────────────────────────────────
```

划域依据 = 数据所有权 + 流量特征:②③是创作者私有写密集(千人级),⑤是匿名公开读密集(希望万人级),④是被所有域调用的共享能力且花钱,①是全局信任根。**②和⑤的流量曲线差两个数量级,这是全案最重要的一条分界线。**

## 3. 演进路线:五阶段,每阶段独立可停

### 阶段 0 —— 现在就能做:单体内「准服务化」纪律(零新组件)

目的:让未来的拆分只是挪代码、改部署,不动逻辑。

1. **跨域只许走 Service 接口**:收编 publishing→ProjectsRepository 为只读投影接口(如 `ProjectsReadApi.assembleWorkProjection()`);admin→UsersRepository 同属 users 域内部,不算越界,但补齐注释声明域边界。
2. **一表一主入守则**:每张表标注唯一写主(§1.3 清单直接可用);跨域写一律走对方 Service,禁止跨域事务(现在 wizard 四表事务全在创作域内,合规)。
3. **publishing 显式定位为读投影**:它读七表不写别人表(只写自己的版本快照),这就是 CQRS 读侧——文档化即可,不用改代码结构。
4. **契约包按域分子路径**:`@actiwave/api` 现有 contract/{users,creator,works,assets,llm,...} 文件已按域分,拆服务时直接对应,无需动。
5. **配置/密钥按域分组**:env 命名加域前缀(`LLM_`/`STORAGE_`/`BUILDER_` 已有雏形),拆服务时按组切走。

工作量:基本是文档+纪律,约 0.5 天。**建议与复盘 P0 一起做。**

### 阶段 1 —— 多实例就绪(复盘 P0/P1 完成后):解锁水平扩容

目标:server 从 1 实例扩到 N 实例,应对消费端流量爬坡。

前置硬门槛(复盘已列,此处归位):
- **S3 兼容对象存储适配器**(storage 包接口已留,`STORAGE_BACKEND=s3` 目前直接抛错)——产物/资产上对象存储,本地卷退场;
- **Casbin 策略 watcher**(版本号轮询 reload,代码注释自认多实例需此);
- 复盘 P0 的 trace-id 与深度健康检查(N 实例后没有 trace-id 等于失明)。

附带动作:资产/产物 URL 换独立域名走 **CF 缓存**(playdata 里的图/视频是最大出流量,CDN 是性价比最高的一刀,阶段 1 就该做,不用等拆分)。

**触发信号**:单机 CPU/带宽持续 >60%,或消费端日活过千。

### 阶段 2 —— 读写分离:拆 publishing 为 consumer-api(第一个真拆分)

判据命中:独立伸缩(⑤读密集 vs ②写密集)+ 故障隔离(消费端被刷不该拖垮创作端)+ 发布节奏。

形态:
- **consumer-api**:只读服务,内容=现 publishing 域的 works 公开端点(playdata/works 列表/创作者主页),连**只读副本**(Postgres read replica),无写路径;
- 创作端 server 不动,写路径、发布快照、remix 全留主库;
- web 的 SSR 公开页改调 consumer-api(契约包不变,只是换个 base URL);
- 收益:公开读可独立扩 N 实例 + CDN,创作域从此不怕流量尖峰;故障时创作端照常工作,反之亦然。

**触发信号**:消费端流量 > 创作端 10 倍,或一次作品传播事件(被转发/上榜)就能预见的尖峰。预计这是第一个真正值得拆的域。

### 阶段 3 —— 智能网关独立:拆 intelligence 为 llm-gateway

判据命中:独立伸缩(LLM 调用量与页面流量无关)+ 独立发布(加渠道/调路由/改预算不该动主站)+ 故障隔离(渠道故障降级,不拖垮站点)。

形态:
- 独立服务统一收口:providers/models/routes/skills/usage/预算熔断/重试/failover;
- server 与 agent 都改走它的内部 API(现在是进程内 LlmService,换成 HTTP client,接口形状照抄);
- 顺带解决复盘 D2/D3(重试/failover/并发控制集中一处)。

**触发信号**:接入渠道 ≥3 个、或需要按用户/项目做配额计费、或 LLM 配置调整频率高到烦。现阶段两个渠道没必要。

### 阶段 4 —— 按域拆库(最后一步,可能永远不到)

先分 schema(每域一个 PG schema,权限隔离),再分库。pg-boss 届时迁 BullMQ+Redis——**Redis 的引入时机就是「需要 BullMQ 或需要缓存层」两者先到的那个**,在那之前无 Redis 是美德不是缺陷。

## 4. 候选拆分明细(判据对照表)

| 候选服务 | 独立伸缩 | 独立发布 | 故障隔离 | 数据冲突 | 结论 |
|----------|---------|---------|---------|---------|------|
| web(已拆) | ✅SSR 独立 | ✅ | ✅ | — | 已就位 |
| agent(已拆) | ✅GPU/出图慢任务 | ✅ | ✅ | ✅写自己的表 | 已就位 |
| builder(已拆) | ✅macOS 构建机 | ✅ | ✅ | ✅ | 已就位 |
| **publishing → consumer-api** | ✅读密集 vs 写密集 | ○ | ✅公开流量隔离 | ○只读投影 | **阶段 2 拆** |
| **llm → llm-gateway** | ✅调用量独立 | ✅渠道运营高频 | ✅渠道故障降级 | ○ | **阶段 3 拆** |
| identity | ○低频 | ○ | ○ | ○ | 不拆,留主单体 |
| studio/assets | ○创作者量级低 | ○ | ○ | ○ | 不拆,留主单体 |
| ops(admin/monitor) | ○ | ○ | ○(挂了不影响玩家) | ○ | 不拆;顶多将来禁公网、走内网 |

主单体最终剩下 identity + studio + assets + ops——这是合理的「核心单体」终态,创作者量级永远到不了需要拆它的程度。

## 5. 横向配套

- **契约**:`@actiwave/api` 单源策略不变;拆服务=契约包不变,只多一个部署单元引用它。OpenAPI 生成逻辑同理复用。
- **观测**:阶段 1 前必须有 trace-id(复盘 P0-B2);拆 consumer-api 后,跨服务链路就靠它串。
- **部署**:compose 撑到阶段 2 没问题;阶段 2 起 consumer-api 加进 compose 即可;**不引入 K8s**(单机到两三机的规模,compose + nginx 足够,K8s 是负资产)。
- **安全**:consumer-api 只读无鉴权面,公网暴露风险反而比主单体小;ops 面建议将来限内网/VPN。
- **成本**:每阶段都不引入新付费组件(对象存储除外,几分钱/GB),扩的是已有进程份数。

## 6. 明确不做

1. **不做微服务化**——本方案全程最多拆出 2 个新服务(consumer-api、llm-gateway),且各有明确触发信号,信号不到就不动。
2. **不引入 Redis/Kafka/ES**,直到 §3 阶段 4 的信号出现;pg-boss + Postgres 现在就是对的。
3. **不按技术层拆**(把 controller/service/repository 拆成不同服务是反模式,本方案的域全是业务域)。
4. **不动 dsl/runtime-core/adapter 包层边界**——三原则已兑现,拆分时它们是共享库,不是服务。

## 7. 与复盘报告的关系

复盘 P0(备份/日志/trace-id/异常过滤器/健康检查/限流/env 校验)是**运营安全底线**,与本方案正交且是所有阶段的前置;本方案阶段 0 的模块纪律建议并入 P0 批次一起做(都是零新组件的纪律活)。阶段 1 的 S3+Casbin watcher 即复盘的 C1/C2,排期在 P0/P1 之后、消费端放量之前。
