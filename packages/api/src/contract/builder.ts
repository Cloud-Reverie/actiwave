/** builder 域契约(ADR-034 远程模式):builder 构建机出站轮询,不开端口不连 DB。
 * 鉴权=BUILDER_TOKEN Bearer(环境注入,不落库);casbin 放行 /api/builder/*。 */
import { FileManifestEntrySchema } from "./files";
import { z } from "zod";
import { ExportStatusSchema, ExportTargetSchema } from "./exports";
import { defineEndpoint } from "./common";
import { HostMetricsSchema, ProcMetricsSchema } from "./monitor";

/** server 返回的待构建任务(从队列 fetch;jobId 锚定 c_export_jobs 行) */
export const BuilderTaskSchema = z.object({
  jobId: z.string().uuid(),
  leaseToken: z.string().uuid(),
  projectId: z.string().uuid(),
  version: z.number().int(),
  /** 导出目标(ADR-047);旧版 server 不返回,builder 按 macos-app 处理 */
  target: ExportTargetSchema.optional(),
});
export type BuilderTask = z.infer<typeof BuilderTaskSchema>;

export const BuilderTaskClaimSchema = z.object({
  task: BuilderTaskSchema.nullable(),
});
export type BuilderTaskClaim = z.infer<typeof BuilderTaskClaimSchema>;

/** 心跳:builder 仍在跑(置 running + 刷新 updatedAt,防僵尸清理误判) */
export const BuilderHeartbeatSchema = z.object({
  jobId: z.string().uuid(),
  leaseToken: z.string().uuid(),
});
export type BuilderHeartbeatInput = z.infer<typeof BuilderHeartbeatSchema>;

/** 交产物:done(带 zip buffer,controller 收 multipart)/failed(带 error) */
export const BuilderResultSchema = z.object({
  jobId: z.string().uuid(),
  leaseToken: z.string().uuid(),
  status: z.enum(["done", "failed"]),
  error: z.string().max(2000).optional(),
  fileCount: z.number().int().optional(),
  totalBytes: z.number().int().optional(),
});
export type BuilderResultInput = z.infer<typeof BuilderResultSchema>;

export const builderTaskClaimEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/builder/tasks/next",
  summary: "builder 领取下一个待构建任务(队列 fetch;无则 task=null)",
  tag: "构建",
  auth: false, // BUILDER_TOKEN 鉴权在 controller(guard 内校验)
  response: BuilderTaskClaimSchema,
  successStatus: 200,
  extraErrors: { 401: "builder token 缺失或无效" },
});

export const builderHeartbeatEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/builder/tasks/heartbeat",
  summary: "builder 心跳(任务仍在构建;防僵尸清理)",
  tag: "构建",
  auth: false,
  body: BuilderHeartbeatSchema,
  response: z.object({ ok: z.boolean() }),
  successStatus: 200,
  extraErrors: { 404: "任务不存在" },
});

/** builder 拿发布快照(远程模式:不连 DB,经 server 转发;bundle 是内部透传非契约类型) */
export const builderBundleEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/builder/tasks/{jobId}/bundle",
  summary: "builder 拿任务的发布快照 bundle(远程模式不连 DB)",
  tag: "构建",
  auth: false,
  params: { jobId: z.string().uuid() },
  query: z.object({ leaseToken: z.string().uuid() }),
  response: z.object({ bundle: z.any(), title: z.string(), fileManifest: z.array(FileManifestEntrySchema).nullable() }),
  successStatus: 200,
  extraErrors: { 400: "任务或发布版本不存在" },
});

export const builderResultEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/builder/tasks/result",
  summary: "builder 交产物(multipart: file=zip + 元数据字段;done/failed)",
  tag: "构建",
  auth: false,
  body: z.any(), // multipart 手动解析(同 assets upload)
  response: z.object({ ok: z.boolean(), storageKey: z.string().optional() }),
  successStatus: 200,
  extraErrors: { 400: "参数非法/产物缺失", 404: "任务不存在" },
});

/** builder 心跳上报(服务监控 ADR-036):空闲轮询循环内定期 ping,server 代写 service_heartbeats */
export const BuilderPingSchema = z.object({
  instance: z.string().min(1).max(100),
  host: HostMetricsSchema,
  proc: ProcMetricsSchema,
});
export type BuilderPingInput = z.infer<typeof BuilderPingSchema>;

export const builderPingEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/builder/ping",
  summary: "builder 心跳上报(监控;server 代写心跳表)",
  tag: "构建",
  auth: false, // BUILDER_TOKEN 鉴权在 controller
  body: BuilderPingSchema,
  response: z.object({ ok: z.boolean() }),
  successStatus: 200,
  extraErrors: { 401: "builder token 缺失或无效" },
});

export const builderTaskStatusEndpoint = defineEndpoint({
  method: "GET", path: "/api/builder/tasks/{jobId}/status", summary: "builder 核对结果交付状态(防响应丢失)",
  tag: "构建", auth: false, params: { jobId: z.string().uuid() },
  query: z.object({ leaseToken: z.string().uuid() }),
  response: z.object({ status: ExportStatusSchema, storageKey: z.string().nullable() }),
  successStatus: 200,
});

export const builderEndpoints = [
  builderTaskClaimEndpoint,
  builderTaskStatusEndpoint,
  builderHeartbeatEndpoint,
  builderBundleEndpoint,
  builderResultEndpoint,
  builderPingEndpoint,
] as const;
