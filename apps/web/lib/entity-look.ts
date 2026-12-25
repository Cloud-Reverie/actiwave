/** 「人物与场景」页面用的图:哪一格现在是哪张、列表里显示哪张、长相定好没有(ADR-098) */
import type { CodexEntityInfo, CodexSlotImages } from "@actiwave/api";
import { ANCHOR_SLOT, CODEX_IMAGE_SLOTS, codexImageSlot, mainCodexSlot } from "@actiwave/dsl";

export type EntityType = CodexEntityInfo["type"];
type Media = Pick<CodexEntityInfo, "type" | "media">;
type Drawn = Media & Pick<CodexEntityInfo, "drawing">;

export const ENTITY_TYPES = ["character", "scene", "item", "custom"] as const satisfies readonly EntityType[];
export const TYPE_LABEL: Record<EntityType, string> = { character: "人物", scene: "场景", item: "物品", custom: "自定义" };

export interface SlotImage {
  assetId: string;
  variant: string | null;
  url: string | null;
}

/** 这一格现在用的图;没有图或者图已经读不到了返回 null */
export function imageAt(e: Media, slot: string): SlotImage | null {
  const hit = slot === ANCHOR_SLOT ? e.media.anchor : e.media.slots.find((s) => s.slot === slot);
  return hit?.url ? { assetId: hit.assetId, variant: hit.variant ?? null, url: hit.url } : null;
}

/** 列表、头像上显示的那张:先主图,再头像和其他角度 */
export function faceOf(e: Media): string | null {
  for (const s of CODEX_IMAGE_SLOTS[e.type]) {
    const url = imageAt(e, s.slot)?.url;
    if (url) return url;
  }
  return e.media.slots.find((s) => s.url)?.url ?? null;
}

export const isSlotDrawing = (e: Drawn, slot: string) => e.drawing?.includes(slot) ?? false;
export const hasLook = (e: Media) => imageAt(e, mainCodexSlot(e.type).slot) !== null;

/** 列表里名字下面那一行 */
export function lookStatus(e: Drawn): { text: string; tone: "ok" | "busy" | "missing" } {
  const main = mainCodexSlot(e.type);
  const person = e.type === "character";
  if (hasLook(e)) return { text: `${main.label}好了`, tone: "ok" };
  if (isSlotDrawing(e, main.slot)) return { text: person ? "正在定长相…" : "正在出图…", tone: "busy" };
  return { text: person ? "还没定长相" : `还没有${main.label}`, tone: "missing" };
}

/** 主图以外的几格(人物的五个角度);其他类型没有 */
export const angleSlots = (type: EntityType) => CODEX_IMAGE_SLOTS[type].filter((s) => !s.main);

/** 还没有图、也没在出的角度 */
export const missingAngles = (e: Drawn) => angleSlots(e.type).filter((s) => !imageAt(e, s.slot) && !isSlotDrawing(e, s.slot));

/** 「补上右侧」「补上 3 个角度」「出其他 5 个角度」 */
export function fillAnglesLabel(e: Drawn): string | null {
  const missing = missingAngles(e);
  if (missing.length === 0) return null;
  if (missing.length === angleSlots(e.type).length) return `出其他 ${missing.length} 个角度`;
  return missing.length === 1 ? `补上${missing[0]!.label}` : `补上 ${missing.length} 个角度`;
}

export const slotRatio = (type: EntityType, slot: string) => {
  const s = codexImageSlot(type, slot);
  return s ? `${s.width} / ${s.height}` : "1 / 1";
};

export const candidateKey = (c: { assetId: string; variant?: string | null }) => `${c.assetId}|${c.variant ?? ""}`;

/** 最近一轮一张都没出来的原因;还在出、出了一张、或者之后又换过图都不算 */
export function roundFailure(slot: Pick<CodexSlotImages, "rounds"> | undefined): string | null {
  const last = slot?.rounds[0];
  if (!last || last.candidates.length === 0 || last.candidates.some((c) => c.status !== "failed")) return null;
  return last.candidates.find((c) => c.error)?.error ?? "这一轮没出来";
}
