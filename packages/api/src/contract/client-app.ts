/**
 * 移动端作品库 App 相关契约(ADR-049):云存档、屏蔽、举报与管理端处理、账号删除。
 * 网站与 App 共用;App 经 /api/* 访问,登录态为 Bearer 令牌。
 */
import { z } from "zod";
import { REPORT_REASON_VALUES, REPORT_STATUS_VALUES } from "@actiwave/db/enums";
import { defineEndpoint, type EndpointDef } from "./common";

// ---------- 云存档 ----------

export const CloudSaveSchema = z.object({
  projectId: z.string().uuid(),
  slot: z.string(),
  version: z.number().int(),
  /** 引擎 SaveData(runtime-core serialize 产物),服务端不解读 */
  data: z.unknown(),
  clientUpdatedAt: z.string(),
  updatedAt: z.string(),
});
export type CloudSave = z.infer<typeof CloudSaveSchema>;

export const CloudSavePutSchema = z.object({
  version: z.number().int().positive(),
  data: z.unknown().refine((v) => v !== undefined && v !== null, "缺少存档数据"),
  /** 客户端本地修改时间(ISO);早于已存版本时不覆盖 */
  clientUpdatedAt: z.string().datetime(),
});
export type CloudSavePutInput = z.infer<typeof CloudSavePutSchema>;

export const CloudSavePutResultSchema = z.object({
  /** false = 服务端已有更新的存档,未覆盖;返回的 save 为服务端当前存档 */
  accepted: z.boolean(),
  save: CloudSaveSchema,
});
export type CloudSavePutResult = z.infer<typeof CloudSavePutResultSchema>;

/** 存档槽位：auto = 自动存档；progress = 剧情回廊的游玩进度（ADR-053，跨发布版本） */
export const CLOUD_SAVE_SLOTS = ["auto", "progress"] as const;
export type CloudSaveSlot = (typeof CLOUD_SAVE_SLOTS)[number];
export const CloudSaveSlotQuerySchema = z.object({ slot: z.enum(CLOUD_SAVE_SLOTS).default("auto") });

export const cloudSaveGetEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/users/me/saves/{projectId}",
  summary: "读取我在某部作品的云存档(没有则 save 为 null)",
  tag: "用户",
  auth: true,
  query: CloudSaveSlotQuerySchema,
  response: z.object({ save: CloudSaveSchema.nullable() }),
});
export const cloudSavePutEndpoint = defineEndpoint({
  method: "PUT",
  path: "/api/users/me/saves/{projectId}",
  summary: "写入云存档(以客户端修改时间为准,只接受更新的写入)",
  tag: "用户",
  auth: true,
  query: CloudSaveSlotQuerySchema,
  body: CloudSavePutSchema,
  response: CloudSavePutResultSchema,
});
export const cloudSaveDeleteEndpoint = defineEndpoint({
  method: "DELETE",
  path: "/api/users/me/saves/{projectId}",
  summary: "删除云存档(重新开始)",
  tag: "用户",
  auth: true,
  query: CloudSaveSlotQuerySchema,
  successStatus: 204,
});

// ---------- 屏蔽 ----------

export const BlockedUserSchema = z.object({
  userId: z.string().uuid(),
  nickname: z.string(),
  createdAt: z.string(),
});
export type BlockedUser = z.infer<typeof BlockedUserSchema>;

export const blocksListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/users/me/blocks",
  summary: "我屏蔽的创作者(客户端据此隐藏其作品)",
  tag: "用户",
  auth: true,
  response: z.object({ items: z.array(BlockedUserSchema) }),
});
export const blockAddEndpoint = defineEndpoint({
  method: "PUT",
  path: "/api/users/me/blocks/{userId}",
  summary: "屏蔽某位创作者(幂等)",
  tag: "用户",
  auth: true,
  successStatus: 204,
});
export const blockRemoveEndpoint = defineEndpoint({
  method: "DELETE",
  path: "/api/users/me/blocks/{userId}",
  summary: "取消屏蔽(幂等)",
  tag: "用户",
  auth: true,
  successStatus: 204,
});

// ---------- 账号删除 ----------

export const AccountDeleteSchema = z.object({
  /** 二次确认:当前密码 */
  password: z.string().min(1, "请输入当前密码"),
});
export type AccountDeleteInput = z.infer<typeof AccountDeleteSchema>;

export const accountDeleteEndpoint = defineEndpoint({
  method: "DELETE",
  path: "/api/users/me",
  summary: "删除我的账号(清空个人信息、下线名下作品、删除云存档,不可恢复)",
  tag: "用户",
  auth: true,
  body: AccountDeleteSchema,
  successStatus: 204,
});

// ---------- 举报 ----------

export const ReportReasonSchema = z.enum(REPORT_REASON_VALUES);
export type ReportReason = z.infer<typeof ReportReasonSchema>;
export const ReportStatusSchema = z.enum(REPORT_STATUS_VALUES);

export const WorkReportSchema = z.object({
  reason: ReportReasonSchema,
  detail: z.string().trim().max(1000).optional(),
});
export type WorkReportInput = z.infer<typeof WorkReportSchema>;

export const worksReportEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/works/{id}/report",
  summary: "举报公开作品(游客可用;按 IP 与账号限频)",
  tag: "消费端",
  auth: false,
  body: WorkReportSchema,
  successStatus: 204,
});

export const AdminReportSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  projectTitle: z.string(),
  projectStatus: z.string(),
  ownerId: z.string().uuid(),
  ownerNickname: z.string(),
  reporterId: z.string().uuid().nullable(),
  reason: ReportReasonSchema,
  detail: z.string().nullable(),
  status: ReportStatusSchema,
  note: z.string().nullable(),
  handledAt: z.string().nullable(),
  createdAt: z.string(),
  takenDownAt: z.string().nullable(),
});
export type AdminReport = z.infer<typeof AdminReportSchema>;

export const AdminReportListQuerySchema = z.object({
  status: ReportStatusSchema.optional(),
});
export const adminReportsListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/admin/reports",
  summary: "举报列表(新→旧,可按状态过滤)",
  tag: "管理端",
  auth: true,
  response: z.object({ items: z.array(AdminReportSchema) }),
});

export const AdminReportHandleSchema = z.object({
  /** dismiss=驳回;takedown=下架作品(作者不能再发布,直到解除) */
  action: z.enum(["dismiss", "takedown"]),
  note: z.string().trim().max(1000).optional(),
});
export type AdminReportHandleInput = z.infer<typeof AdminReportHandleSchema>;
export const adminReportHandleEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/admin/reports/{id}/handle",
  summary: "处理举报:驳回或下架作品(同作品其他待处理举报一并结案)",
  tag: "管理端",
  auth: true,
  body: AdminReportHandleSchema,
  response: AdminReportSchema,
});
export const adminTakedownReleaseEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/admin/projects/{id}/release-takedown",
  summary: "解除管理员下架(作者可重新发布)",
  tag: "管理端",
  auth: true,
  successStatus: 204,
});

/** 文档与路由漂移检查登记(apps/server/src/docs/openapi.ts) */
export const clientAppEndpoints: EndpointDef[] = [
  cloudSaveGetEndpoint,
  cloudSavePutEndpoint,
  cloudSaveDeleteEndpoint,
  blocksListEndpoint,
  blockAddEndpoint,
  blockRemoveEndpoint,
  accountDeleteEndpoint,
  worksReportEndpoint,
  adminReportsListEndpoint,
  adminReportHandleEndpoint,
  adminTakedownReleaseEndpoint,
];
