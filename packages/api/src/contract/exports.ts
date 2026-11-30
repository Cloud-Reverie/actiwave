/** 导出契约(ADR-034 构建域):server 入队秒回,builder worker 异步构建,前端轮询到终态拿产物 */
import { z } from "zod";
import { EXPORT_STATUS_VALUES, EXPORT_TARGET_VALUES } from "@actiwave/db/enums";
import { defineEndpoint } from "./common";

export const ExportStatusSchema = z.enum(EXPORT_STATUS_VALUES);
export type ExportStatus = z.infer<typeof ExportStatusSchema>;

export const ExportTargetSchema = z.enum(EXPORT_TARGET_VALUES);
export type ExportTarget = z.infer<typeof ExportTargetSchema>;

/** 导出任务行(builder 推进状态;done 后 downloadUrl 经 /api/files 直出) */
export const ExportJobSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  /** 导出的发布版本号 */
  version: z.number().int(),
  target: ExportTargetSchema,
  status: ExportStatusSchema,
  storageKey: z.string().nullable(),
  /** 产物下载路径(仅 done;相对站内根,如 /api/files/...) */
  downloadUrl: z.string().nullable(),
  fileCount: z.number().int().nullable(),
  totalBytes: z.number().int().nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ExportJob = z.infer<typeof ExportJobSchema>;

/** 创建导出:version 缺省=最新发布版本;本期 target 固定 macos-app(契约保留扩展位) */
export const ExportCreateSchema = z.object({
  version: z.number().int().positive().optional(),
  target: z.enum(EXPORT_TARGET_VALUES).default("macos-app"),
});
export type ExportCreateInput = z.input<typeof ExportCreateSchema>;

export const creatorExportsCreateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/exports",
  summary: "发起导出(入队构建 worker,秒回任务行;产物=Mac 应用 zip)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: ExportCreateSchema,
  response: ExportJobSchema,
  successStatus: 201,
  extraErrors: {
    400: "作品尚未发布(导出基于发布版本快照)",
    404: "作品或指定版本不存在(或不属于你)",
    409: "已有导出任务进行中",
  },
});

/** 任务队列页的导出任务行(c_export_jobs + 项目名;跨项目) */
export const ExportQueueItemSchema = ExportJobSchema.extend({
  projectTitle: z.string(),
});
export type ExportQueueItem = z.infer<typeof ExportQueueItemSchema>;

export const creatorExportsListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/exports",
  summary: "导出任务列表(新→旧;轮询最新一条到终态)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  response: z.object({ items: z.array(ExportJobSchema) }),
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const exportEndpoints = [
  creatorExportsCreateEndpoint,
  creatorExportsListEndpoint,
] as const;
