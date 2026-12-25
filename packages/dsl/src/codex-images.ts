/**
 * 设定图(ADR-098):一个设定条目能出哪几张图,每张的名字、尺寸、一轮出几张。
 * 人物先有定妆照(全片照着它画),再出头像和四个朝向;场景是一张定场图,物品和其他是一张本体图。
 * 定妆照存在 visual.anchor,其余存在 visual.slots;这里把两处当成一排格子,网页、服务端和小秘书用同一份。
 */
import type { AssetRef, CodexImageGen, EntityCard } from "./types";
import { VISUAL_SLOT_TEMPLATES } from "./types";
import { IMAGE_NODE_COUNT_MAX } from "./board";

/** 定妆照的格子名(不在 visual.slots 里,见 visual.anchor) */
export const ANCHOR_SLOT = "anchor";

export interface CodexImageSlot {
  slot: string;
  /** 界面上的叫法 */
  label: string;
  /** 主图:定妆照、定场图、本体图。没有它就算「还没定长相」 */
  main: boolean;
  width: number;
  height: number;
  /** 一轮出几张(没改过时) */
  count: number;
  /** 拼进提示词的构图要点 */
  compositionHint: string;
}

/** 半身像:2:3 竖幅会把模型带向全身像(真实验收两张都出成全身),用 4:5 */
const ANCHOR_SIZE = { width: 1024, height: 1280 };
const ANCHOR_COMPOSITION = "半身肖像:画面从头顶到腰部,腰部以下(腿、脚)不入画,不要全身像;正面朝向镜头,面部清晰,占画面上半部分,单一画面";

const LABELS: Record<string, string> = {
  portrait: "头像", full_front: "正面", full_back: "背面", full_left: "左侧", full_right: "右侧", establishing: "定场图", main: "本体图",
};

function sizeOf(slot: string): { width: number; height: number } {
  if (slot.startsWith("full_")) return { width: 1024, height: 1536 };
  if (slot === "establishing") return { width: 1536, height: 1024 };
  return { width: 1024, height: 1024 };
}

const slotsOf = (type: EntityCard["type"]): CodexImageSlot[] =>
  VISUAL_SLOT_TEMPLATES[type].map((t) => ({
    slot: t.slot, label: LABELS[t.slot] ?? t.label, main: type !== "character", ...sizeOf(t.slot), count: type === "character" ? 1 : 2, compositionHint: t.compositionHint,
  }));

export const CODEX_IMAGE_SLOTS: Record<EntityCard["type"], readonly CodexImageSlot[]> = {
  character: [
    { slot: ANCHOR_SLOT, label: "定妆照", main: true, ...ANCHOR_SIZE, count: 2, compositionHint: ANCHOR_COMPOSITION },
    ...slotsOf("character"),
  ],
  scene: slotsOf("scene"),
  item: slotsOf("item"),
  custom: slotsOf("custom"),
};

export function codexImageSlot(type: EntityCard["type"], slot: string): CodexImageSlot | undefined {
  return CODEX_IMAGE_SLOTS[type].find((s) => s.slot === slot);
}

/** 这一类条目的主图格子 */
export function mainCodexSlot(type: EntityCard["type"]): CodexImageSlot {
  return CODEX_IMAGE_SLOTS[type].find((s) => s.main)!;
}

type VisualLike = Pick<EntityCard["visual"], "anchor" | "slots">;

/** 这个格子现在用的图 */
export function codexImageOf(visual: VisualLike, slot: string): AssetRef | undefined {
  if (slot === ANCHOR_SLOT) return visual.anchor?.assetId ? visual.anchor : undefined;
  return visual.slots.find((s) => s.slot === slot && s.asset.assetId)?.asset;
}

/** 换上(或清空)这个格子的图,返回新的 visual */
export function withCodexImage<V extends VisualLike>(visual: V, slot: string, asset: AssetRef | null): V {
  if (slot === ANCHOR_SLOT) {
    const { anchor: _old, ...rest } = visual;
    return (asset ? { ...rest, anchor: asset } : rest) as V;
  }
  const rest = visual.slots.filter((s) => s.slot !== slot);
  return { ...visual, slots: asset ? [...rest, { slot, asset }] : rest };
}

/** 还没定长相:人物没有定妆照,场景、物品没有主图 */
export function needsLook(card: Pick<EntityCard, "type"> & { visual: VisualLike }): boolean {
  return !codexImageOf(card.visual, mainCodexSlot(card.type).slot);
}

/** 这个格子一轮出几张 */
export function codexRoundSize(slot: CodexImageSlot, gen: CodexImageGen | undefined): number {
  return Math.min(Math.max(gen?.count ?? slot.count, 1), IMAGE_NODE_COUNT_MAX);
}

/** 改几格的出图设置(没给的格子不动,null = 这一格都用默认),返回新的 visual */
export function withCodexGen<V extends Pick<EntityCard["visual"], "gen">>(visual: V, changes: Record<string, CodexImageGen | null>): V {
  const { gen: old, ...rest } = visual;
  const gen = { ...old };
  for (const [slot, next] of Object.entries(changes)) {
    if (next && Object.keys(next).length > 0) gen[slot] = next;
    else delete gen[slot];
  }
  return (Object.keys(gen).length > 0 ? { ...rest, gen } : rest) as V;
}

/** 给别人用的那一份(发布的源快照,改编时复制):去掉出图设置,里面是原作者写的提示词和选的模型。返回新的一份,形状不对的原样返回 */
export function codexDocForCopy(doc: unknown): unknown {
  const visual = (doc as { visual?: Record<string, unknown> } | null)?.visual;
  if (!visual || !("gen" in visual)) return doc;
  const { gen: _gen, ...rest } = visual;
  return { ...(doc as Record<string, unknown>), visual: rest };
}
