/**
 * LLM 管理面契约(ADR-019):/api/admin/llm/*(渠道/模型/路由/用量/skill 清单)
 * + 创作端 skill 执行 /api/creator/projects/{id}/ai*。
 * 密钥只写不读:任何响应只有 apiKeyMasked。
 */
import { z } from "zod";
import { BudgetSnapshotSchema } from "./budget";
import { defineEndpoint } from "./common";
import { VideoPricingSchema } from "./video-pricing";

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

/** 渠道类型(@actiwave/llm createChatProvider、@actiwave/generation 工厂支持的取值;aicloud 接了文本、视频(ADR-078)和 MiniMax-H3-Image 出图) */
export const LLM_PROVIDER_TYPES = ["minimax", "anthropic", "aicloud", "mock"] as const;

export const LlmProviderCreateSchema = z.object({
  name: z.string().min(1).max(50),
  type: z.enum(LLM_PROVIDER_TYPES),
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
  /** 通用按次价(ADR-041:视频/音频等;图片仍用 pricePerImageMilli) */
  pricePerCallMilli: z.number().int().nullable(),
  priceVideo6Milli: z.number().int().nullable(),
  priceVideo10Milli: z.number().int().nullable(),
  /** 视频按分辨率计价(配了就优先于 6/10 秒两档价) */
  videoPricing: VideoPricingSchema.nullable(),
  /** 视频模型能力表里的分辨率档(按档配价用;认不出的模型与非视频模型为空) */
  videoResolutions: z.array(z.string()),
  /** 创作者写提示词时可选(只对文本模型,分镜改版第 2B 期) */
  creatorSelectable: z.boolean(),
  /** 创作者选模型时看到的一句特点 */
  creatorNote: z.string().nullable(),
  enabled: z.boolean(),
});
export type LlmModelInfo = z.infer<typeof LlmModelInfoSchema>;

/** 文本模型给不给创作者写提示词时选,以及选的时候看到的一句特点 */
export const LlmModelCreatorSchema = z
  .object({
    creatorSelectable: z.boolean(),
    creatorNote: z.string().trim().max(60).nullable(),
  })
  .strict();
export type LlmModelCreatorInput = z.infer<typeof LlmModelCreatorSchema>;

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
  /** 生效视图:代码默认与 admin 覆盖逐字段合并后的值(编辑器直接展示/回填) */
  systemBackground: z.string(),
  systemOutput: z.string(),
  /** json 格式的字段级产物描述(字段名代码写死,与消费端 schema 一致;text 格式为空数组) */
  jsonFields: z.array(z.object({ name: z.string(), desc: z.string() })),
  systemForbidden: z.string(),
  examplePos: z.string(),
  exampleNeg: z.string(),
  /** legacy:拆分前的整段 system 覆盖仍在生效(编辑器提示保存后迁移为分段) */
  legacySystem: z.boolean(),
  /** 图片类 skill:prompt 只渲染成生图参数,不发消息组(system 配置不参与生图) */
  systemless: z.boolean(),
  userTemplate: z.string(),
  format: z.enum(["text", "json"]),
  /** 生效参数(优先级:skill 覆盖 > 路由 > 代码默认;此处为 skill 覆盖 ?? 代码默认) */
  maxTokens: z.number().int(),
  temperature: z.number(),
  overridden: z.object({
    systemBackground: z.boolean(),
    systemOutput: z.boolean(),
    jsonFieldDescs: z.boolean(),
    systemForbidden: z.boolean(),
    examplePos: z.boolean(),
    exampleNeg: z.boolean(),
    userTemplate: z.boolean(),
    format: z.boolean(),
    maxTokens: z.boolean(),
    temperature: z.boolean(),
  }),
});
export type LlmSkillInfo = z.infer<typeof LlmSkillInfoSchema>;

/** skill 配置覆盖:字段 null=还原代码默认(admin 全量提交);jsonFieldDescs 值对象亦整体替换 */
export const LlmSkillSetSchema = z.object({
  systemBackground: z.string().max(20000).nullable().optional(),
  systemOutput: z.string().max(20000).nullable().optional(),
  systemForbidden: z.string().max(20000).nullable().optional(),
  jsonFieldDescs: z.record(z.string(), z.string().max(20000)).nullable().optional(),
  examplePos: z.string().max(20000).nullable().optional(),
  exampleNeg: z.string().max(20000).nullable().optional(),
  userTemplate: z.string().max(20000).nullable().optional(),
  format: z.enum(["text", "json"]).nullable().optional(),
  maxTokens: z.number().int().min(16).max(32000).nullable().optional(),
  temperature: z.number().min(0).max(2).nullable().optional(),
});
export type LlmSkillSetInput = z.infer<typeof LlmSkillSetSchema>;

// ---------- System Prompt 拼装(前后端单源:server buildMessages 与 admin 编辑器预览共用) ----------

export interface SystemPromptParts {
  /** 背景设定:你是谁/现在做什么 */
  background: string;
  /** 产物描述(text 格式整段) */
  output: string;
  /** json 格式的字段级产物(字段名代码写死) */
  jsonFields?: readonly { name: string; desc: string }[];
  /** 禁止事项(拼装时置于尾部突出) */
  forbidden: string;
  format: "text" | "json";
  /** 正例/反例(可选,填了才拼入) */
  examplePos?: string;
  exampleNeg?: string;
}

/** 三段 + json 约束 + 正反例 → 最终 system 文本;空段跳过,块间空行分隔。
 *  json 格式:输出约束带上字段清单与逐字段要求;text 格式:产物描述整段直出。 */
export function assembleSystemPrompt(p: SystemPromptParts): string {
  const blocks: string[] = [];
  if (p.background.trim()) blocks.push(p.background.trim());
  if (p.format === "json") {
    const fields = (p.jsonFields ?? []).filter((f) => f.name.trim());
    const constraint =
      fields.length > 0
        ? `只输出 JSON 对象,仅含字段 {${fields.map((f) => f.name).join(", ")}},不要解释,不要 markdown 围栏。`
        : `只输出合法 JSON,不要解释,不要 markdown 围栏。`;
    const block = [
      constraint,
      ...(p.output.trim() ? [p.output.trim()] : []),
      ...fields.map((f) => `${f.name}:${f.desc.trim() || "(要求见上)"}`),
    ];
    blocks.push(block.join("\n"));
  } else if (p.output.trim()) {
    blocks.push(p.output.trim());
  }
  if (p.forbidden.trim()) blocks.push(`禁止事项:\n${p.forbidden.trim()}`);
  if (p.examplePos?.trim()) blocks.push(`【正例】\n${p.examplePos.trim()}`);
  if (p.exampleNeg?.trim()) blocks.push(`【反例·不要这样输出】\n${p.exampleNeg.trim()}`);
  return blocks.join("\n\n");
}

/** SSE 流式端点:响应是 text/event-stream,这里声明为宽容类型(客户端按事件流处理) */
export const LlmSkillStreamSchema = z.custom<ReadableStream<unknown>>((v) => v !== undefined);

// ---------- 端点 ----------

const adminTag = "管理端";

/** 配额窗口(ADR-041 成本闸门):scope×period 任一超限即熔断 */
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
    method: "PATCH",
    path: "/api/admin/llm/models/{id}/creator",
    summary: "文本模型给不给创作者写提示词时选(分镜改版第 2B 期)",
    tag: adminTag,
    auth: true,
    params: { id: z.uuid() },
    body: LlmModelCreatorSchema,
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
    extraErrors: { 400: "不是文本模型", 404: "模型不存在" },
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
    path: "/api/admin/llm/budgets",
    summary: "配额窗口面板(ADR-041:启用窗口 + 当前消耗;platform 汇总,tier/user 为每人限额)",
    tag: adminTag,
    auth: true,
    response: BudgetSnapshotSchema,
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
    summary: "保存 skill 配置覆盖(三段 system/json 字段描述/正反例/模板/格式/参数;字段 null=还原代码默认)",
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
