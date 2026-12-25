/**
 * 设定图的提示词(ADR-098):「跟随档案」时按外观描述、资料、画风和后台的模板拼;改过的提示词原样发,只补上护栏。
 * 页面显示的「跟随档案」文字和发出去的是同一份。纯函数,单测覆盖。
 */
import { createHash } from "node:crypto";
import { ANCHOR_SLOT, entityFactsLine, type CodexImageSlot, type EntityCard } from "@actiwave/dsl";
import { renderTemplate, tidyPrompt } from "../llm/skills";
import { guardFramePrompt } from "./frame-prompt";

/** 其他角度照着定妆照画时追加的要求(参考图本身经 subject_reference 下发) */
export const ANCHOR_CONSISTENCY = "人物的相貌、发型、服装与参考图是同一个人,保持一致";

/** 人物的头像和四个朝向照着定妆照画;定妆照本身、场景和物品不带参考 */
export const needsAnchor = (type: EntityCard["type"], slot: string): boolean => type === "character" && slot !== ANCHOR_SLOT;

/** 档案里进画面的几段:外观描述优先,没写才截取简介(简介里的书名号、台词容易诱发画面文字);结构化字段总是带上 */
export function pictureVars(card: EntityCard, stylePrompt: string) {
  // 尾部标点、空白剥掉:模板占位后自带句读,叠加会出「。。」
  const tail = (s: string) => s.replace(/[。，,.、;；!！?？\s]+$/u, "");
  const visualPrompt = tail(card.visual.prompt.trim().slice(0, 500));
  const facts = tail(entityFactsLine(card, { visualOnly: true }));
  return {
    name: card.name,
    profile: [facts, visualPrompt ? "" : tail(card.profile.trim().slice(0, 300))].filter(Boolean).join(";"),
    visualPrompt,
    // 画风从作品继承(ADR-022:技能不写死画风)
    stylePrompt: tail(stylePrompt.trim()),
  };
}

/** 跟随档案的提示词。reference:这次照着定妆照画 */
export function followPrompt(card: EntityCard, slot: CodexImageSlot, opts: { template: string; stylePrompt: string; reference: boolean }): string {
  // tidyPrompt:没写外观、简介的条目会拼出「。。 ,」这类连着的标点,污染图片提示词
  return tidyPrompt(renderTemplate(opts.template, {
    ...pictureVars(card, opts.stylePrompt),
    compositionHint: opts.reference ? `${slot.compositionHint}。${ANCHOR_CONSISTENCY}` : slot.compositionHint,
  }));
}

/** 改过的提示词:照原样发,末尾补上要像同一个人的要求(照着定妆照画时)和防文字护栏 */
export function customPrompt(text: string, limit: number, reference: boolean): string {
  return guardFramePrompt(text.trim(), limit, reference ? ANCHOR_CONSISTENCY : undefined);
}

/** 跟随档案那段文字的指纹:AI 写的提示词记着写的时候的,对不上就是档案已改 */
export const promptBasis = (followText: string): string => createHash("sha256").update(followText).digest("hex").slice(0, 16);

/** 一个素材里各张图是哪一格的:新的一张一个素材(顶层 slot);旧的图组带 variant,定妆照候选(anchor_a、anchor_b)都算定妆照 */
export function codexSlotsOf(provenance: unknown): Array<{ slot: string; variant: string | null }> {
  const p = (provenance ?? {}) as { slot?: unknown; target?: unknown; items?: unknown };
  if (Array.isArray(p.items) && p.items.length > 0) {
    return (p.items as Array<{ slot?: unknown }>).flatMap((i) => (typeof i.slot === "string" ? [{ slot: p.target === ANCHOR_SLOT ? ANCHOR_SLOT : i.slot, variant: i.slot }] : []));
  }
  return typeof p.slot === "string" && p.slot ? [{ slot: p.slot, variant: null }] : [];
}
