/**
 * AI 管理面契约:渠道与模型 /api/admin/ai/*(ADR-082)、技能 /api/admin/ai/skills(ADR-083)(用量与对账在 usage.ts,套餐与额度池在 credits.ts)
 * + 创作端 skill 执行 /api/creator/projects/{id}/ai*。
 * 密钥只写不读:任何响应只有 apiKeyMasked。
 */
import { z } from "zod";
import { defineEndpoint } from "./common";
import { CurrencySchema, PriceTableSchema } from "./price-table";
import { SKILL_CATEGORIES } from "@actiwave/db/skills";
import { COMPACT_THRESHOLD_MIN, CONTEXT_WINDOW_MAX, CONTEXT_WINDOW_MIN } from "@actiwave/assistant/contract";

/** 压缩阈值的规则(ADR-093),后台模型页和服务端用同一份 */
export { autoCompactThreshold, COMPACT_THRESHOLD_MIN, compactThresholdProblem, CONTEXT_WINDOW_MAX, CONTEXT_WINDOW_MIN } from "@actiwave/assistant/contract";

/** 技能清单(代码定义,后台和任务显示名字用) */
export { SKILL_CATALOG, SKILL_CATEGORIES, SKILL_CATEGORY_LABEL, skillLabel, skillOf } from "@actiwave/db/skills";
export type { SkillCatalogEntry, SkillCategory, SkillModality } from "@actiwave/db/skills";

// ---------- schema ----------

/** 渠道协议(@actiwave/llm createChatProvider、@actiwave/generation 工厂支持的取值;aicloud 接了文本、视频(ADR-078)和 MiniMax-H3-Image 出图) */
export const AI_PROTOCOLS = ["minimax", "anthropic", "aicloud", "mock"] as const;
export type AiProtocol = (typeof AI_PROTOCOLS)[number];

/** 「创作者本机」渠道(ADR-092)的设置:后台能调的范围 */
export const CreatorLocalOptionsSchema = z.object({
  /** 一次文字任务最长等多少秒(含排队) */
  textTimeoutSec: z.number().int().min(30).max(1800),
  /** 一次出图任务最长等多少秒(从电脑领走算起) */
  imageTimeoutSec: z.number().int().min(60).max(3600),
  /** 每台电脑同时处理几个文字任务(小秘书的一步也算文字) */
  textLanes: z.number().int().min(1).max(4),
  /** 每台电脑同时出几张图 */
  imageLanes: z.number().int().min(1).max(2),
  /** 电脑不在线时任务在队列里等多少秒,过了就以失败结束(不扣点数) */
  offlineWaitSec: z.number().int().min(0).max(600),
});
export type CreatorLocalOptions = z.infer<typeof CreatorLocalOptionsSchema>;

/** 「创作者本机」渠道的概况:连着的电脑、开了「自带模型」的套餐、最近 24 小时的任务 */
export const CreatorLocalChannelSchema = z.object({
  options: CreatorLocalOptionsSchema,
  devices: z.object({ linked: z.number().int(), online: z.number().int() }),
  plans: z.array(z.object({ id: z.string().uuid(), name: z.string(), users: z.number().int() })),
  day: z.object({
    /** 交给电脑的任务(不算取消的) */
    jobs: z.number().int(),
    failed: z.number().int(),
    reasons: z.array(z.object({ code: z.string(), label: z.string(), n: z.number().int() })),
  }),
  /** 连接器:服务端随包的最新版、能领任务的最低版本 */
  link: z.object({ version: z.string(), minVersion: z.string() }),
});
export type CreatorLocalChannel = z.infer<typeof CreatorLocalChannelSchema>;

/** 渠道(ADR-082):密钥只写不读,只有掩码 */
export const AiChannelInfoSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  vendor: z.string(),
  protocol: z.string(),
  baseUrl: z.string(),
  apiKeyMasked: z.string(),
  keyUpdatedAt: z.string(),
  currency: CurrencySchema,
  enabled: z.boolean(),
  /** 连续失败次数 */
  failStreak: z.number().int(),
  /** 冷却到何时(没在冷却为 null) */
  cooldownUntil: z.string().nullable(),
  lastError: z.string().nullable(),
  lastErrorAt: z.string().nullable(),
  /** 绑定的模型个数(有模型时协议不能改、渠道不能删) */
  modelCount: z.number().int(),
  /** 有过调用记录(有就不能删、币种不能改) */
  used: z.boolean(),
  createdAt: z.string(),
  /** 平台内置的渠道(「创作者本机」):不能删,协议、地址、密钥、币种不能改 */
  builtin: z.boolean(),
  /** 「创作者本机」渠道的概况;其他渠道为 null */
  local: CreatorLocalChannelSchema.nullable(),
});
export type AiChannelInfo = z.infer<typeof AiChannelInfoSchema>;

export const AiChannelCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(50),
    vendor: z.string().trim().max(50).default(""),
    protocol: z.enum(AI_PROTOCOLS),
    baseUrl: z.string().trim().min(1).max(500),
    apiKey: z.string().min(1).max(500),
    currency: CurrencySchema.default("CNY"),
  })
  .strict();
export type AiChannelCreateInput = z.input<typeof AiChannelCreateSchema>;

/** 就地改渠道:只带要改的项;apiKey 是换新密钥(只写) */
export const AiChannelUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(50).optional(),
    vendor: z.string().trim().max(50).optional(),
    protocol: z.enum(AI_PROTOCOLS).optional(),
    baseUrl: z.string().trim().min(1).max(500).optional(),
    apiKey: z.string().min(1).max(500).optional(),
    currency: CurrencySchema.optional(),
    enabled: z.boolean().optional(),
    /** 协议专属设置(只有「创作者本机」有):只带要改的项 */
    options: CreatorLocalOptionsSchema.partial().strict().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "至少改一项");
export type AiChannelUpdateInput = z.infer<typeof AiChannelUpdateSchema>;

/** 测试连通的结果:chat = 用渠道上的文本模型发了一条极短的请求;probe = 只调了查询接口(不产生费用) */
export const AiChannelTestResultSchema = z.object({
  ok: z.boolean(),
  kind: z.enum(["chat", "probe"]),
  latencyMs: z.number().int(),
  message: z.string(),
});
export type AiChannelTestResult = z.infer<typeof AiChannelTestResultSchema>;

export const AI_MODEL_SCOPES = ["creator", "internal", "offline"] as const;
export const AiModelScopeSchema = z.enum(AI_MODEL_SCOPES);
export type AiModelScope = z.infer<typeof AiModelScopeSchema>;
export const AiModalitySchema = z.enum(["chat", "image", "audio", "video", "embedding"]);
export type AiModality = z.infer<typeof AiModalitySchema>;

/** 模型(ADR-082):绑定一个渠道,标识创建后不能改 */
export const AiModelInfoSchema = z.object({
  key: z.string(),
  name: z.string(),
  modality: AiModalitySchema,
  channelId: z.string().uuid(),
  channelName: z.string(),
  protocol: z.string(),
  upstream: z.string(),
  /** 成本价目(渠道币种的微元) */
  cost: PriceTableSchema,
  costVersion: z.string(),
  currency: CurrencySchema,
  scope: AiModelScopeSchema,
  note: z.string().nullable(),
  sort: z.number().int(),
  /** 能用来受理新调用:没下线、渠道启用、渠道没在冷却 */
  usable: z.boolean(),
  /** 能力表里的分档(视频的分辨率、按条计价的时长),配价时用;认不出的模型为空 */
  tiers: z.object({ resolutions: z.array(z.string()), durations: z.array(z.number().int()) }),
  /** 能力表认不认识这个模型(视频、图片认不出的不能开放给创作者) */
  known: z.boolean(),
  /** 模型顺序里有它的技能(技能键) */
  skills: z.array(z.string()),
  /** 以它为默认模型的技能(技能键) */
  defaultFor: z.array(z.string()),
  /** 有过调用记录(有就不能删) */
  used: z.boolean(),
  createdAt: z.string(),
  /** 售价(ADR-085):定法、系数(千分比,null = 平台默认)、当前售价价目(千分之一点)和版本、模型折扣 */
  priceMode: z.enum(["coefficient", "manual"]),
  priceCoefficientPermille: z.number().int().nullable(),
  sale: PriceTableSchema.or(z.array(z.any()).length(0)),
  saleVersion: z.string(),
  discountPermille: z.number().int(),
  /** 模型折扣的到期时间(空 = 一直有效;过期后按不打折算) */
  discountUntil: z.string().nullable(),
  /** 售价倍率(售价 ÷ 成本,千分比);手填的取最低的一个单价;算不出为 null */
  ratioPermille: z.number().int().nullable(),
  /** 折后会低于成本(售价倍率 × 折扣 < 1) */
  belowCost: z.boolean(),
  /** 上下文长度和压缩阈值(token,ADR-093),只有文本模型有;null = 没填,用自动的 */
  contextWindow: z.number().int().nullable(),
  compactThreshold: z.number().int().nullable(),
  /** 没填上下文长度时用的值:平台认得的,认不出的按保守的默认值 */
  autoContextWindow: z.number().int(),
});
export type AiModelInfo = z.infer<typeof AiModelInfoSchema>;

/** 售价的一版(ADR-085,只追加;账本记版本号) */
export const AiPriceVersionSchema = z.object({
  version: z.string(),
  mode: z.enum(["coefficient", "manual"]),
  /** 按系数时用的系数和汇率(千分比);手填为空 */
  coefficientPermille: z.number().int().nullable(),
  usdRatePermille: z.number().int().nullable(),
  /** 千分之一点的价目 */
  table: PriceTableSchema.or(z.array(z.any()).length(0)),
  createdAt: z.string(),
  /** 操作人昵称;迁移或系统重算为空 */
  createdBy: z.string().nullable(),
});
export type AiPriceVersion = z.infer<typeof AiPriceVersionSchema>;

export const AiModelKeySchema = z.string().max(64).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "标识只能用小写字母、数字和连字符,如 minimax-h3-jdo");

/** 上下文长度和压缩阈值(ADR-093),只有文本模型能填;两者配不配得上在服务端按生效的上下文长度再查一次 */
const AiModelContextFields = {
  contextWindow: z.number().int().min(CONTEXT_WINDOW_MIN).max(CONTEXT_WINDOW_MAX).nullable().optional(),
  compactThreshold: z.number().int().min(COMPACT_THRESHOLD_MIN).max(CONTEXT_WINDOW_MAX).nullable().optional(),
};

export const AiModelCreateSchema = z
  .object({
    key: AiModelKeySchema,
    name: z.string().trim().min(1).max(60),
    modality: AiModalitySchema,
    channelId: z.string().uuid(),
    upstream: z.string().trim().min(1).max(200),
    cost: PriceTableSchema,
    scope: AiModelScopeSchema.default("internal"),
    note: z.string().trim().max(60).nullable().optional(),
    ...AiModelContextFields,
  })
  .strict();
export type AiModelCreateInput = z.input<typeof AiModelCreateSchema>;

/** 改模型:标识、渠道、上游模型名、模态不能改(要换渠道用「复制到其他渠道」) */
export const AiModelUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    cost: PriceTableSchema.optional(),
    scope: AiModelScopeSchema.optional(),
    note: z.string().trim().max(60).nullable().optional(),
    sort: z.number().int().min(0).max(100_000).optional(),
    /** 售价(ADR-085):按系数(系数 null = 平台默认)或手填(sale 是千分之一点的价目) */
    priceMode: z.enum(["coefficient", "manual"]).optional(),
    priceCoefficientPermille: z.number().int().min(1).max(100_000).nullable().optional(),
    sale: PriceTableSchema.optional(),
    discountPermille: z.number().int().min(0).max(1000).optional(),
    discountUntil: z.iso.datetime({ offset: true }).nullable().optional(),
    ...AiModelContextFields,
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "至少改一项");
export type AiModelUpdateInput = z.infer<typeof AiModelUpdateSchema>;

/** 复制到其他渠道:同一个上游模型、同样的成本价和说明,在另一个渠道上登记成新模型(开放范围从「仅限技能内部」开始) */
export const AiModelCopySchema = z
  .object({ channelId: z.string().uuid(), key: AiModelKeySchema, name: z.string().trim().min(1).max(60) })
  .strict();
export type AiModelCopyInput = z.infer<typeof AiModelCopySchema>;


/** 提示词字段(技能详情页的编辑器;生效视图 = 代码默认与后台覆盖逐字段合并) */
export const AiSkillPromptSchema = z.object({
  /** user 模板可用变量(渲染逻辑在代码,后台只引用) */
  vars: z.array(z.string()),
  systemBackground: z.string(),
  systemOutput: z.string(),
  /** json 格式的字段级产物描述(字段名代码写死,与消费端 schema 一致;text 格式为空数组) */
  jsonFields: z.array(z.object({ name: z.string(), desc: z.string() })),
  systemForbidden: z.string(),
  examplePos: z.string(),
  exampleNeg: z.string(),
  /** 图片类技能:模板只渲染成生图提示词,不发消息组(system 配置不参与生图) */
  systemless: z.boolean(),
  userTemplate: z.string(),
  format: z.enum(["text", "json"]),
  overridden: z.object({
    systemBackground: z.boolean(),
    systemOutput: z.boolean(),
    jsonFieldDescs: z.boolean(),
    systemForbidden: z.boolean(),
    examplePos: z.boolean(),
    exampleNeg: z.boolean(),
    userTemplate: z.boolean(),
    format: z.boolean(),
  }),
});
export type AiSkillPrompt = z.infer<typeof AiSkillPromptSchema>;

/** 技能模型顺序里的一项 */
export const AiSkillModelSchema = z.object({
  key: z.string(),
  name: z.string(),
  channelName: z.string(),
  scope: AiModelScopeSchema,
  /** 现在能用来受理:没下线、渠道启用、渠道没在冷却 */
  usable: z.boolean(),
  /** 已下线(模型下线或渠道停用) */
  offline: z.boolean(),
});
export type AiSkillModel = z.infer<typeof AiSkillModelSchema>;

/** 技能(ADR-083):清单在代码,后台配模型顺序、默认模型、创作者能否自选、参数和提示词 */
export const AiSkillInfoSchema = z.object({
  key: z.string(),
  label: z.string(),
  category: z.enum(SKILL_CATEGORIES),
  modality: z.enum(["chat", "image", "video", "audio"]),
  summary: z.string(),
  /** 创作端有这个技能的模型选择器 */
  creatorPick: z.boolean(),
  /** 共用另一个技能的选择器(写画面提示词跟写视频提示词) */
  pickWith: z.string().nullable(),
  /** 还没有调用入口时的说明(小秘书上线前) */
  pending: z.string().nullable(),
  /** 模型顺序(列表顺序,不是调用顺序;调用时默认排第一) */
  models: z.array(AiSkillModelSchema),
  defaultModel: z.string().nullable(),
  creatorChoice: z.boolean(),
  /** 允许使用创作者的 Codex(ADR-092,不进模型顺序、不参与自动切换);文字、出图和小秘书技能才有,其余为 null */
  allowCreatorLocal: z.boolean().nullable(),
  /** 文本技能的参数:后台设的值(null = 用代码默认)和代码默认;其他技能为 null */
  params: z
    .object({ maxTokens: z.number().int().nullable(), temperature: z.number().nullable(), defaultMaxTokens: z.number().int(), defaultTemperature: z.number() })
    .nullable(),
  /** 可改提示词的技能才有 */
  prompt: AiSkillPromptSchema.nullable(),
  /** 所在的额度池(ADR-085):包含这个技能的额度池类型,以及它在两个发起方挑池顺序里的位置(null = 这一方不用它) */
  pools: z.array(z.object({ id: z.string().uuid(), name: z.string(), kind: z.enum(["normal", "compensation"]),
    manualRank: z.number().int().nullable(), assistantRank: z.number().int().nullable(),
    /** 发放方式摘要(「按日发放 · 内测创作者、免费」) */
    grant: z.string() })),
  /** 最近 7 天:调用、失败、平均每次实扣点数、合计点数 */
  recent: z.object({ calls: z.number().int(), failed: z.number().int(), avgMpt: z.number().int().nullable(), totalMpt: z.number().int(), costMilli: z.number().int() }),
});
export type AiSkillInfo = z.infer<typeof AiSkillInfoSchema>;

const PromptText = z.string().max(20000).nullable().optional();

/** 改技能:没给的字段不动;参数和提示词字段给 null = 还原代码默认 */
export const AiSkillUpdateSchema = z
  .object({
    /** 模型顺序(整串替换);给了就要同时给 defaultModel */
    models: z.array(AiModelKeySchema).max(20).optional(),
    defaultModel: AiModelKeySchema.nullable().optional(),
    creatorChoice: z.boolean().optional(),
    allowCreatorLocal: z.boolean().optional(),
    maxTokens: z.number().int().min(16).max(32000).nullable().optional(),
    temperature: z.number().min(0).max(2).nullable().optional(),
    prompt: z
      .object({
        systemBackground: PromptText,
        systemOutput: PromptText,
        systemForbidden: PromptText,
        jsonFieldDescs: z.record(z.string(), z.string().max(20000)).nullable().optional(),
        examplePos: PromptText,
        exampleNeg: PromptText,
        userTemplate: PromptText,
        format: z.enum(["text", "json"]).nullable().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type AiSkillUpdateInput = z.infer<typeof AiSkillUpdateSchema>;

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
    path: "/api/admin/ai/channels",
    summary: "渠道列表(密钥掩码,永不回传明文;带健康状态)",
    tag: adminTag,
    auth: true,
    response: z.object({ items: z.array(AiChannelInfoSchema) }),
    successStatus: 200,
  }),
  defineEndpoint({
    method: "POST",
    path: "/api/admin/ai/channels",
    summary: "新建渠道(密钥加密落库)",
    tag: adminTag,
    auth: true,
    body: AiChannelCreateSchema,
    response: z.object({ id: z.string().uuid() }),
    successStatus: 201,
    extraErrors: { 409: "渠道名称重复" },
  }),
  defineEndpoint({
    method: "PATCH",
    path: "/api/admin/ai/channels/{id}",
    summary: "就地改渠道(名称、供应商、地址、换密钥、币种、启停);换密钥立即生效,在途任务用新密钥续查",
    tag: adminTag,
    auth: true,
    params: { id: z.uuid() },
    body: AiChannelUpdateSchema,
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
    extraErrors: { 400: "绑定了模型时不能改协议;有调用记录后不能改币种", 404: "渠道不存在", 409: "渠道名称重复" },
  }),
  defineEndpoint({
    method: "POST",
    path: "/api/admin/ai/channels/{id}/test",
    summary: "测试连通:有文本模型发一条极短请求,否则只调查询接口(不产生费用)",
    tag: adminTag,
    auth: true,
    params: { id: z.uuid() },
    response: AiChannelTestResultSchema,
    successStatus: 200,
    extraErrors: { 404: "渠道不存在" },
  }),
  defineEndpoint({
    method: "DELETE",
    path: "/api/admin/ai/channels/{id}",
    summary: "删除渠道(只有没绑定模型、没有调用记录的能删;否则停用)",
    tag: adminTag,
    auth: true,
    params: { id: z.uuid() },
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
    extraErrors: { 400: "绑定了模型或有调用记录", 404: "渠道不存在" },
  }),
  defineEndpoint({
    method: "GET",
    path: "/api/admin/ai/models",
    summary: "模型列表(含成本价、开放范围、能用的技能)",
    tag: adminTag,
    auth: true,
    response: z.object({ items: z.array(AiModelInfoSchema) }),
    successStatus: 200,
  }),
  defineEndpoint({
    method: "POST",
    path: "/api/admin/ai/models",
    summary: "新增模型(绑定一个渠道,标识创建后不能改)",
    tag: adminTag,
    auth: true,
    body: AiModelCreateSchema,
    response: z.object({ key: z.string() }),
    successStatus: 201,
    extraErrors: { 400: "价目不合规或能力表不认识却要开放给创作者", 409: "标识已存在,或这个渠道上已经有这个上游模型" },
  }),
  defineEndpoint({
    method: "PATCH",
    path: "/api/admin/ai/models/{key}",
    summary: "改模型的显示名、成本价、开放范围、说明、排序(价格对之后受理的调用生效)",
    tag: adminTag,
    auth: true,
    params: { key: z.string() },
    body: AiModelUpdateSchema,
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
    extraErrors: { 400: "价目不合规或能力表不认识却要开放给创作者", 404: "模型不存在" },
  }),
  defineEndpoint({
    method: "GET",
    path: "/api/admin/ai/models/{key}/prices",
    summary: "模型的售价版本(新的在前,只追加)",
    tag: adminTag,
    auth: true,
    params: { key: z.string() },
    response: z.object({ items: z.array(AiPriceVersionSchema) }),
    successStatus: 200,
    extraErrors: { 404: "模型不存在" },
  }),
  defineEndpoint({
    method: "POST",
    path: "/api/admin/ai/models/{key}/copy",
    summary: "复制到其他渠道(同一个上游模型登记成另一个模型)",
    tag: adminTag,
    auth: true,
    params: { key: z.string() },
    body: AiModelCopySchema,
    response: z.object({ key: z.string() }),
    successStatus: 201,
    extraErrors: { 400: "目标渠道协议不同", 404: "模型或渠道不存在", 409: "标识已存在,或目标渠道上已经有这个上游模型" },
  }),
  defineEndpoint({
    method: "DELETE",
    path: "/api/admin/ai/models/{key}",
    summary: "删除模型(只有从没用过、没有技能指向它的能删;否则下线)",
    tag: adminTag,
    auth: true,
    params: { key: z.string() },
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
    extraErrors: { 400: "有调用记录或有技能指向它", 404: "模型不存在" },
  }),
  defineEndpoint({
    method: "GET",
    path: "/api/admin/ai/skills",
    summary: "技能列表(清单在代码;每个技能的模型顺序、默认模型、创作者能否自选、参数和提示词)",
    tag: adminTag,
    auth: true,
    response: z.object({ items: z.array(AiSkillInfoSchema) }),
    successStatus: 200,
  }),
  defineEndpoint({
    method: "PATCH",
    path: "/api/admin/ai/skills/{skill}",
    summary: "改技能:模型顺序与默认模型、创作者能否自选、参数、提示词(没给的不动,null = 还原代码默认)",
    tag: adminTag,
    auth: true,
    params: { skill: z.string().min(1).max(100) },
    body: AiSkillUpdateSchema,
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
    extraErrors: { 400: "模型不存在、模态不对、默认模型不在顺序里或已下线", 404: "未知技能(清单由代码决定)" },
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
