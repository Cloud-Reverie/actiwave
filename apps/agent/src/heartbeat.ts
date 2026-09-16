import { log } from "./log";
import { hostname, loadavg, platform, cpus, totalmem, freemem } from "node:os";
import { statfs } from "node:fs/promises";
import type { HostMetrics, ProcMetrics } from "@actiwave/api";

/**
 * 服务心跳(ADR-036):agent 每 30s 向共享 DB upsert 一行当前态。
 * 通道依据:agent 无 HTTP 面、禁与 server 互调 REST——共享 DB 状态回写是其合法通道。
 * 采集形状与 server/builder 同款,权威源 = contract/monitor.ts。
 */
const HEARTBEAT_MS = 30_000;

async function collectHost(): Promise<HostMetrics> {
  const disk = await statfs("/");
  const total = Number(disk.blocks) * Number(disk.bsize);
  const free = Number(disk.bfree) * Number(disk.bsize);
  const load = loadavg()[0] ?? 0;
  return {
    hostname: hostname(),
    platform: `${platform()} ${cpus()[0]?.model ?? ""}`.trim().slice(0, 120),
    cpuCount: cpus().length,
    loadAvg1: Number(load.toFixed(2)),
    memTotalBytes: totalmem(),
    memUsedBytes: totalmem() - freemem(),
    diskTotalBytes: total,
    diskUsedBytes: total - free,
  };
}

function collectProc(): ProcMetrics {
  const mu = process.memoryUsage();
  return {
    pid: process.pid,
    rssBytes: mu.rss,
    heapUsedBytes: mu.heapUsed,
    uptimeSec: Math.floor(process.uptime()),
    nodeVersion: process.version,
  };
}

/** upsert(service_heartbeats 一实例一行;经 postgres 客户端 unsafe 参数化执行,agent 不引 drizzle ORM) */
function heartbeatUpsert(app: string, instance: string, host: HostMetrics, proc: ProcMetrics) {
  return {
    text: `insert into service_heartbeats (id, app, instance, host, proc)
values (gen_random_uuid(), $1, $2, $3::jsonb, $4::jsonb)
on conflict (app, instance) do update
set host = $3::jsonb, proc = $4::jsonb, seen_at = now(), updated_at = now()`,
    values: [app, instance, JSON.stringify(host), JSON.stringify(proc)],
  };
}

/** 启动心跳循环;返回停止函数(优雅退出调用;离线由 server 侧 stale 阈值判定) */
export function startHeartbeat(client: { unsafe: (query: string, params?: string[]) => Promise<unknown> }): () => void {
  const beat = async () => {
    try {
      const host = await collectHost();
      const proc = collectProc();
      const q = heartbeatUpsert("agent", hostname(), host, proc);
      await client.unsafe(q.text, q.values);
      // 自清理:删除长期未见的心跳行(所有 app)——实例名变化(容器重建/换机)不再积压离线行;
      // 7 天远宽于 90s 离线判定,正常实例不受影响。表恒为个位数行,每跳一次顺序扫描无成本
      await client.unsafe(
        `delete from service_heartbeats where seen_at < now() - interval '7 days'`,
      );
    } catch (err) {
      log.warn(`心跳失败(下轮重试)`, { err: err instanceof Error ? err.message : String(err) });
    }
  };
  void beat(); // 启动立即一跳,不等首个 30s
  const timer = setInterval(() => void beat(), HEARTBEAT_MS);
  timer.unref?.(); // 不阻止进程退出
  return () => clearInterval(timer);
}
