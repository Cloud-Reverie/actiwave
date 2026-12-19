import { Injectable } from "@nestjs/common";
import type { HostMetrics, MonitoredService, MonitorSnapshot } from "@actiwave/api";
import { serviceHeartbeats } from "@actiwave/db";
import { desc } from "drizzle-orm";
import { db } from "../../infra/db/client";
import { env } from "../../config";
import { probeDependencies } from "../health/probes";
import { collectHostMetrics, collectProcMetrics } from "./metrics";
import { readBackupProtection } from './backup-status';

/**
 * 服务监控聚合(ADR-036):server 实时自采 + web 主动探活 + agent/builder/assistant 心跳表,
 * 统一投影成 MonitorSnapshot。通道设计遵守各服务通信约束(agent 只走 DB,builder 只走 HTTP)。
 * ADR-041:快照附依赖探针(DB/队列/存储),与 /api/health/deep 同源。
 */
@Injectable()
export class MonitorService {
  /** 心跳判在线阈值:agent/builder/assistant 30s 一跳,3 倍容差 */
  private static readonly STALE_MS = 90_000;
  /** web 探活超时 */
  private static readonly PROBE_TIMEOUT_MS = 3_000;

  async snapshot(): Promise<MonitorSnapshot> {
    const [host, webProbe, beats, probes, backup] = await Promise.all([
      collectHostMetrics(), // server 进程所在宿主 = server/web/agent 三服务的同宿主真值
      this.probeWeb(),
      db.select().from(serviceHeartbeats).orderBy(desc(serviceHeartbeats.seenAt)),
      probeDependencies(),
      readBackupProtection(),
    ]);
    const now = Date.now();
    const services: MonitoredService[] = [
      {
        app: "server",
        instance: env.SERVICE_INSTANCE,
        status: "online", // 能应答本端点即在线
        lastSeenAt: new Date().toISOString(),
        latencyMs: null,
        proc: collectProcMetrics(),
        host: null, // = 快照 host(本机)
      },
      webProbe,
      ...beats
        .filter((b) => b.app === "agent" || b.app === "builder" || b.app === "assistant")
        .map((b) => {
          const online = now - b.seenAt.getTime() < MonitorService.STALE_MS;
          return {
            app: b.app as "agent" | "builder" | "assistant",
            instance: b.instance,
            status: online ? ("online" as const) : ("offline" as const),
            lastSeenAt: b.seenAt.toISOString(),
            latencyMs: null,
            proc: b.proc as MonitoredService["proc"],
            host: b.host as HostMetrics,
          };
        }),
    ];
    return { updatedAt: new Date().toISOString(), host, services, probes, backup };
  }

  /** web 无采集面:server 内网探活(状态+延迟);宿主指标同 server */
  private async probeWeb(): Promise<MonitoredService> {
    const url = `${env.WEB_PROBE_URL.replace(/\/$/, "")}/`;
    const started = Date.now();
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(MonitorService.PROBE_TIMEOUT_MS),
        redirect: "follow",
      });
      return {
        app: "web",
        instance: env.SERVICE_INSTANCE,
        status: res.ok ? "online" : "offline",
        lastSeenAt: new Date().toISOString(),
        latencyMs: Date.now() - started,
        proc: null,
        host: null, // 同宿主,卡片直接展示快照 host
      };
    } catch {
      return {
        app: "web",
        instance: env.SERVICE_INSTANCE,
        status: "offline",
        lastSeenAt: new Date().toISOString(),
        latencyMs: null,
        proc: null,
        host: null,
      };
    }
  }
}
