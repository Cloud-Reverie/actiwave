import { hostname, loadavg, platform, cpus, totalmem, freemem } from "node:os";
import { statfs } from "node:fs/promises";
import type { HostMetrics, ProcMetrics, BuilderPingInput } from "@actiwave/api";

/**
 * 服务心跳采集(builder 侧,ADR-036):与 server/agent 同款形状(权威源 contract/monitor.ts)。
 * builder 不连 DB(ADR-034 远程模式),心跳经 POST /api/builder/ping 由 server 代写。
 */
export async function collectHost(): Promise<HostMetrics> {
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

export function collectProc(): ProcMetrics {
  const mu = process.memoryUsage();
  return {
    pid: process.pid,
    rssBytes: mu.rss,
    heapUsedBytes: mu.heapUsed,
    uptimeSec: Math.floor(process.uptime()),
    nodeVersion: process.version,
  };
}

async function pingOnce(cfg: { baseUrl: string; token: string }): Promise<void> {
  const body: BuilderPingInput = { instance: hostname(), host: await collectHost(), proc: collectProc() };
  const res = await fetch(`${cfg.baseUrl}/api/builder/ping`, {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`ping ${res.status}`);
}

/**
 * 监控心跳节流器:轮询循环每轮(10s)调用 maybePing,距上次成功 ≥30s 才真正上报。
 * 失败静默(监控链路绝不影响主轮询;下轮重来)。
 */
export function createPingThrottle(intervalMs = 30_000) {
  let lastOk = 0;
  return async (cfg: { baseUrl: string; token: string }): Promise<void> => {
    if (Date.now() - lastOk < intervalMs) return;
    try {
      await pingOnce(cfg);
      lastOk = Date.now();
    } catch {
      // 监控上报失败不打日志(高频),下一窗口重试
    }
  };
}
