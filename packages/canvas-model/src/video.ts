/**
 * 指定成片(第 2B 期,方案「指定成片：这一拍直接播的视频」):这一拍直接播的视频只存在剧本的 Beat.video 里(ADR-050:
 * 一段视频 = 播它;没有这个字段 = 播这一拍最新生成好的视频;null = 不放视频)。
 * 画布按它画出接在拍「指定成片」口上的视频节点,id 由拍 id 推出(wiredVideoNodeId),不记位置;
 * 画布板上的视频节点只是还没指定给哪一拍的草稿。接线、拔线都是一批带旧值的操作,撤销一次就退回。
 * 网页和 AI 小秘书用同一份。
 */
import { DERIVED_NODE_ID_PREFIX, type AssetRef, type Beat, type BoardNode, type BoardXY } from "@actiwave/dsl";
import type { ShotDoc } from "./doc";
import { deleteOp, insertOp, setOp } from "./build";
import { cloneJson, jsonEqual } from "./json";
import type { ShotOp } from "./ops";
import { boardNodeOf, removeNodeOps, type BoardRefusal } from "./board-ops";

/** 接在这一拍指定成片口上的视频节点在画布上的 id */
export function wiredVideoNodeId(beatId: string): string {
  return `${DERIVED_NODE_ID_PREFIX}${beatId}`;
}

/** 画布上的视频节点 id 是不是口上那个(是的话返回拍 id) */
export function wiredVideoBeat(nodeId: string): string | undefined {
  return nodeId.startsWith(DERIVED_NODE_ID_PREFIX) ? nodeId.slice(DERIVED_NODE_ID_PREFIX.length) : undefined;
}

/** 这一拍播什么:指定的一段视频、最新生成好的视频、不放视频 */
export type BeatVideoState = { kind: "asset"; asset: AssetRef } | { kind: "generated" } | { kind: "none" };

export function beatVideoState(beat: Pick<Beat, "video">): BeatVideoState {
  if (beat.video === null) return { kind: "none" };
  if (beat.video) return { kind: "asset", asset: beat.video };
  return { kind: "generated" };
}

const compact = (ops: Array<ShotOp | undefined>): ShotOp[] => ops.filter((o): o is ShotOp => !!o);
const beatOf = (doc: ShotDoc, beatId: string) => doc.beats.find((b) => b.id === beatId);

/** 视频节点用的是哪一段:口上的读 Beat.video,草稿读自己的 */
export function videoNodeAsset(doc: ShotDoc, nodeId: string): AssetRef | undefined {
  const beatId = wiredVideoBeat(nodeId);
  if (beatId !== undefined) return beatOf(doc, beatId)?.video ?? undefined;
  const n = boardNodeOf(doc, nodeId);
  return n?.kind === "video" ? n.asset : undefined;
}

/** 这一拍的指定成片改成 value:一段视频、null = 不放视频、undefined = 恢复用生成的视频(弹层、资产栏拖到节拍卡) */
export function setBeatVideoOps(doc: ShotDoc, beatId: string, value: AssetRef | null | undefined): ShotOp[] {
  if (!beatOf(doc, beatId)) return [];
  return compact([setOp(doc, { kind: "beat", beat: beatId }, "video", value)]);
}

const draftNode = (id: string, asset: AssetRef, at?: BoardXY): BoardNode => ({ id, kind: "video", asset: cloneJson(asset), ...(at ? { at: { x: Math.round(at.x), y: Math.round(at.y) } } : {}) });

export interface WireVideoOptions {
  /** 新草稿节点的 id(口上原来那段换下来时用) */
  newNodeId: () => string;
  /** 口上原来那段换下来后放在哪(画布上它原来的位置) */
  replacedAt?: BoardXY;
}

/**
 * 把一个视频节点接到这一拍的指定成片口:写 Beat.video;来源是草稿就删掉它;
 * 口上原来有另一段视频时,换下来的那段变成草稿节点留在原处。
 */
export function wireVideoOps(doc: ShotDoc, beatId: string, fromNodeId: string, opts: WireVideoOptions): ShotOp[] | BoardRefusal {
  const beat = beatOf(doc, beatId);
  if (!beat) return { refused: "这一拍已经不在了" };
  const asset = videoNodeAsset(doc, fromNodeId);
  if (!asset) return { refused: "这个视频节点已经不在了" };
  if (wiredVideoBeat(fromNodeId) === beatId) return [];
  const ops: Array<ShotOp | undefined> = [setOp(doc, { kind: "beat", beat: beatId }, "video", cloneJson(asset))];
  if (wiredVideoBeat(fromNodeId) === undefined) ops.push(deleteOp(doc, { kind: "nodes" }, fromNodeId));
  if (beat.video && !jsonEqual(beat.video, asset)) {
    ops.push(insertOp(doc, { kind: "nodes" }, draftNode(opts.newNodeId(), beat.video, opts.replacedAt) as unknown as Record<string, unknown>));
  }
  return compact(ops);
}

/** 从指定成片口拔下:删掉 Beat.video(回到用生成的视频),原处建一个草稿节点,视频不会从画布上消失 */
export function unwireVideoOps(doc: ShotDoc, beatId: string, opts: { newNodeId: () => string; at?: BoardXY }): ShotOp[] {
  const video = beatOf(doc, beatId)?.video;
  if (!video) return [];
  return compact([
    setOp(doc, { kind: "beat", beat: beatId }, "video", undefined),
    insertOp(doc, { kind: "nodes" }, draftNode(opts.newNodeId(), video, opts.at) as unknown as Record<string, unknown>),
  ]);
}

/** 删掉一个视频节点:口上的 = 删掉 Beat.video,不留草稿;草稿 = 删掉它 */
export function removeVideoNodeOps(doc: ShotDoc, nodeId: string): ShotOp[] {
  const beatId = wiredVideoBeat(nodeId);
  if (beatId !== undefined) return beatOf(doc, beatId)?.video ? setBeatVideoOps(doc, beatId, undefined) : [];
  return boardNodeOf(doc, nodeId)?.kind === "video" ? removeNodeOps(doc, nodeId) : [];
}

/** 视频节点「替换文件」:口上的改 Beat.video,草稿改自己的素材 */
export function replaceVideoOps(doc: ShotDoc, nodeId: string, asset: AssetRef): ShotOp[] {
  const beatId = wiredVideoBeat(nodeId);
  if (beatId !== undefined) return beatOf(doc, beatId)?.video ? setBeatVideoOps(doc, beatId, asset) : [];
  if (boardNodeOf(doc, nodeId)?.kind !== "video") return [];
  return compact([setOp(doc, { kind: "node", node: nodeId }, "asset", cloneJson(asset))]);
}

/** 把一段视频放到画布上当草稿(资产栏拖到画布空白处) */
export function addVideoDraftOps(doc: ShotDoc, id: string, asset: AssetRef, at?: BoardXY): ShotOp[] | BoardRefusal {
  if (boardNodeOf(doc, id)) return { refused: "节点 id 重复" };
  return [insertOp(doc, { kind: "nodes" }, draftNode(id, asset, at) as unknown as Record<string, unknown>)];
}
