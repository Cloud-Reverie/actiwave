/**
 * LLM 管理面契约(ADR-019):/api/admin/llm/*(渠道/模型/路由/用量/skill 清单)
 * + 创作端 skill 执行 /api/creator/projects/{id}/ai*。
 * 密钥只写不读:任何响应只有 apiKeyMasked。
 */
import { z } from "zod";
import { defineEndpoint } from "./common";

// ---------- schema ----------

export const LlmProviderInfoSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  type: z.string(),
  baseUrl: z.string(),
  enabled: z.boolean(),
  apiKeyMasked: z.string(),
  createdAt: z.string(),
});
export type LlmProviderInfo = z.infer<typeof LlmProviderInfoSchema>;

export const LlmProviderCreateSchema = z.object({
  name: z.string().min(1).max(50),
  type: z.enum(["minimax", "mock"]),
  baseUrl: z.string().min(1),
  apiKey: z.string().min(1).max(200),
});
export type LlmProviderCreateInput = z.infer<typeof LlmProviderCreateSchema>;

export const LlmModelInfoSchema = z.object({
  id: z.string().uuid(),
  providerId: z.string().uuid(),
  providerName: z.string(),
  model: z.string(),
  modality: z.enum(["chat", "image", "audio", "video", "embedding"]),
  pricePromptMilli: z.number().int().nullable(),
  priceCompletionMilli: z.number().int().nullable(),
  pricePerImageMilli: z.number().int().nullable(),
  enabled: z.boolean(),
});
export type LlmModelInfo = z.infer<typeof LlmModelInfoSchema>;

export const LlmModelCreateSchema = z.object({
  providerId: z.string().uuid(),
  model: z.string().min(1).max(100),
  modality: z.enum(["chat", "image", "audio", "video", "embedding"]).default("chat"),
});
export type LlmModelCreateInput = z.infer<typeof LlmModelCreateSchema>;

export const LlmRouteSetSchema = z.object({
  skill: z.string().min(1).max(100),
  modelId: z.string().uuid(),
  maxTokens: z.number().int().min(16).max(32000).optional(),
  temperature: z.number().min(0).max(2).optional(),
});
export type LlmRouteSetInput = z.infer<typeof LlmRouteSetSchema>;

export const LlmRouteInfoSchema = z.object({
  skill: z.string(),
  modelId: z.string().uuid(),
  model: z.string(),
});
export type LlmRouteInfo = z.infer<typeof LlmRouteInfoSchema>;

export const LlmUsageItemSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid().nullable(),
  projectId: z.string().uuid().nullable(),
  skill: z.string(),
  model: z.string(),
  promptTokens: z.number().int(),
  completionTokens: z.number().int(),
  costMilli: z.number().int(),
  createdAt: z.string(),
});
export type LlmUsageItem = z.infer<typeof LlmUsageItemSchema>;

export const LlmSkillInfoSchema = z.object({
  key: z.string(),
  summary: z.string(),
  /** user 模板可用变量(渲染逻辑在代码,admin 只引用) */
  vars: z.array(z.string()),
  systemPrompt: z.string(),
  userTemplate: z.string(),
  format: z.enum(["text", "json"]),
  /** 代码默认参数(实际生效值可被路由覆盖,见路由管理) */
  maxTokens: z.number().int(),
  temperature: z.number(),
  overridden: z.object({
    systemPrompt: z.boolean(),
    userTemplate: z.boolean(),
    format: z.boolean(),
  }),
});
export type LlmSkillInfo = z.infer<typeof LlmSkillInfoSchema>;

/** skill 配置覆盖:字段 null=还原代码默认(admin 全量提交三字段) */
export const LlmSkillSetSchema = z.object({
  systemPrompt: z.string().max(20000).nullable().optional(),
  userTemplate: z.string().max(20000).nullable().optional(),
  format: z.enum(["text", "json"]).nullable().optional(),
});
export type LlmSkillSetInput = z.infer<typeof LlmSkillSetSchema>;

/** SSE 流式端点:响应是 text/event-stream,这里声明为宽容类型(客户端按事件流处理) */
export const LlmSkillStreamSchema = z.custom<ReadableStream<unknown>>((v) => v !== undefined);

// ---------- 端点 ----------

const adminTag = "管理端";

export const llmEndpoints = [
  defineEndpoint({
    method: "GET",
    path: "/api/admin/llm/providers",
    summary: "LLM 渠道列表(密钥掩码,永不回传明文)",
    tag: adminTag,
    auth: true,
    response: z.object({ items: z.array(LlmProviderInfoSchema) }),
    successStatus: 200,
  }),
  defineEndpoint({
    method: "POST",
    path: "/api/admin/llm/providers",
    summary: "新建 LLM 渠道(key 加密落库)",
    tag: adminTag,
    auth: true,
    body: LlmProviderCreateSchema,
    response: z.object({ id: z.string().uuid() }),
    successStatus: 201,
  }),
  defineEndpoint({
    method: "PATCH",
    path: "/api/admin/llm/providers/{id}",
    summary: "渠道启停",
    tag: adminTag,
    auth: true,
    params: { id: z.uuid() },
    body: z.object({ enabled: z.boolean() }),
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
    extraErrors: { 404: "渠道不存在" },
  }),
  defineEndpoint({
    method: "DELETE",
    path: "/api/admin/llm/providers/{id}",
    summary: "删除渠道(级联删模型)",
    tag: adminTag,
    auth: true,
    params: { id: z.uuid() },
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
    extraErrors: { 404: "渠道不存在" },
  }),
  defineEndpoint({
    method: "GET",
    path: "/api/admin/llm/models",
    summary: "模型注册列表(含单价,计量计费基础数据)",
    tag: adminTag,
    auth: true,
    response: z.object({ items: z.array(LlmModelInfoSchema) }),
    successStatus: 200,
  }),
  defineEndpoint({
    method: "POST",
    path: "/api/admin/llm/models",
    summary: "注册模型(挂渠道下)",
    tag: adminTag,
    auth: true,
    body: LlmModelCreateSchema,
    response: z.object({ id: z.string().uuid() }),
    successStatus: 201,
  }),
  defineEndpoint({
    method: "GET",
    path: "/api/admin/llm/routes",
    summary: "skill 路由列表",
    tag: adminTag,
    auth: true,
    response: z.object({ items: z.array(LlmRouteInfoSchema) }),
    successStatus: 200,
  }),
  defineEndpoint({
    method: "PUT",
    path: "/api/admin/llm/routes",
    summary: "配置 skill 路由(skill 清单在代码 registry,这里只配模型与参数)",
    tag: adminTag,
    auth: true,
    body: LlmRouteSetSchema,
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
  }),
  defineEndpoint({
    method: "GET",
    path: "/api/admin/llm/usage",
    summary: "LLM 用量流水(新→旧,截断 100)",
    tag: adminTag,
    auth: true,
    response: z.object({ items: z.array(LlmUsageItemSchema) }),
    successStatus: 200,
  }),
  defineEndpoint({
    method: "GET",
    path: "/api/admin/llm/skills",
    summary: "skill 配置列表(代码默认 + admin 覆盖合并视图,overridden 标记被改字段)",
    tag: adminTag,
    auth: true,
    response: z.object({ items: z.array(LlmSkillInfoSchema) }),
    successStatus: 200,
  }),
  defineEndpoint({
    method: "PUT",
    path: "/api/admin/llm/skills/{skill}",
    summary: "保存 skill 配置覆盖(systemPrompt/userTemplate/format;字段 null=还原代码默认)",
    tag: adminTag,
    auth: true,
    params: { skill: z.string().min(1).max(100) },
    body: LlmSkillSetSchema,
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
    extraErrors: { 404: "未知 skill(清单由代码 registry 决定)" },
  }),
  defineEndpoint({
    method: "GET",
    path: "/api/creator/projects/{id}/ai",
    summary: "创作端可用 AI skill 列表",
    tag: "创作端",
    auth: true,
    params: { id: z.uuid() },
    response: z.object({ items: z.array(z.object({ key: z.string(), summary: z.string() })) }),
    successStatus: 200,
  }),
  defineEndpoint({
    method: "POST",
    path: "/api/creator/projects/{id}/ai/{skill}",
    summary: "执行 AI skill(text/event-stream 流式返回;增量已滤推理段,结束带 usage)",
    tag: "创作端",
    auth: true,
    params: { id: z.uuid(), skill: z.string() },
    body: z.object({ input: z.record(z.string(), z.unknown()).default({}) }),
    response: LlmSkillStreamSchema,
    successStatus: 200,
  }),
] as const;
