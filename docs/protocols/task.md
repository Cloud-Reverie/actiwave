# 生成与导出执行协议

ADR-042，W2。受理与实际计费调用分离，队列只携带业务 id，业务状态始终在 Postgres。

## 数据与事务

`c_assets` 保留面向用户的资产视图。`c_generation_executions` 一行代表一次实际可能计费的调用，主键即稳定 operationId；图片图组按槽位建行，明确失败后的新调用增加 attempt，视频查询和产物转存沿用原行。结果不明的调用禁止直接重试提交；用户核对后通过明确的重新生成动作创建新任务。

新资产、执行记录和 pg-boss job 在同一事务中写入，异常或非预期 null 全部回滚。重试的状态变化和入队也在同一事务。生成任务入队统一走 `@actiwave/db/jobs` 的 `dispatchGeneration`：同一事务把 job id 记到该资产全部在途执行的 `queue_job_id` 上。视频轮询的自我再投递先把下一条 job id 随执行记录写入，再入队。

批量生成（`POST /board/batch`，ADR-054，分镜改版第 2A 期起按画布板，「画面与视频」使用）把至多 200 拍放进同一个事务。先逐拍按单拍生成的同一套生成前检查归类，`preview` 只返回汇总（分类、每拍估价、今日剩余额度；做视频点数不够时另给 `cheaper`，即够做完整批的模型和分辨率里最好的一档）；请求可带 `frameModel` / `videoModel`，只对这一批有效，不改各拍的设置。回答之后受理：首帧口空着的拍先建归属于这一拍的 AI 图片节点接到首帧口，首尾帧和参考图二选一的答案写进拍上，这些画布板改动和资产、执行记录、预算预留、job 在同一事务里，任何一拍预算不足或分镜刚被改过整批回滚。`idempotencyKey` 写进各资产的 `provenance.batchKey`（每个节点这一批出的是一轮），事务内先取咨询锁再复查，重复提交返回首次结果。`@actiwave/db/jobs` 的 queueTransaction 绑定当前 Drizzle 事务，不能使用全局连接池代替。

worker 通过条件 UPDATE 获取 leaseToken/leaseExpiresAt。状态和资产投影写入按 asset→execution 的顺序加锁，并检查 token、租约有效期和执行阶段；终态清空租约，不允许迟到 worker 覆盖。providerId/modelId 外键阻止物理删除已引用渠道，禁用仍允许已有任务续查。context 保存提交时的渠道类型、地址、模型和价格快照，不存明文密钥。

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: 领取租约
  running --> calling: 请求前持久化
  calling --> submitted: 视频渠道任务 ID
  calling --> materializing: 图片产物地址
  submitted --> materializing: 视频查询成功
  materializing --> succeeded: 文件与校验通过
  running --> queued: 租约过期且未发请求
  calling --> needs_reconciliation: 请求结果不明
  submitted --> failed: 明确失败或本轮等待超时
  materializing --> needs_reconciliation: 产物地址失效
```

## 恢复与费用身份

扫描器在 agent 中每 10 秒运行，单次最多处理 100 项。重复扫描通过行锁和 nextDispatchAt 避免重复受理；状态转换和重新派发同事务，派发失败即回滚。队列投递重复时仍需条件领取，不能靠 pg-boss 的投递次数推断是否已收费。

补投前先查执行记录上 `queue_job_id` 对应的任务（P-114）：

| 任务状态 | 执行没有租约（等待派发） | 执行租约已过期（worker 失联） |
|---|---|---|
| created / retry（排队中） | 只把 nextDispatchAt 续期 30 秒，不补投 | 回到可领取状态，交给排队中的任务，不补投 |
| active（已被 worker 取走） | 只续期：图组槽位多于并发数时在进程里排队 | 回到可领取状态并补投：active 的那条多半在崩溃的进程手里 |
| 已结束、查不到或没有记录 | 补投 | 回到可领取状态并补投 |

补投的新 job id 记到同一资产全部在途执行上，同组其他槽位随后只续期。进程被强杀时 pg-boss 任务停在 active，没领取的执行要等任务 15 分钟过期后才补投；同组有槽位租约过期会先触发整个资产的补投。优雅退出时 pg-boss 把在途任务标成 failed，不受影响。

- 已提交视频只 query，保留原任务 ID 和渠道上下文。写入渠道响应后优先保存任务 ID；后续轮询入队失败由持久化扫描恢复，不因队列异常丢弃已知渠道身份。
- `calling` 失联且没有渠道任务/结果，不自动重提，进入 needs_reconciliation，资产视图为 failed + requiresReconciliation，界面显示待核对并禁用直接重试。
- 已收到产物只重试转存。写盘前保存 key、大小和 SHA-256；写盘后终态落库前崩溃时验证已有文件，不依赖临时 URL 仍有效。地址过期或持续 24 小时无法转存转入待核对。
- 成功调用以 operationId 唯一写 usage；图组部分成功逐槽位记账，下载或写盘失败不能抹掉已经发生的费用。价格按执行上下文，不按模型名临时查第一条。缺价格仍沿用旧估算行为，拒绝缺价/预算预占/对账属于 W3，W2 不代表预算闭环已经完成。

## 导出与 builder

`c_export_jobs_one_active` 部分唯一索引约束每项目一个 pending/running；受理事务锁项目行并原子入队。创建端不擅自把旧任务改成 failed，过期任务由恢复器沿用原业务 id 再派发。

远程与本地 builder 都使用同一租约函数。远程领取、bundle/status 查询、心跳和交付必须携带 leaseToken；老版本 builder 不携带租约会被拒绝，需要与 server 同批升级。产物写入独立交付 key，重复成功回执返回已提交的同一结果，failed 不能覆盖 done。上传响应丢失先查询 status；无法确认交付时保留本地产物，不发送伪造的构建失败结果。

bundle 标题来自指定发布快照，不读取当前草稿标题。流式上传下载、manifest 引用迁移、异地备份还分别属于 W5–W7。

## 时间配置

| 配置 | 当前值 |
|---|---:|
| 生成租约 | 180 秒 |
| 导出租约 | 120 秒 |
| 生成心跳 / 恢复扫描 | 10 秒 |
| builder 心跳 | 30 秒 |
| 恢复投递宽限 | 30 秒 |
| pg-boss job 过期 | 900 秒 |
| pg-boss stop timeout | 30,000 毫秒 |
| server/agent 容器停机宽限 | 60 秒 |

生成 provider 的长调用靠心跳续租，不能让其超时和租约默认值彼此独立。停止接收新任务并尽量排空在途调用后才升级；强制结束的 calling 可能需要核对。

## 升级演练与发布门槛

本工作包新增 0021/0022 两个迁移。0019/0020 是已有手写迁移，旧 Drizzle snapshot 没覆盖，生成 0021 时已去除重复 DDL，并保留完整的新 snapshot，后续生成不得重复创建预算表或 locked 枚举。

升级前停止相关写入口和旧 worker/builder 领取，保存数据库备份与在途任务清单：

```sql
SELECT project_id, array_agg(id), count(*)
FROM c_export_jobs WHERE status IN ('pending', 'running')
GROUP BY project_id HAVING count(*) > 1;
SELECT id, kind, status, provenance->>'vendorTaskId' AS vendor_task_id,
       provenance->>'model' AS model, updated_at
FROM c_assets WHERE status IN ('pending', 'generating');
```

发现重复导出时，迁移明确失败并整体回滚，不自动选择或删除某一条。先核对重复任务，再重试。旧 running 导出初始化为过期租约，供新扫描器恢复。

旧生成任务按下列规则接续：pending 建执行身份；图组已有 ext 的槽位不重新生成；所有槽位完成但资产状态未就绪时恢复 ready，不伪造历史账单；generating 且无渠道身份的未完成调用进入待核对。旧视频有任务 ID 时按唯一的历史模型身份回填上下文，身份缺失/不唯一则要求核对，不能随当前 skill 路由猜渠道。mock 任务仅有明确 mock ID 时可使用 mock 路由兼容测试。

迁移后部署 server/agent/builder/web 的同一已验证版本，检查恢复队列、待核对项和费用流水再开放写入。不能混跑不理解租约的旧 worker。回滚先暂停新任务，保留执行记录和终态，只使用理解新协议的兼容版本；不能回退到无条件结果覆盖或无身份重提实现。

生产库已于 2026-11-15 随 ADR-042 整批上线迁移到 0027（含本协议的 0021/0022）。空库、存量升级、重复任务阻断和迁移重跑的验证在独立 Postgres 17 测试库完成。
