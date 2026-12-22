/** 手机版的纯函数:一拍下一步做什么、画面口的说法、排序时落在第几位(有单测) */
import { beatBoardOf, beatVideoState, boardNodeOf, type ImagePortRef, type ShotDoc } from "@actiwave/canvas-model";
import type { Beat, BoardSrc } from "@actiwave/dsl";
import type { BeatMediaStatus } from "../beat-media";
import type { AiNodeStatus } from "../board-images";

export type BeatStage =
  /** 有视频可播 */
  | "ready"
  /** 视频或首帧在出 */
  | "busy"
  /** 明确不放视频 */
  | "off"
  /** 首帧出了还没挑 */
  | "pick"
  /** 有首帧,差视频 */
  | "frame"
  /** 什么都没有 */
  | "blank";

export const STAGE_CHIP: Record<BeatStage, { text: string; tone?: "ok" | "warn" | "run" }> = {
  ready: { text: "已就绪", tone: "ok" },
  busy: { text: "生成中", tone: "run" },
  off: { text: "不放视频" },
  pick: { text: "首帧待挑", tone: "warn" },
  frame: { text: "待生成", tone: "warn" },
  blank: { text: "待生成", tone: "warn" },
};

/** 这一拍走到哪一步:下一步的按钮跟着它走 */
export function beatStage(beat: Beat, status: BeatMediaStatus | undefined): BeatStage {
  if (status === "busy") return "busy";
  if (beatVideoState(beat).kind === "none") return "off";
  if (status === "ready") return "ready";
  if (status === "pick") return "pick";
  return status === "frame" ? "frame" : "blank";
}

export const srcsOf = (doc: ShotDoc, beatId: string, port: "first" | "last" | "refs"): BoardSrc[] => {
  const b = beatBoardOf(doc, beatId);
  if (port === "refs") return b?.refs ?? [];
  const one = b?.[port];
  return one ? [one] : [];
};

/** 接着的这一张是什么:AI 图、图片、设定图 */
export function srcKind(doc: ShotDoc, src: BoardSrc): string {
  if ("entity" in src) return "设定图";
  if ("node" in src) return boardNodeOf(doc, src.node)?.kind === "imageAi" ? "AI" : "图片";
  return "上一拍末帧";
}

/** 节点接到了哪些口(草稿没有) */
export function portsOfNode(doc: ShotDoc, nodeId: string): ImagePortRef[] {
  const out: ImagePortRef[] = [];
  const is = (s: BoardSrc | undefined) => s !== undefined && "node" in s && s.node === nodeId;
  for (const b of doc.board.beats) {
    if (is(b.first)) out.push({ beat: b.beatId, port: "first" });
    if (is(b.last)) out.push({ beat: b.beatId, port: "last" });
    if (b.refs?.some(is)) out.push({ beat: b.beatId, port: "refs" });
  }
  for (const n of doc.board.nodes) if (n.kind === "imageAi" && n.refs?.some(is)) out.push({ node: n.id, port: "refs" });
  return out;
}

/** AI 图片节点的标题:「第 2 拍的首帧」;没有归属时是「AI 图片」 */
export function aiNodeTitle(doc: ShotDoc, nodeId: string): string {
  const node = boardNodeOf(doc, nodeId);
  if (node?.kind !== "imageAi" || !node.owner) return "AI 图片";
  const owner = node.owner;
  const no = doc.beats.findIndex((b) => b.id === owner.beatId) + 1;
  return no > 0 ? `第 ${no} 拍的${owner.when === "end" ? "尾帧" : "首帧"}` : "AI 图片";
}

export const AI_NODE_LABEL: Record<AiNodeStatus, string> = { empty: "还没出图", busy: "出图中", pick: "出了图，还没挑", picked: "已挑一张", failed: "上一轮没出来" };

/** 拖了 dy 像素之后落在第几位;row = 一行(含间距)的高度 */
export function dropIndex(from: number, dy: number, row: number, count: number): number {
  return Math.max(0, Math.min(count - 1, from + Math.round(dy / Math.max(1, row))));
}

/** 横着划算不算「换一拍」:够长、明显比竖着多、不是从屏幕边上起手的(那是系统的返回) */
export function swipeStep(from: { x: number; y: number }, to: { x: number; y: number }, width: number): -1 | 0 | 1 {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (from.x < 24 || from.x > width - 24) return 0;
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 2) return 0;
  return dx < 0 ? 1 : -1;
}
