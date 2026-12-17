import { log } from "./log";
import { hostname, loadavg, platform, cpus, totalmem, freemem } from "node:os";
import { statfs } from "node:fs/promises";
import type { HostMetrics, ProcMetrics } from "@actiwave/api";
import type { ServiceStartState } from "@actiwave/db/content-gate";

/**
 * 服务心跳(ADR-036):agent 每 30s 向共享 DB upsert 一行当前态。
 * 通道依据:agent 无 HTTP 面、禁与 server 互调 REST——共享 DB 状态回写是其合法通道。
 * 采集形状与 server/builder 同款,权威源 = contract/monitor.ts。
 * 启动状态(ADR-079):进程一起来就开始跳(starting),队列起好、等内容迁移开放时是 waiting,开放后 open;
 * 状态一变立即补跳一次。部署切换脚本读这一行确认 agent 起来了、在等开放、已开放。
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
export function heartbeatUpsert(app: string, instance: string, host: HostMetrics, proc: ProcMetrics, state: ServiceStartState) {
  return {
    text: `insert into service_heartbeats (id, app, instance, host, proc, state)
values (gen_random_uuid(), $1, $2, $3::jsonb, $4::jsonb, $5)
on conflict (app, instance) do update
set host = $3::jsonb, proc = $4::jsonb, state = $5, seen_at = now(), updated_at = now()`,
    values: [app, instance, JSON.stringify(host), JSON.stringify(proc), state],
  };
}

export interface Heartbeat {
  /** 换启动状态并立即补跳一次 */
  setState(state: ServiceStartState): Promise<void>;
  stop(): void;
}

/** 启动心跳循环(状态 starting,立即一跳);离线由 server 侧 stale 阈值判定 */
export function startHeartbeat(client: { unsafe: (query: string, params?: string[]) => Promise<unknown> }): Heartbeat {
  let state: ServiceStartState = "starting";
  const beat = async () => {
    try {
      const host = await collectHost();
      const proc = collectProc();
      const q = heartbeatUpsert("agent", hostname(), host, proc, state);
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
  return {
    setState: async (next) => {
      state = next;
      await beat();
    },
    stop: () => clearInterval(timer),
  };
}
