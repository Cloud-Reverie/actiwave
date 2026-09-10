import { hostname, loadavg, platform, cpus, totalmem, freemem } from "node:os";
import { statfs } from "node:fs/promises";
import type { HostMetrics, ProcMetrics } from "@actiwave/api";

/**
 * 服务指标采集(ADR-036):os + fs.statfs + process。
 * server(监控端点实时)/ agent(DB 心跳)/ builder(HTTP ping)三处共用同一形状,
 * 形状权威源 = contract/monitor.ts。agent/builder 各自维护同款实现
 * (跨 app 共享会引入包依赖,30 行重复优于一个只为它俩存在的新包)。
 */
export async function collectHostMetrics(): Promise<HostMetrics> {
  const disk = await statfs("/");
  const total = Number(disk.blocks) * Number(disk.bsize);
  const free = Number(disk.bfree) * Number(disk.bsize);
  const load = loadavg()[0] ?? 0; // 极少数字平台无 loadavg 返回 -1/0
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

export function collectProcMetrics(): ProcMetrics {
  const mu = process.memoryUsage();
  return {
    pid: process.pid,
    rssBytes: mu.rss,
    heapUsedBytes: mu.heapUsed,
    uptimeSec: Math.floor(process.uptime()),
    nodeVersion: process.version,
  };
}
