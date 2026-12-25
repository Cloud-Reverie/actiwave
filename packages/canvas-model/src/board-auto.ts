/**
 * 画布上唯一的自动连线(第 2A 期,ADR-029、ADR-056 的人物参考变成看得见的线):
 * 出图时,归属于某一拍的 AI 图片节点,在这一拍是近景类景别时,自动接上本拍 @ 到的人物里第一个有参考图的那一个。
 * 参考图优先取定妆照,没有时取第一张主图(characterRefOf)。自动的线不存:
 * 可以「固定」成手动连线(景别改成全景也照带),也可以移除(记在节点的 refsRemoved,之后不再自动接);
 * 参考口容量是 1,手动接上一张之后自动的那条让位。
 */
import {
  REFERENCE_SHOT_SIZES,
  characterRefOf,
  extractMentions,
  mainCodexSlot,
  type AssetRef,
  type Beat,
  type BoardNode,
  type BoardSrc,
  type EntityCard,
} from "@actiwave/dsl";
import type { ShotDoc } from "./doc";
import { boardNodeOf } from "./board-ops";
import { setOp } from "./build";
import type { ShotOp } from "./ops";

/** 本拍 @ 到的设定标记(情节、说话人、台词),按出现顺序 */
export function beatMentions(beat: Beat): string[] {
  return [
    ...extractMentions(beat.description),
    ...beat.dialogue.flatMap((l) => [...extractMentions(l.speaker), ...extractMentions(l.text)]),
  ];
}

type CardLike = Pick<EntityCard, "id" | "name" | "type" | "visual">;

/** 本拍第一个 @ 到、有参考图的人物 */
export function firstCharacterWithRef(beat: Beat, codex: readonly CardLike[]): { entity: string; ref: AssetRef } | undefined {
  const byToken = new Map<string, CardLike>();
  for (const c of codex) {
    byToken.set(c.name, c);
    byToken.set(c.id, c);
  }
  for (const token of beatMentions(beat)) {
    const card = byToken.get(token);
    if (!card || card.type !== "character") continue;
    const ref = characterRefOf(card);
    if (ref) return { entity: card.id, ref };
  }
  return undefined;
}

/** 本拍出场的人物(情节、说话人、台词里 @ 到的;说话人直接写名字的也算),按出现顺序,返回设定 id */
export function beatCharacters(beat: Beat, codex: readonly CardLike[]): string[] {
  const byToken = new Map(codex.flatMap((c) => [[c.name, c] as const, [c.id, c] as const]));
  const cards = [...beatMentions(beat), ...beat.dialogue.map((l) => l.speaker)].flatMap((t) => byToken.get(t) ?? []);
  return [...new Set(cards.filter((c) => c.type === "character").map((c) => c.id))];
}

/** 设定作为来源时用哪张图:指定了槽位取那个槽位的图,否则定妆照,没有时取第一张主图 */
export function entityImageOf(card: Pick<EntityCard, "visual">, slot?: string): AssetRef | undefined {
  if (slot) {
    const hit = card.visual.slots.find((s) => s.slot === slot && s.asset.assetId);
    return hit ? { assetId: hit.asset.assetId, variant: hit.asset.variant ?? hit.slot } : undefined;
  }
  return characterRefOf(card);
}

/** 这个 AI 图片节点现在自动接上的人物参考;没有就是 undefined */
export function autoRefOf(doc: ShotDoc, node: BoardNode, codex: readonly CardLike[]): Extract<BoardSrc, { entity: string }> | undefined {
  if (node.kind !== "imageAi" || !node.owner || (node.refs?.length ?? 0) > 0) return undefined;
  const beat = doc.beats.find((b) => b.id === node.owner!.beatId);
  if (!beat || !REFERENCE_SHOT_SIZES.has(beat.shotSize)) return undefined;
  const hit = firstCharacterWithRef(beat, codex);
  if (!hit || node.refsRemoved?.includes(hit.entity)) return undefined;
  return { entity: hit.entity };
}

/** 固定:把自动的那条变成手动连线 */
export function pinAutoRefOps(doc: ShotDoc, nodeId: string, codex: readonly CardLike[]): ShotOp[] {
  const node = boardNodeOf(doc, nodeId);
  const auto = node ? autoRefOf(doc, node, codex) : undefined;
  if (!auto) return [];
  const op = setOp(doc, { kind: "node", node: nodeId }, "refs", [auto]);
  return op ? [op] : [];
}

/** 移除:记下这个人物,之后不再自动接 */
export function removeAutoRefOps(doc: ShotDoc, nodeId: string, codex: readonly CardLike[]): ShotOp[] {
  const node = boardNodeOf(doc, nodeId);
  const auto = node ? autoRefOf(doc, node, codex) : undefined;
  if (!auto || node?.kind !== "imageAi") return [];
  const op = setOp(doc, { kind: "node", node: nodeId }, "refsRemoved", [...(node.refsRemoved ?? []), auto.entity]);
  return op ? [op] : [];
}

/** 照着一个设定条目的图画的拍:slot 是用到的那一格(没指定的算主图) */
export interface EntityImageUse { slot: string; beatIds: string[] }

/**
 * 这一镜里哪些拍照着这个设定条目的图画(ADR-098,「用在哪里」):近景类景别的拍自动带上第一个有图的人物,
 * 加上画布板上手动接到首帧、尾帧、参考图口(和归属于这一拍的 AI 图片节点参考口)的。
 * 人物自己还没有图时也照算:定好长相之后这些拍就会照着它画。
 */
export function entityImageUses(doc: ShotDoc, entity: CardLike, codex: readonly CardLike[]): EntityImageUse[] {
  const main = mainCodexSlot(entity.type).slot;
  const bySlot = new Map<string, Set<string>>();
  const add = (slot: string, beatId: string) => bySlot.set(slot, (bySlot.get(slot) ?? new Set()).add(beatId));
  const manual = (src: BoardSrc | undefined, beatId: string) => {
    if (src && "entity" in src && src.entity === entity.id) add(src.slot ?? main, beatId);
  };
  if (entity.type === "character") {
    const removed = new Map<string, boolean>();
    for (const n of doc.board.nodes) {
      if (n.kind === "imageAi" && n.owner && (n.refsRemoved?.includes(entity.id) || n.refs?.length)) removed.set(n.owner.beatId, true);
    }
    // 自己先当成有图:没定长相的人物排在有图的人物前面时,定好之后轮到的就是他
    const cards = codex.map((c) => (c.id === entity.id && !characterRefOf(c) ? { ...c, visual: { ...c.visual, anchor: { assetId: "pending" } } } : c));
    for (const beat of doc.beats) {
      if (!REFERENCE_SHOT_SIZES.has(beat.shotSize) || removed.get(beat.id)) continue;
      if (firstCharacterWithRef(beat, cards)?.entity === entity.id) add(main, beat.id);
    }
  }
  for (const b of doc.board.beats) for (const src of [b.first, b.last, ...(b.refs ?? [])]) manual(src, b.beatId);
  for (const n of doc.board.nodes) if (n.kind === "imageAi" && n.owner) for (const src of n.refs ?? []) manual(src, n.owner.beatId);
  const order = new Map(doc.beats.map((b, i) => [b.id, i]));
  return [...bySlot].map(([slot, ids]) => ({ slot, beatIds: [...ids].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)) }));
}
