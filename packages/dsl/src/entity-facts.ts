/**
 * 结构化设定字段(设计稿 P3):人物的身份、年龄、性格、经典台词,场景的位置、类型、设计关键词。
 * 存在 EntityCard.text(键开放的文本设定)里,和 profile 那段自由文字并存,都可以不填。
 * AI 用法:写台词 / 小传等叙事生成取全部字段;生成画面只取 visual 字段
 * (性格、台词不进画面提示词:台词里的引号容易诱发画面文字)。
 */
import type { EntityCard } from "./types";

export interface EntityFactField {
  /** EntityCard.text 的键(受控词表,跨端一致) */
  key: string;
  label: string;
  placeholder: string;
  max: number;
  /** 是否进画面提示词 */
  visual: boolean;
}

export const ENTITY_FACT_FIELDS: Record<EntityCard["type"], readonly EntityFactField[]> = {
  character: [
    { key: "identity", label: "身份", placeholder: "如：私家侦探、申报社记者", max: 40, visual: true },
    { key: "age", label: "年龄", placeholder: "如：二十七岁、中年", max: 20, visual: true },
    { key: "personality", label: "性格", placeholder: "如：冷静克制，嘴硬心软", max: 120, visual: false },
    { key: "quote", label: "经典台词", placeholder: "最能代表这个人物的一句话", max: 120, visual: false },
  ],
  scene: [
    { key: "location", label: "位置", placeholder: "如：法租界霞飞路尽头", max: 60, visual: true },
    { key: "kind", label: "类型", placeholder: "如：室外街巷、室内书房", max: 30, visual: true },
    { key: "keywords", label: "设计关键词", placeholder: "如：潮湿石板路、煤气灯、浓雾", max: 120, visual: true },
  ],
  item: [],
  custom: [],
};

/** 这一类实体的字段里填了的项(按字段顺序;空白不算) */
export function entityFacts(card: Pick<EntityCard, "type" | "text">, opts: { visualOnly?: boolean } = {}): Array<{ field: EntityFactField; value: string }> {
  const text = card.text ?? {};
  return ENTITY_FACT_FIELDS[card.type]
    .filter((f) => !opts.visualOnly || f.visual)
    .flatMap((field) => {
      const value = text[field.key]?.trim();
      return value ? [{ field, value }] : [];
    });
}

/** 拼成一行给提示词用:「身份:私家侦探;年龄:三十出头」;没填返回空串 */
export function entityFactsLine(card: Pick<EntityCard, "type" | "text">, opts: { visualOnly?: boolean } = {}): string {
  return entityFacts(card, opts)
    .map(({ field, value }) => `${field.label}:${value}`)
    .join(";");
}

/** 叙事用设定:结构化字段在前、自由文字在后(都没填返回空串) */
export function entityProfileText(card: Pick<EntityCard, "type" | "text" | "profile">): string {
  return [entityFactsLine(card), card.profile.trim()].filter(Boolean).join("\n");
}

/**
 * 整理要写入的结构化字段:只认本类型的键,trim、按字段上限截断、空值去掉;
 * 其他键(旧数据或外部剧本带来的)原样保留。全空返回 undefined(= 清除)。
 */
export function cleanEntityText(
  type: EntityCard["type"],
  next: Record<string, string> | null | undefined,
  prev?: Record<string, string>,
): Record<string, string> | undefined {
  const known = new Map(ENTITY_FACT_FIELDS[type].map((f) => [f.key, f]));
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(prev ?? {})) if (!known.has(k) && v.trim()) out[k] = v;
  for (const [k, field] of known) {
    const v = next?.[k]?.trim();
    if (v) out[k] = [...v].slice(0, field.max).join("");
  }
  return Object.keys(out).length ? out : undefined;
}
