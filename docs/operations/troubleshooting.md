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

- `GET /api/health`：进程存活。
- `GET /api/health/deep`：Postgres、pg-boss、存储卷读写删探针，任一失败返回 503。
- 管理端 `/admin/monitor`：server / web / agent / builder 心跳、主机资源、备份状态，每分钟刷新。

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
```

`c_export_jobs.id` 就是 pg-boss job 的 id；构建机领取到终态任务时会就地完成该 job（P-53）。

游玩统计（ADR-062）：原始事件在 `c_play_events`，保留 30 天；agent 每小时把最近 3 个整天（UTC）重算进 `c_play_daily` 并清理过期原始事件，当天的数据要第二天才进聚合表。

```sql
-- 某作品近 7 天：开始游玩的会话数、到达各结局的会话数
select day, type, key, sessions from c_play_daily
where project_id = '<作品 id>' and type in ('start', 'ending') and day >= current_date - 7 order by day, type, key;
-- 选择卡平均停留（秒）
select key as option_id, sum(ms_sum)::float / nullif(sum(ms_count), 0) / 1000 as avg_s
from c_play_daily where project_id = '<作品 id>' and type = 'choice' group by key;
-- 今天的原始事件量（看接收是否正常）
select type, count(*) from c_play_events where created_at >= current_date group by type;
```

## 常见情况

| 现象 | 处理 |
| --- | --- |
| 全站 502，Postgres 反复重启 | 多半是磁盘满（P-48）：`df -h`，`docker image prune -f`，必要时 `docker builder prune` |
| 新生成全部被拒 | 检查启用模型是否配置了价格（`/admin/llm`）；缺价会在调用渠道前被拒绝 |
| 生成排队 429 | 文本生成全站只有 4 个并发槽，属已知限制 |
| 导出一直"进行中" | 构建机是否在线（`/admin/monitor` 的 builder 卡片）；离线时任务会等待 |
| 视频拍卡在 0 帧或字幕被盖 | 播放器已知坑 P-49、P-50、P-55 |

## 配置调整

- 预算模式、在途上限、待核对费用：`/admin/llm/usage`。
- 模型单价：`/admin/llm` 模型管理（视频支持统一按次价，或 6 秒 / 10 秒两档价）。
