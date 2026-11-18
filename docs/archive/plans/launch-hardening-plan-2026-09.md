# 上线必改六项 · 实施方案 v2(2026-09-16)

> 范围:架构复盘([architecture-review-2026-09.md](architecture-review-2026-09.md))判定的上线必改六项 + 用户六条反馈修订。
> 状态:**方案待拍板,未实施**。实施时入 ADR-041「上线前加固」。
> 现状已核实:users.status 为 pgEnum(元组单源 `USER_STATUS_VALUES`,现 active/banned);dev web 经 rewrites 代理 /api、prod 经 nginx 反代——**两端浏览器视角均同源**;`app.enableCors()` 当前默认全放;`c_llm_models` 只有 token 单价;agent 直连 DB。

## v2 修订摘要(用户反馈落点)

1. 备份降级为**只保留 1 天**(上线后再走规范流程);
2. 锁定改为 **users.status 账号特殊状态**(`locked`),admin 可解锁,不再建独立表;
3. 明确**日志消费端**:一期=服务器 docker json-file + SSH grep,不建日志系统;
4. 深度检查信息**人看的入口放服务监控页**(/admin/monitor 新增依赖探针区);
5. 预算改为**可扩展配额模型**(daily/weekly/monthly 周期枚举 + platform/tier/user 三级作用域,预留会员体系);
6. 新增第 7 项:**CORS 收紧为 allowlist(dev/prod 分环境)+ API 签名评估**(结论:一期不加全站签名,仅 BUILDER_TOKEN 改时序安全比较)。

---

## 总览

| # | 事项 | 改动面 | 预估 |
|---|------|-----------|------|
| 1 | 数据库备份(简版,保留 1 天) | scripts + cron | 0.25 天 |
| 2 | 登录防爆破 + nginx 限流(锁定=账号状态) | nginx + db 迁移 + auth + admin 页 | 0.5 天 |
| 3 | 日志框架 + trace-id + 全局异常过滤器 | 三进程 + compose | 1 天 |
| 4 | 深度健康检查(展示并入服务监控)+ env zod 校验 | health + monitor + config | 0.25 天 |
| 5 | 成本闸门:usage 补齐 + 可扩展配额 + 并发控制 | db 迁移 + quota 模块 + admin 页 | 1~1.5 天 |
| 6 | 改密码(自助 + admin 重置) | 契约 + users/admin + /account | 0.5 天 |
| 7 | CORS 分环境 allowlist + builder 令牌时序安全比较 | app.setup + builder controller | 0.25 天 |

合计约 **4~4.5 天**,建议顺序 1→4→2→3→7→5→6。迁移共 3 个:①users 状态枚举加 `locked` + 登录失败计数两列;②`c_llm_models` 加按次价列;③`c_llm_budgets` 配额表(注意 P-42:journal `when` 严格递增)。

---

## 1. 数据库备份(简版)

- `code/scripts/backup.sh`:每日 03:30 `docker compose exec -T postgres pg_dump | gzip > /opt/actiwave/backups/db-latest.sql.gz`——**固定文件名,永远只有 1 份**( `-mtime` 清理都省了);`deploy.sh` migrate 前另存 `db-predeploy.sql.gz`(同样只留 1 份)。
- 不做:storage 卷备份、异地副本、14 天滚动——**真实上线后再走规范流程**(届时一并上对象存储,与服务划分方案阶段 1 的 S3 合并)。
- 保留一个动作:上线前做**一次恢复演练**(本地空库导入验证),这是流程正确性的最低验证,与保留份数无关。
- cron:`/etc/cron.d/actiwave-backup` 一行。

## 2. 登录防爆破 + 限流(锁定=账号状态)

**nginx 层**(不变):
- 限流键用 `CF-Connecting-IP`(map 兜底 `$remote_addr`);`limit_req_zone` auth 10r/m / api 30r/s;`location = /api/auth/login|register` 挂 `burst=5 nodelay`,超限 429。

**应用层(按反馈改为账号状态)**:
- 迁移①:`USER_STATUS_VALUES` 加 `"locked"`(元组单源,pgEnum ALTER TYPE ADD VALUE);users 表加 `login_failures int notNull default 0`、`locked_until timestamptz`。
- login 流程:先查状态——`locked` 且 `locked_until > now` → 429「账号因多次失败已锁定,请稍后再试或联系管理员」;verify 失败 → `login_failures+1`,≥5 次 → `status='locked'` + `locked_until=now+15min`(记 warn 日志);成功 → 清零计数。
- **懒自动解锁**:`locked` 但 `locked_until <= now` 的用户,登录时自动恢复 active 并清零——防止恶意者故意锁死他人账号的 DoS,同时 admin 可随时提前解锁。
- admin:`POST /api/admin/users/:id/unlock`(置 active、清计数/锁定期);`/admin/users` 列表 status 徽标加「已锁定」色 + 行操作「解锁」按钮。管理端从锁定列表点进去能看清 failures/lockedUntil(运营判断是爆破还是用户自己忘密码)。
- PublicUser 契约 status 枚举随之加 `locked`(zod 从同一元组派生,自动)。

## 3. 日志框架 + trace-id + 全局异常过滤器

**方案主体不变**(pino + nestjs-pino;request-id 尊重入站 `x-request-id` 并回写;APP_FILTER 统一 `{message, issues?}`,未知异常 500 + error 级堆栈,body 脱敏;agent/builder 裸 pino;compose 三服务 json-file 50m×3 轮转)。

**日志消费端(回答"在哪看")——一期明确不建日志系统**:
- **落点**:容器 stdout → docker json-file 驱动,各服务最多 150MB(50m×3),轮转即丢弃,够覆盖近期排查;
- **消费方式**:运维 SSH 上服务器 `docker compose -f docker/docker-compose.prod.yml logs -f server`(跟流)/ `logs server | grep '"reqId":"xxx"'`(按请求链路)/ `logs server 2>&1 | grep '"level":50'`(拉 5xx);这四五行排查命令写进 `memory/environment.md`(运维手册属环境事实);
- **升级路径**(都不在本期):P1=5xx webhook 告警(B5);多实例/检索需求出现时=Loki 单容器(compose 加一个服务,grok 无关,pino 直写 JSON 最亲和),**否决 ELK/自建 Kafka 管道**——日活千级时 SSH grep 就是最快路径,建系统反而慢。
- 验证同前:wizard 全链路按同一 reqId grep 出三段 skill;人为 500 看过滤器格式。

## 4. 深度健康检查(展示并入服务监控)+ env 校验

- `GET /api/health` 保持轻探活(CF/nginx 用,不动);新增 `GET /api/health/deep`(Public):并行 DB `select 1`、pg-boss schema 探测、storage 写探针,各返 `{ok, latencyMs}`,任一 fail 整体 503。
- **信息展示(按反馈)**:机器面=deploy.sh 的部署后检查升级为 curl `/api/health/deep`;**人看的入口放服务监控页**——`/admin/monitor` 在四服务卡片下新增「依赖探针」区块(DB/队列/存储三行,ok 徽标+耗时),复用页面既有 1 分钟轮询;`MonitorService` 快照聚合 deep probe 结果(服务内直调探针函数,不走自 HTTP)。
- env zod 校验不变:全量 env 一次 safeParse,缺项一次性报全;开发默认值保留;agent/builder `requiredEnv()` 共享同一 helper。
- compose:server healthcheck 指 `/api/health`,web `curl -f localhost:3002`;agent 用脚本查心跳表 90s 内有无本实例行。

## 5. 成本闸门:可扩展配额模型(重构设计)

**设计目标(按反馈)**:周期可扩展(日/周/月,未来任加)、主体可扩展(平台/会员档/单用户),会员体系上线时**只加配置行,不改检查代码**。

**数据模型(迁移③:新表 `c_llm_budgets`)**:
```
scope      enum('platform','tier','user')   -- 三级作用域
scopeKey   text null     -- platform=null;tier=档位名(如 'free','pro');user=用户id
period     enum('daily','weekly','monthly') -- 自然日历对齐(周一/月初)
limitMilli int           -- 毫元额度
enabled    boolean default true
unique(scope, scopeKey, period)
```
- **求值顺序**:user 覆盖 > tier 默认 > platform 兜底;同一主体可同时挂多个周期窗口(日 5 元 + 周 20 元并存),**任一窗口超限即拒**,错误文案指明「今日/本周额度已用完」。
- **会员适配路径**:会员体系立项时,users 加 `tier` 字段(或从角色映射),quota 查询自然带出 tier 行;不同档位=不同 `scopeKey` 的行;运营特批=插一行 user 覆盖。**quota 检查代码零改动**。
- **一期落地**:只 seed `platform/daily` 与 `user/daily` 两行(值来自 env 默认,平台 50 元/日、单用户 5 元/日),枚举与查值逻辑一次到位;admin 编辑页(P1)再做。

**检查点(集中一个服务)**:
- 新建 `QuotaService.assertAllowed(userId)`:`date_trunc` 对齐各周期窗口,sum 当窗 `c_llm_usage.costMilli` 对比;结果缓存 60s(防高并发绕过)。
- 两个执行前入口:LlmService(runSkillOnce/SSE generate)与 server 入队 asset.generate 前;超平台 → 503、超个人/tier → 403,文案带窗口名。

**usage 补齐 + 并发控制(不变)**:
- `c_llm_models` 加 `price_per_call_milli`(迁移②);agent 图/视频生成成功后按成功槽位直插 `c_llm_usage`(costMilli=次数×按次价);server `generateStructured` 旁路补记。
- 并发:pg-boss `teamSize`(图 2/视频 1);server SSE 进程内信号量 max 4。
- admin /admin/llm/usage 顶部加启用窗口消耗进度条(平台当日 + 当查用户当日)。

## 6. 改密码(不变)

- `POST /api/users/me/password`(verify 旧密码→改 hash;规则照搬 RegisterSchema);admin `POST /api/admin/users/:id/password` 重置;/account 加改密卡片、admin 用户行加重置操作(操作后 console 审计日志,P1 审计表前兜底)。
- 一期不做全 token 失效(取舍入 ADR-041:旧 token ≤7 天自然过期)。

## 7. 跨域与 API 签名(新增)

**CORS 分环境收紧**:
- 现状 `app.enableCors()` 默认全放;而 dev(rewrites)与 prod(nginx)实际都是同源——CORS 理论上可以完全关死,收紧的唯一意义是防「别人网页借用户浏览器跨域调我们的 API」。
- 改法:env `CORS_ORIGINS` 逗号分隔 allowlist(dev 默认 `http://localhost:3002`,prod 默认 `https://actiwave.ai`);`enableCors({ origin: allowlist, credentials: false })`(用 Authorization 头不用 cookie,credentials 恒 false);allowlist 为空则不注册 CORS。契约测试补一条:无 Origin/同源请求不受影响。

**API 签名评估(结论:一期不加)**:
- 公开读端点(works/playdata):内容本就公开,签名无意义;
- 登录/注册:限流(nginx)+失败锁定已覆盖爆破面,签名不增加实质防御;
- 业务端点:JWT 即身份凭证,HMAC 请求签名解决的问题(防重放/防篡改)在 TLS+JWT+幂等设计下边际收益≈0,却让所有客户端复杂化;
- **唯一有真实价值的签名场景是 builder 通道**(静态 token 长期有效、可传 2GB 产物):一期先把 `BUILDER_TOKEN` 的字符串 `===` 比较换成 `crypto.timingSafeEqual`(防时序侧信道,一行);HMAC+时间戳防重放列 P1 可选(builder 有 CF 之外的明文 IP 入口,值得做但非上线必须);
- 将来防机器人更强手段是 Cloudflare Turnstile(登录表单人机校验),留待首发区域/合规拍板后与邮箱验证一起立项。

---

## 落地工程事项

- 迁移 3 个(见总览);ADR-041 合记六+1 项;env 新增:`LOG_LEVEL`、`CORS_ORIGINS`、配额 seed 默认值(`LLM_PLATFORM_DAILY_MILLI`/`LLM_USER_DAILY_MILLI`)。
- 部署一次窗口完成;验证清单:备份恢复演练、连续 6 次错密→锁定→admin 解锁、wizard reqId 链路 grep、停 postgres→deep 503+监控页红点、预算压 1 毫元熔断文案、改密/admin 重置、CORS 跨域请求被拒。
- 非代码门槛(不在本方案):用户协议/隐私政策、内容审核流程、首发区域假设。

## 不做(一期)

规范备份(14 天/异地/卷备份)、日志系统(Loki/webhook)、审计表、全 token 失效、全站 API 签名、Turnstile、邮箱/手机验证——分别归入上线后 P1 或专项立项。
