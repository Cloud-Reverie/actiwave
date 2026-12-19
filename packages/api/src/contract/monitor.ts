import { z } from "zod";
import { defineEndpoint, type EndpointDef } from "./common";

/**
 * 服务监控契约(ADR-036):管理端 /admin/monitor 数据源。
 * 采集通道按各服务约束分治:server 实时自采 / web 被 server 探活 /
 * agent 共享 DB 心跳回写 / builder 经 HTTP ping 代写(service_heartbeats 表)。
 */

/** 宿主机指标(os + fs.statfs;agent/builder 各自上报,server 自采代表同宿主三件套) */
export const HostMetricsSchema = z.object({
  hostname: z.string(),
  platform: z.string(),
  cpuCount: z.number().int(),
  /** 1 分钟平均负载(os.loadavg()[0]) */
  loadAvg1: z.number(),
  memTotalBytes: z.number().int(),
  memUsedBytes: z.number().int(),
  diskTotalBytes: z.number().int(),
  diskUsedBytes: z.number().int(),
});
export type HostMetrics = z.infer<typeof HostMetricsSchema>;

/** 进程指标(process.memoryUsage/uptime/versions) */
export const ProcMetricsSchema = z.object({
  pid: z.number().int(),
  rssBytes: z.number().int(),
  heapUsedBytes: z.number().int(),
  uptimeSec: z.number(),
  nodeVersion: z.string(),
});
export type ProcMetrics = z.infer<typeof ProcMetricsSchema>;

/** 监控快照里的服务实例(server 自采/web 探活/心跳表,三类来源统一投影) */
export const MonitoredServiceSchema = z.object({
  app: z.enum(["server", "web", "agent", "builder", "assistant"]),
  /** 实例名(server/web=部署标识;agent/builder/assistant=上报的 hostname) */
  instance: z.string(),
  status: z.enum(["online", "offline"]),
  lastSeenAt: z.string().nullable(),
  /** web 专用:探活请求延迟 */
  latencyMs: z.number().nullable(),
  proc: ProcMetricsSchema.nullable(),
  /** 实例自报宿主指标;null=与 server 同宿主(卡片直接展示快照 host) */
  host: HostMetricsSchema.nullable(),
});
export type MonitoredService = z.infer<typeof MonitoredServiceSchema>;

/** 依赖探针(ADR-041):DB/队列/存储,与 /api/health/deep 同源 */
export const DependencyProbeSchema = z.object({
  name: z.enum(["database", "queue", "storage"]),
  ok: z.boolean(),
  latencyMs: z.number().int().min(0),
});
export type DependencyProbe = z.infer<typeof DependencyProbeSchema>;

export const BackupProtectionSchema = z.object({
  local: z.enum(['unconfigured', 'ok', 'stale', 'failed']),
  snapshotAt: z.string().nullable(),
  offsite: z.enum(['unconfigured', 'ok', 'stale', 'failed']),
  configIncluded: z.boolean(),
  restore: z.enum(['unverified', 'ok', 'stale', 'failed']),
  restoredAt: z.string().nullable(),
  disk: z.enum(['unavailable', 'ok', 'warning', 'critical']),
  storageFreeBytes: z.number().nullable(),
  backupFreeBytes: z.number().nullable(),
});
export type BackupProtection = z.infer<typeof BackupProtectionSchema>;

export const MonitorSnapshotSchema = z.object({
  updatedAt: z.string(),
  /** server 进程所在宿主实时指标(= server/web/agent 三服务的同宿主真值) */
  host: HostMetricsSchema,
  services: z.array(MonitoredServiceSchema),
  probes: z.array(DependencyProbeSchema),
  backup: BackupProtectionSchema,
});
export type MonitorSnapshot = z.infer<typeof MonitorSnapshotSchema>;

export const monitorServicesEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/admin/monitor/services",
  summary: "服务监控快照(server 自采+web 探活+agent/builder 心跳聚合+依赖探针)",
  tag: "管理端",
  auth: true,
  response: MonitorSnapshotSchema,
  successStatus: 200,
});

export const monitorEndpoints: EndpointDef[] = [monitorServicesEndpoint];
