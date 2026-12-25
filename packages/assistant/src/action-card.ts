/**
 * 确认卡的形状(ADR-088、ADR-089、ADR-096):接口契约和服务端共用,单独一个文件,契约入口只带它不带工具。
 */
import { z } from "zod";

export const ACTION_KINDS = ["l10n_translate", "media_generate", "prompts_write"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

/** 按挑池顺序会先扣的额度池和它现在的余额 */
const PoolSchema = z.object({ name: z.string(), balanceMpt: z.number().int() });

/**
 * 交给创作者电脑上的 Codex 来做(接入我的 Codex 第四期,ADR-092):这一项不扣点数。
 * 卡上可以「改用平台模型」:那时的预估点数、先扣的额度池、够不够(媒体生成按各项的 platformMpt 重算合计)
 */
export const LocalPlanSchema = z.object({
  device: z.string().nullable(),
  online: z.boolean(),
  platformMpt: z.number().int().nullable(),
  pool: PoolSchema.nullable(),
  short: z.boolean(),
});
export type LocalPlan = z.infer<typeof LocalPlanSchema>;

/** 确认卡的内容(工具结果的 details.action);点数都是千分之一点 */
export const TranslateProposalSchema = z.object({
  kind: z.literal("l10n_translate"),
  lang: z.string(),
  langName: z.string(),
  /** 要译的条数和原文字数 */
  count: z.number().int(),
  chars: z.number().int(),
  /** 分几批调翻译技能(一批一次模型调用) */
  batches: z.number().int(),
  /** 预估点数(按技能现在的默认模型、乘了模型折扣) */
  estimateMpt: z.number().int(),
  /** 按挑池顺序会先扣的额度池和它现在的余额;没有能用的为 null */
  pool: PoolSchema.nullable(),
  /** 能用的额度池里没有一个够付预估 */
  short: z.boolean(),
  /** 交给我的 Codex 译(这时 estimateMpt 为 0、pool 为空);没有时用平台模型 */
  local: LocalPlanSchema.nullable().optional(),
});
export type TranslateProposal = z.infer<typeof TranslateProposalSchema>;

// ---------- 媒体生成(第三期,ADR-089) ----------

/** 按拍或台词生成的:frame 出首帧图;video 生成视频;voice 台词配音。出首帧和出视频各自一张卡,不串成一次 */
export const SHOT_MEDIA_KINDS = ["frame", "video", "voice"] as const;
/** 按设定条目生成的(ADR-096):anchor 人物的定妆照;imageset 设定图(人物的头像和四个朝向、场景的定场图、物品的本体图) */
export const ENTITY_MEDIA_KINDS = ["anchor", "imageset"] as const;
export const MEDIA_KINDS = [...SHOT_MEDIA_KINDS, ...ENTITY_MEDIA_KINDS] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];
export type EntityMediaKind = (typeof ENTITY_MEDIA_KINDS)[number];
export const isEntityMedia = (k: MediaKind): k is EntityMediaKind => (ENTITY_MEDIA_KINDS as readonly MediaKind[]).includes(k);

/**
 * 和手动批量生成同一套确认项(方案「生成前的检查」):缺省 noImage、unusable 跳过;prefer 没有缺省,有这一类时必须选。
 * noAnchor:人物还没有定妆照就出其他角度,缺省跳过(没有参考,几张图里的人不像同一个)
 */
export const MediaAnswersSchema = z.object({
  noImage: z.enum(["skip", "go"]).optional(),
  unusable: z.enum(["skip", "drop"]).optional(),
  prefer: z.enum(["frames", "refs"]).optional(),
  noAnchor: z.enum(["skip", "go"]).optional(),
}).strict();
export type MediaAnswers = z.infer<typeof MediaAnswersSchema>;

/**
 * 卡上的一项(一拍、一句台词或一个设定条目):
 * go 直接生成;noImage 一张图都不带、unusable 接了用不上的图、prefer 首尾帧和参考图都接了、noAnchor 人物还没有定妆照,这几类按卡上的回答;
 * blocked 生成不了;skip 不用出图(首帧口接的是上传的图或设定图);done 已经有了或正在出(没点名要重出);noVoice 缺音色、句子不在了
 */
export const MEDIA_ITEM_CATEGORIES = ["go", "noImage", "unusable", "prefer", "noAnchor", "blocked", "skip", "done", "noVoice"] as const;
export type MediaItemCategory = (typeof MEDIA_ITEM_CATEGORIES)[number];

export const MediaItemSchema = z.object({
  /** 首帧、视频、配音:哪一镜的哪一拍 */
  shotId: z.string().optional(),
  beatId: z.string().optional(),
  /** 配音:台词 id */
  lineId: z.string().optional(),
  /** 定妆照、设定图:哪个设定条目,出哪几个格子 */
  entityId: z.string().optional(),
  slots: z.array(z.string()).optional(),
  /** 用户点名要的(已经有了也重出) */
  named: z.boolean().optional(),
  /** 「分镜标题」第 N 拍(第 M 句);设定条目写名字 */
  label: z.string(),
  category: z.enum(MEDIA_ITEM_CATEGORIES),
  message: z.string().optional(),
  /** 配音:这句的原文(截短) */
  text: z.string().optional(),
  /** 出几张图(首帧、定妆照、设定图)、几秒(视频)、几个字(配音) */
  amount: z.number().int(),
  /** 标价和折后的预估点数(按挑中的额度池);算不出时为 null */
  estimateListMpt: z.number().int().nullable(),
  estimateMpt: z.number().int().nullable(),
  /** 在创作者电脑上出(我的 Codex):estimateMpt 为 0;platformMpt 是改用平台模型时的预估 */
  local: z.boolean().optional(),
  platformMpt: z.number().int().nullable().optional(),
});
export type MediaItem = z.infer<typeof MediaItemSchema>;

export const MediaProposalSchema = z.object({
  kind: z.literal("media_generate"),
  media: z.enum(MEDIA_KINDS),
  /** 涉及的分镜(卡上的标题;确认时查这几镜有没有没应用的改动);定妆照和设定图为空 */
  shots: z.array(z.object({ id: z.string(), title: z.string() })),
  /** 涉及的设定条目(定妆照、设定图;确认时同样查有没有没应用的改动) */
  entities: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  items: z.array(MediaItemSchema),
  /** 卡上先选好的回答(没说的按手动批量生成的缺省;模型可以照用户的话先选好),用户在卡上还能改 */
  answers: MediaAnswersSchema,
  /** 按卡上先选好的回答:生成几项、合计预估点数 */
  count: z.number().int(),
  estimateMpt: z.number().int(),
  pool: PoolSchema.nullable(),
  short: z.boolean(),
  /** 出卡时这几镜还有暂存的改动:要先应用或放弃,才能确认生成 */
  pending: z.boolean(),
  /** 有的项交给我的 Codex 出(第四期);没有时为空 */
  local: LocalPlanSchema.nullable().optional(),
});
export type MediaProposal = z.infer<typeof MediaProposalSchema>;

// ---------- 批量写视频提示词(ADR-096) ----------

export const PromptsProposalSchema = z.object({
  kind: z.literal("prompts_write"),
  shots: z.array(z.object({ id: z.string(), title: z.string() })),
  /** 要写的拍;why:none 还没有、stale AI 写过之后剧本改了、redo 已经有了要重写 */
  beats: z.array(z.object({ shotId: z.string(), beatId: z.string(), label: z.string(), why: z.enum(["none", "stale", "redo"]) })),
  /** 不动的:用户自己写的、AI 写的还对得上剧本的,各几拍 */
  own: z.number().int(),
  fresh: z.number().int(),
  /** 用户对写法的要求 */
  note: z.string().optional(),
  count: z.number().int(),
  estimateMpt: z.number().int(),
  pool: PoolSchema.nullable(),
  short: z.boolean(),
  local: LocalPlanSchema.nullable().optional(),
});
export type PromptsProposal = z.infer<typeof PromptsProposalSchema>;

export const ActionProposalSchema = z.discriminatedUnion("kind", [TranslateProposalSchema, MediaProposalSchema, PromptsProposalSchema]);
export type ActionProposal = z.infer<typeof ActionProposalSchema>;

/** 同一种卡的范围:后面又出了同一范围的卡,前面那张就过期了 */
export function proposalScope(p: ActionProposal): string {
  if (p.kind === "l10n_translate") return `l10n_translate:${p.lang}`;
  if (p.kind === "prompts_write") return "prompts_write";
  return `media_generate:${p.media}:${[...p.shots, ...(p.entities ?? [])].map((s) => s.id).sort().join(",")}`;
}

/** 这一项按回答会不会生成 */
export function mediaItemGoes(item: Pick<MediaItem, "category">, answers: MediaAnswers): boolean {
  switch (item.category) {
    case "go": return true;
    case "noImage": return answers.noImage === "go";
    case "unusable": return answers.unusable === "drop";
    case "prefer": return !!answers.prefer;
    case "noAnchor": return answers.noAnchor === "go";
    default: return false;
  }
}

/**
 * 按回答合计:生成几项、几张 / 几秒 / 几个字、预估点数(算不出的项不计)。
 * platform = 卡上选了「改用平台模型」:交给我的 Codex 的项按 platformMpt 算
 */
export function mediaTotals(items: readonly MediaItem[], answers: MediaAnswers, platform = false): { count: number; amount: number; estimateMpt: number } {
  let count = 0, amount = 0, estimateMpt = 0;
  for (const it of items) {
    if (!mediaItemGoes(it, answers)) continue;
    count++;
    amount += it.amount;
    estimateMpt += (platform && it.local ? it.platformMpt : it.estimateMpt) ?? 0;
  }
  return { count, amount, estimateMpt };
}

/** 要用户在卡上选怎么办的几类 */
export const MEDIA_ASK_KINDS = ["prefer", "unusable", "noImage", "noAnchor"] as const;
export type MediaAskKind = (typeof MEDIA_ASK_KINDS)[number];

/** 卡上有哪几类要用户选 */
export function mediaAsks(items: readonly Pick<MediaItem, "category">[]): MediaAskKind[] {
  const set = new Set(items.map((i) => i.category));
  return MEDIA_ASK_KINDS.filter((k) => set.has(k));
}
