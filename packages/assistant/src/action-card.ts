/**
 * 确认卡的形状(ADR-088、ADR-089):接口契约和服务端共用,单独一个文件,契约入口只带它不带工具。
 */
import { z } from "zod";

export const ACTION_KINDS = ["l10n_translate", "media_generate"] as const;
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

/** frame 出首帧图;video 生成视频;voice 台词配音。出首帧和出视频各自一张卡,不串成一次 */
export const MEDIA_KINDS = ["frame", "video", "voice"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** 和手动批量生成同一套确认项(方案「生成前的检查」):缺省 noImage、unusable 跳过;prefer 没有缺省,有这一类时必须选 */
export const MediaAnswersSchema = z.object({
  noImage: z.enum(["skip", "go"]).optional(),
  unusable: z.enum(["skip", "drop"]).optional(),
  prefer: z.enum(["frames", "refs"]).optional(),
}).strict();
export type MediaAnswers = z.infer<typeof MediaAnswersSchema>;

/**
 * 卡上的一项(一拍或一句台词):
 * go 直接生成;noImage 一张图都不带、unusable 接了用不上的图、prefer 首尾帧和参考图都接了,这三类按卡上的回答;
 * blocked 生成不了;skip 不用出图(首帧口接的是上传的图或设定图);done 已经配好音(原文没变,没点名就不重配);noVoice 缺音色、句子不在了
 */
export const MEDIA_ITEM_CATEGORIES = ["go", "noImage", "unusable", "prefer", "blocked", "skip", "done", "noVoice"] as const;
export type MediaItemCategory = (typeof MEDIA_ITEM_CATEGORIES)[number];

export const MediaItemSchema = z.object({
  shotId: z.string(),
  beatId: z.string(),
  /** 配音:台词 id */
  lineId: z.string().optional(),
  /** 配音:用户点名要配的(已经配过也重配) */
  named: z.boolean().optional(),
  /** 「分镜标题」第 N 拍(第 M 句) */
  label: z.string(),
  category: z.enum(MEDIA_ITEM_CATEGORIES),
  message: z.string().optional(),
  /** 配音:这句的原文(截短) */
  text: z.string().optional(),
  /** 出几张图(首帧)、几秒(视频)、几个字(配音) */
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
  /** 涉及的分镜(卡上的标题;确认时查这几镜有没有没应用的改动) */
  shots: z.array(z.object({ id: z.string(), title: z.string() })),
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

export const ActionProposalSchema = z.discriminatedUnion("kind", [TranslateProposalSchema, MediaProposalSchema]);
export type ActionProposal = z.infer<typeof ActionProposalSchema>;

/** 同一种卡的范围:后面又出了同一范围的卡,前面那张就过期了 */
export function proposalScope(p: ActionProposal): string {
  return p.kind === "l10n_translate" ? `l10n_translate:${p.lang}` : `media_generate:${p.media}:${p.shots.map((s) => s.id).sort().join(",")}`;
}

/** 这一项按回答会不会生成 */
export function mediaItemGoes(item: Pick<MediaItem, "category">, answers: MediaAnswers): boolean {
  switch (item.category) {
    case "go": return true;
    case "noImage": return answers.noImage === "go";
    case "unusable": return answers.unusable === "drop";
    case "prefer": return !!answers.prefer;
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

/** 卡上有哪几类要用户选 */
export function mediaAsks(items: readonly Pick<MediaItem, "category">[]): Array<"noImage" | "unusable" | "prefer"> {
  const set = new Set(items.map((i) => i.category));
  return (["prefer", "unusable", "noImage"] as const).filter((k) => set.has(k));
}
