/** 资产契约(ADR-019 MVP#2):生成发起/状态/采纳;文件本体经 /api/files/* 或 CDN 直出 */
import { z } from "zod";
import { defineEndpoint } from "./common";

export const AssetStatusSchema = z.enum(["pending", "generating", "ready", "failed"]);
export type AssetStatus = z.infer<typeof AssetStatusSchema>;

/** 图组任务的槽位产物(ADR-022:人物 5 张一个 task,整组 ready/failed/采纳) */
export const AssetItemSchema = z.object({
  slot: z.string(),
  /** 该槽位的生成 prompt(详情展示用) */
  prompt: z.string(),
  url: z.string().nullable(),
  error: z.string().nullable(),
});
export type AssetItem = z.infer<typeof AssetItemSchema>;

export const AssetInfoSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["image", "video", "audio", "other"]),
  status: AssetStatusSchema,
  url: z.string().nullable(),
  /** 图组任务的分槽位产物(旧单张任务无此字段);url 为首个产物,便于简单预览 */
  items: z.array(AssetItemSchema).optional(),
  provenance: z.record(z.string(), z.unknown()).nullable(),
  meta: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string(),
});
export type AssetInfo = z.infer<typeof AssetInfoSchema>;

export const AssetGenerateSchema = z.object({
  kind: z.literal("image"),
  prompt: z.string().min(1).max(2000),
  skill: z.string().max(100).default("image.entity"),
  width: z.number().int().min(256).max(2048).optional(),
  height: z.number().int().min(256).max(2048).optional(),
  /** 采纳时回填实体卡 visual.slots 的目标(ADR-021;缺省纯预览,不回填) */
  entitySlug: z.string().min(1).max(64).optional(),
  slot: z.string().min(1).max(32).optional(),
});
export type AssetGenerateInput = z.infer<typeof AssetGenerateSchema>;

/**
 * 任务队列条目(ADR-019 创作端视图):c_assets 单源——
 * 输入 = provenance(prompt/skill/尺寸/回填目标),输出 = 产物 URL 或失败原因(meta.error)。
 */
export const AssetTaskSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["image", "video", "audio", "other"]),
  status: AssetStatusSchema,
  projectId: z.string().uuid(),
  projectTitle: z.string(),
  /** provenance.entitySlug 对应的实体卡名;实体已删时回退显示 slug */
  entityName: z.string().nullable(),
  slot: z.string().nullable(),
  prompt: z.string().nullable(),
  skill: z.string().nullable(),
  /** 生成模型(agent 完成时写入 provenance) */
  model: z.string().nullable(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  url: z.string().nullable(),
  error: z.string().nullable(),
  /** 图组任务的分槽位产物(整组一套;旧单张任务无此字段) */
  items: z.array(AssetItemSchema).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AssetTask = z.infer<typeof AssetTaskSchema>;

export const assetImagesetEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/assets/imageset",
  summary: "生成设定集图组(一个任务:人物=头像+四朝向 5 张一套,场景=定场,物品=本体;整组 ready/采纳)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: z.object({
    entitySlug: z.string().min(1).max(64),
    /** 指定槽位子集(单槽位重生成);缺省=该类型全套槽位 */
    slots: z.array(z.string().min(1).max(32)).min(1).max(10).optional(),
  }),
  response: z.object({ id: z.string().uuid(), slots: z.array(z.string()) }),
  successStatus: 201,
  extraErrors: { 404: "作品或实体卡不存在" },
});

export const assetTaskListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/tasks",
  summary: "我的生成任务队列(进行中/完成/失败;agent 后台任务全量)",
  tag: "创作端",
  auth: true,
  query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }),
  response: z.object({ tasks: z.array(AssetTaskSchema) }),
  successStatus: 200,
});

/** 文件直出(dev local-disk;S3/CDN 后由域名承担)。body 是二进制,契约声明宽容类型 */
export const filesEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/files/*", // fastify 通配路由注册为 *(漂移检查按字符串比对)
  summary: "存储产物直出(local-disk 开发态;生产走 CDN)",
  tag: "创作端",
  auth: false,
  params: { key: z.string() },
  response: z.any(),
  successStatus: 200,
});

export const assetGenerateEndpoint = defineEndpoint({
    method: "POST",
    path: "/api/creator/projects/{id}/assets/generate",
    summary: "发起资产生成(入队/后台执行,秒回 assetId)",
    tag: "创作端",
    auth: true,
    params: { id: z.uuid() },
    body: AssetGenerateSchema,
    response: z.object({ id: z.string().uuid(), status: AssetStatusSchema }),
    successStatus: 201,
    extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const assetGetEndpoint = defineEndpoint({
    method: "GET",
    path: "/api/creator/projects/{id}/assets/{assetId}",
    summary: "资产状态(轮询;ready 后带 url)",
    tag: "创作端",
    auth: true,
    params: { id: z.uuid(), assetId: z.uuid() },
    response: AssetInfoSchema,
    successStatus: 200,
    extraErrors: { 404: "资产不存在(或不属于你)" },
});

export const assetAdoptEndpoint = defineEndpoint({
    method: "POST",
    path: "/api/creator/projects/{id}/assets/{assetId}/adopt",
    summary: "采纳:tmp 产物转正式(脱离生命周期过期;返回可挂 DSL 的 URL)",
    tag: "创作端",
    auth: true,
    params: { id: z.uuid(), assetId: z.uuid() },
    response: z.object({ ok: z.boolean(), url: z.string() }),
    successStatus: 200,
    extraErrors: { 404: "资产不存在或尚未生成完成" },
});

export const assetRetryEndpoint = defineEndpoint({
    method: "POST",
    path: "/api/creator/projects/{id}/assets/{assetId}/retry",
    summary: "重试失败任务(置回 pending 再入队;图组只补失败槽位,已成功的不重生成)",
    tag: "创作端",
    auth: true,
    params: { id: z.uuid(), assetId: z.uuid() },
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
    extraErrors: { 400: "仅失败的任务可重试", 404: "资产不存在(或不属于你)" },
});

export const assetEndpoints = [
  assetGenerateEndpoint,
  assetGetEndpoint,
  assetAdoptEndpoint,
  assetRetryEndpoint,
  assetImagesetEndpoint,
  assetTaskListEndpoint,
  filesEndpoint,
] as const;
