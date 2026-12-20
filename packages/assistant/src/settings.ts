/**
 * 小秘书的全局设置(c_assistant_control 的 settings 列,ADR-086):各项限额与默认值、总开关。
 * 代码里每项都有默认值;库里没有、缺字段或某一项不合法时,那一项按默认值走,不影响其他项。
 * 每一轮开始时把当时的设置抄一份到运行记录上(限额快照):中途改设置不影响正在跑的轮次。
 */
import { z } from "zod";

export const ASSISTANT_EFFORT_VALUES = ["low", "medium", "high"] as const;
export type AssistantEffort = (typeof ASSISTANT_EFFORT_VALUES)[number];

/** 按套餐覆盖的三项:步数上限、每轮费用软上限、自定义人设名额 */
export const PlanLimitOverrideSchema = z.object({
  maxSteps: z.number().int().min(1).max(64).optional(),
  turnCostLimitMilli: z.number().int().min(100).max(1_000_000).optional(),
  customPersonaSlots: z.number().int().min(0).max(10).optional(),
});
export type PlanLimitOverride = z.infer<typeof PlanLimitOverrideSchema>;

/** 每一项的校验与默认值;金额是人民币毫元(1 元 = 1000) */
export const ASSISTANT_SETTING_FIELDS = {
  /** 总开关:默认关。上线那次部署之后配好模型和价格再打开;出了问题先关掉 */
  enabled: z.boolean().default(false),
  /** 每轮最多几次模型调用 */
  maxSteps: z.number().int().min(1).max(64).default(16),
  /** 每轮费用软上限(对话与生成合计,按成本),到了停下来问是否继续 */
  turnCostLimitMilli: z.number().int().min(100).max(1_000_000).default(3000),
  /** 思考深度(渠道支持时传给模型) */
  effort: z.enum(ASSISTANT_EFFORT_VALUES).default("medium"),
  /** 每次模型调用的输出上限(token),预占按它估 */
  maxOutputTokens: z.number().int().min(512).max(64_000).default(8192),
  /** 全平台同时在跑的轮数 */
  platformConcurrency: z.number().int().min(1).max(64).default(4),
  /** 同一个用户同时在跑的轮数 */
  userConcurrency: z.number().int().min(1).max(8).default(1),
  /** 相同工具、相同参数、相同错误连续出现几次就中止本轮 */
  repeatErrorLimit: z.number().int().min(2).max(10).default(3),
  /** 线程累计到多少 tokens 时收尾(压成摘要开新段落) */
  compactThresholdTokens: z.number().int().min(20_000).max(1_000_000).default(150_000),
  /** 作品上下文不超过多少 tokens 时放整份剧本文件,超过只放摘要 */
  fullWorkContextTokens: z.number().int().min(2_000).max(200_000).default(30_000),
  /** 撤销保留期(天) */
  undoRetentionDays: z.number().int().min(1).max(365).default(30),
  /** 每个作品保留最近几个改动集可撤销 */
  undoKeepPerWork: z.number().int().min(1).max(500).default(50),
  /** 每个创作者能建几个自定义人设(已经建了的超出名额也照常能用,只是不能再建) */
  customPersonaSlots: z.number().int().min(0).max(10).default(3),
  /** 按套餐覆盖步数上限、费用软上限和自定义人设名额:套餐 id → 覆盖项 */
  planOverrides: z.record(z.string().uuid(), PlanLimitOverrideSchema).default({}),
} as const;

export const AssistantSettingsSchema = z.object(ASSISTANT_SETTING_FIELDS);
export type AssistantSettings = z.infer<typeof AssistantSettingsSchema>;

type SettingFields = typeof ASSISTANT_SETTING_FIELDS;
/**
 * 写入时的校验:所有项都可省,省掉的保持原值。
 * 不能用 AssistantSettingsSchema.partial():zod 4 会给省掉的项填上默认值,一次只改一项就把其他项全冲回默认(P-138)。
 */
export const AssistantSettingsPatchSchema = z.object(
  Object.fromEntries(Object.entries(ASSISTANT_SETTING_FIELDS).map(([key, schema]) => [key, schema.unwrap().optional()])) as {
    [K in keyof SettingFields]: z.ZodOptional<ReturnType<SettingFields[K]["unwrap"]>>;
  },
);
export type AssistantSettingsPatch = z.infer<typeof AssistantSettingsPatchSchema>;

/** 全部默认值 */
export function defaultSettings(): AssistantSettings {
  return AssistantSettingsSchema.parse({});
}

/**
 * 读库里的设置:逐项校验,不合法或缺的项用默认值;认不出的键丢掉。
 * 返回设置和被换成默认值的项(后台页面据此提示)。
 */
export function readSettings(raw: unknown): { settings: AssistantSettings; invalid: string[] } {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  const invalid: string[] = [];
  for (const [key, schema] of Object.entries(ASSISTANT_SETTING_FIELDS)) {
    const parsed = (schema as z.ZodType).safeParse(source[key]);
    if (parsed.success) out[key] = parsed.data;
    else {
      out[key] = (schema as z.ZodType).parse(undefined);
      invalid.push(key);
    }
  }
  return { settings: out as AssistantSettings, invalid };
}

/** 一轮实际用的限额(按套餐覆盖之后),抄进运行记录 */
export interface TurnLimits {
  maxSteps: number;
  turnCostLimitMilli: number;
  /** 创作者自己设的每轮点数上限(毫点,小秘书区 · 设置):设了就代替平台的费用软上限(可高可低);没设按 turnCostLimitMilli */
  turnPointLimitMpt?: number;
  effort: AssistantEffort;
  maxOutputTokens: number;
  repeatErrorLimit: number;
}

/** 创作者自设的每轮点数上限:1 到 1000 点(按毫点存) */
export const OWN_TURN_LIMIT_MIN_MPT = 1_000;
export const OWN_TURN_LIMIT_MAX_MPT = 1_000_000;

export function turnLimits(settings: AssistantSettings, planId?: string | null, ownLimitMpt?: number | null): TurnLimits {
  const override = planId ? settings.planOverrides[planId] : undefined;
  return {
    maxSteps: override?.maxSteps ?? settings.maxSteps,
    turnCostLimitMilli: override?.turnCostLimitMilli ?? settings.turnCostLimitMilli,
    ...(ownLimitMpt ? { turnPointLimitMpt: ownLimitMpt } : {}),
    effort: settings.effort,
    maxOutputTokens: settings.maxOutputTokens,
    repeatErrorLimit: settings.repeatErrorLimit,
  };
}

/** 这位创作者能建几个自定义人设(按套餐覆盖之后) */
export function personaSlots(settings: AssistantSettings, planId?: string | null): number {
  const override = planId ? settings.planOverrides[planId] : undefined;
  return override?.customPersonaSlots ?? settings.customPersonaSlots;
}
