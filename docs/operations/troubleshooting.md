# 生产排障

> 登录服务器的方式见工作区 `memory/production-server.md`。以下命令在服务器 `/opt/actiwave/src` 下执行。

## 日志

三个应用服务输出 pino JSON 日志，容器日志按 50 MB × 3 轮转；`/api/health` 不记日志。请求响应头 `x-request-id` 与日志里的 `reqId` 是同一个值。

```bash
C="docker compose -f docker/docker-compose.prod.yml --env-file /opt/actiwave/.env"

$C logs -f server                                    # 实时跟踪（server / agent / web）
$C logs server 2>&1 | grep '"reqId":"<id>"'          # 按请求链路
$C logs server 2>&1 | grep '"level":50'              # 全部 error
$C logs server 2>&1 | grep -E '"level":[45]0'        # warn 及以上（锁定、配额、降级等）
```

## 健康检查

- `GET /api/health`：进程存活。回答里的 `opened` 是内容迁移闸门开没开（ADR-079）。
- `GET /api/health/deep`：Postgres、pg-boss、存储卷读写删探针，任一失败返回 503。同样带 `opened`。
- 管理端 `/admin/monitor`：server / web / agent / builder 心跳、主机资源、备份状态，每分钟刷新。
- 健康检查都通过、其余接口却一律 503 `{"code":"upgrading"}`：内容迁移没跑完或者还没写开放标记，agent 和导出服务这时也不领任务（心跳表 `state` 是 `waiting`）。查完成记录：`select id, completed_at, opened_at from content_migrations;`。正常上线时由部署切换脚本写开放标记；不要手动写，先按运维文档查切换停在哪一步。

## 数据库

```bash
$C exec -T postgres psql -U actiwave -d actiwave
```

常用查询：

```sql
-- 导出任务
select id, status, file_count, total_bytes, created_at from c_export_jobs order by created_at desc limit 20;
-- 导出队列残留（正常应为终态；active 长期不动 = 构建机没交产物，过期后会重投）
select id, state, created_on from pgboss.job where name like 'export%' order by created_on desc limit 20;
-- 生成执行记录中待核对的调用
select id, status, created_at from c_generation_executions where status = 'needs_reconciliation';
-- 生成是否跑完（部署前看，P-87）：在途执行按状态计数，没有行才算跑完
select status, count(*) from c_generation_executions
where status in ('queued', 'running', 'calling', 'submitted', 'materializing') group by status;
-- 每个资产未处理的生成任务（正常 created 至多 1 条；视频轮询时 active 与下一条延迟任务各 1 条）
select data->>'assetId' as asset_id, name, count(*) filter (where state = 'created') as created,
       count(*) filter (where state = 'active') as active
from pgboss.job where name in ('asset.generate', 'asset.video') and state in ('created', 'active')
group by 1, 2 order by created desc limit 20;
-- 在途执行登记的当前任务还在不在队列里（job_state 为空 = 任务已丢，下一轮扫描会补投）
select e.id, e.asset_id, e.slot, e.status, e.next_dispatch_at, j.state as job_state
from c_generation_executions e
left join pgboss.job j on j.id = e.queue_job_id and j.name in ('asset.generate', 'asset.video')
where e.status in ('queued', 'submitted', 'materializing') order by e.next_dispatch_at limit 20;
```

`c_export_jobs.id` 就是 pg-boss job 的 id；构建机领取到终态任务时会就地完成该 job（P-53）。

生成执行的 `queue_job_id` 是最近一次派发的 pg-boss job。agent 的恢复扫描每 10 秒检查一次：任务还在排队或已被取走，只续期，不补投；查不到或已结束才补投，并在 agent 日志里记一条「恢复扫描补投生成任务」（P-114）。查看补投情况：`$C logs agent 2>&1 | grep 恢复扫描补投`。

游玩统计（ADR-062）：原始事件在 `c_play_events`，保留 30 天；agent 每小时把最近 3 个整天（UTC）重算进 `c_play_daily` 并清理过期原始事件，当天的数据要第二天才进聚合表。聚合按端与内容语言（`lang`，ADR-074；只有原文的作品为空串）分开，看总数时要再加总。

```sql
-- 某作品近 7 天：开始游玩的会话数、到达各结局的会话数
select day, type, key, sessions from c_play_daily
where project_id = '<作品 id>' and type in ('start', 'ending') and day >= current_date - 7 order by day, type, key;
-- 选择卡平均停留（秒）
select key as option_id, sum(ms_sum)::float / nullif(sum(ms_count), 0) / 1000 as avg_s
from c_play_daily where project_id = '<作品 id>' and type = 'choice' group by key;
-- 各语言开始游玩的会话数（近 7 天）
select lang, sum(sessions) from c_play_daily
where project_id = '<作品 id>' and type = 'start' and day >= current_date - 7 group by lang;
-- 今天的原始事件量（看接收是否正常）
select type, count(*) from c_play_events where created_at >= current_date group by type;
```

## 常见情况

| 现象 | 处理 |
| --- | --- |
| 全站 502，Postgres 反复重启 | 多半是磁盘满（P-48）：`df -h`，`docker image prune -f`，必要时 `docker builder prune` |
| 新生成全部被拒 | 看 `/admin/llm/channels` 渠道是否停用或在冷却中（连续失败 3 次自动冷却，最长 15 分钟），再看 `/admin/llm/models` 模型是否下线、价目是否配了用到的档；缺价会在调用渠道前被拒绝 |
| 生成排队 429 | 文本生成全站只有 4 个并发槽，属已知限制 |
| 图片、配音、视频排队很久 | 等 worker 属正常（并发见 ADR-041 与 `AGENT_IMAGE_TEAM_SIZE`）。恢复扫描对排队中的任务只续期；同一资产挂着多条 created 时按上面的查询核对，见 P-114 |
| 导出一直"进行中" | 构建机是否在线（`/admin/monitor` 的 builder 卡片）；离线时任务会等待 |
| 视频拍卡在 0 帧或字幕被盖 | 播放器已知坑 P-49、P-50、P-55 |

## 配置调整

- 预算模式、在途上限、待核对费用：`/admin/llm/usage`。
- 模型成本价：`/admin/llm/models`（视频按分辨率每秒、每百万视频 token，或按时长每条；ADR-082）。
