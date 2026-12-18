/**
 * 画布板的组合操作(第 2A 期):接线、断线、加节点、删节点,以及删一拍、复制一拍时画布板跟着要做的事。
 * 每个函数返回一串操作,调用方一次发出(撤销时一步退回)。网页和 AI 小秘书用同一份。
 * 连线就是字段:节拍的首帧、尾帧、参考图(beatBoard),AI 图片节点的参考图(node.refs)。
 */
import {
  IMAGE_NODE_REFS_MAX,
  boardSrcKey,
  type Beat,
  type BeatBoard,
  type BoardNode,
  type BoardSrc,
  type GenPrompt,
} from "@actiwave/dsl";
import { cloneJson } from "./json";
import type { ShotDoc } from "./doc";
import { deleteOp, insertOp, setOp } from "./build";
import type { ShotOp } from "./ops";

/** 画面输入口:节拍的首帧、尾帧、参考图;AI 图片节点的参考图 */
export type ImagePortRef =
  | { beat: string; port: "first" | "last" | "refs" }
  | { node: string; port: "refs" };

/** 拼不出来时的原因(给人看) */
export type BoardRefusal = { refused: string };

const isRefusal = (x: unknown): x is BoardRefusal => !!x && typeof x === "object" && "refused" in x;

export function beatBoardOf(doc: ShotDoc, beatId: string): BeatBoard | undefined {
  return doc.board.beats.find((b) => b.beatId === beatId);
}

export function boardNodeOf(doc: ShotDoc, nodeId: string): BoardNode | undefined {
  return doc.board.nodes.find((n) => n.id === nodeId);
}

const sameSrc = (a: BoardSrc, b: BoardSrc) => boardSrcKey(a) === boardSrcKey(b);

/** 口上现在接着的来源 */
export function srcsAt(doc: ShotDoc, port: ImagePortRef): BoardSrc[] {
  if ("node" in port) {
    const n = boardNodeOf(doc, port.node);
    return n?.kind === "imageAi" ? [...(n.refs ?? [])] : [];
  }
  const b = beatBoardOf(doc, port.beat);
  if (!b) return [];
  if (port.port === "refs") return [...(b.refs ?? [])];
  const one = b[port.port];
  return one ? [one] : [];
}

const compact = (ops: Array<ShotOp | undefined>): ShotOp[] => ops.filter((o): o is ShotOp => !!o);

/**
 * 接一条线:首帧、尾帧换成这一张;参考图加在后面(已经接着就不重复);AI 图片节点的参考口满了就换掉。
 * 尾帧要先有首帧;节点不能参考自己;视频节点不能接到画面口。
 */
export function connectImageOps(doc: ShotDoc, port: ImagePortRef, src: BoardSrc): ShotOp[] | BoardRefusal {
  if ("node" in src) {
    const from = boardNodeOf(doc, src.node);
    if (!from) return { refused: "这个节点已经不在了" };
    if (from.kind === "video") return { refused: "视频不能接到画面口" };
  }
  if ("node" in port) {
    const n = boardNodeOf(doc, port.node);
    if (!n || n.kind !== "imageAi") return { refused: "只有 AI 生成的图有参考口" };
    if ("node" in src && src.node === port.node) return { refused: "不能参考自己" };
    const refs = n.refs ?? [];
    if (refs.some((r) => sameSrc(r, src))) return [];
    const next = refs.length >= IMAGE_NODE_REFS_MAX ? [...refs.slice(1), src] : [...refs, src];
    return compact([setOp(doc, { kind: "node", node: port.node }, "refs", next)]);
  }
  if (!doc.beats.some((b) => b.id === port.beat)) return { refused: "这一拍已经不在了" };
  const target = { kind: "beatBoard" as const, beat: port.beat };
  const cur = beatBoardOf(doc, port.beat);
  if (port.port === "last" && !cur?.first) return { refused: "尾帧要先有首帧" };
  if ("beatEnd" in src && src.beatEnd === port.beat) return { refused: "不能用这一拍自己的末帧" };
  if (port.port === "refs") {
    const refs = cur?.refs ?? [];
    if (refs.some((r) => sameSrc(r, src))) return [];
    return compact([setOp(doc, target, "refs", [...refs, src])]);
  }
  return compact([setOp(doc, target, port.port, src)]);
}

/** 断一条线(src 缺省 = 这个口上的全部);断首帧时尾帧一起断(尾帧要先有首帧) */
export function disconnectImageOps(doc: ShotDoc, port: ImagePortRef, src?: BoardSrc): ShotOp[] {
  if ("node" in port) {
    const n = boardNodeOf(doc, port.node);
    if (n?.kind !== "imageAi" || !n.refs) return [];
    const rest = src ? n.refs.filter((r) => !sameSrc(r, src)) : [];
    return compact([setOp(doc, { kind: "node", node: port.node }, "refs", rest.length > 0 ? rest : undefined)]);
  }
  const target = { kind: "beatBoard" as const, beat: port.beat };
  const cur = beatBoardOf(doc, port.beat);
  if (!cur) return [];
  if (port.port === "refs") {
    if (!cur.refs) return [];
    const rest = src ? cur.refs.filter((r) => !sameSrc(r, src)) : [];
    return compact([setOp(doc, target, "refs", rest.length > 0 ? rest : undefined)]);
  }
  const one = cur[port.port];
  if (!one || (src && !sameSrc(one, src))) return [];
  if (port.port === "first" && cur.last) return compact([setOp(doc, target, "last", undefined), setOp(doc, target, "first", undefined)]);
  return compact([setOp(doc, target, port.port, undefined)]);
}

/** 加一个节点,可以顺手接到一个口上(从口拖出来新建、把文件拖到口上) */
export function addNodeOps(doc: ShotDoc, node: BoardNode, wire?: ImagePortRef): ShotOp[] | BoardRefusal {
  if (boardNodeOf(doc, node.id)) return { refused: "节点 id 重复" };
  const insert = insertOp(doc, { kind: "nodes" }, node as unknown as Record<string, unknown>);
  if (!wire) return [insert];
  // 接线的操作按「加完节点之后」的内容拼
  const after: ShotDoc = { ...doc, board: { ...doc.board, nodes: [...doc.board.nodes, cloneJson(node)] } };
  const connect = connectImageOps(after, wire, { node: node.id });
  return isRefusal(connect) ? connect : [insert, ...connect];
}

/** 所有指向某个来源的连线断开的操作(删节点、删拍时用) */
function unwireAllOps(doc: ShotDoc, match: (src: BoardSrc) => boolean): ShotOp[] {
  const ops: ShotOp[] = [];
  for (const b of doc.board.beats) {
    const target = { kind: "beatBoard" as const, beat: b.beatId };
    const firstGone = !!b.first && match(b.first);
    const lastGone = !!b.last && (match(b.last) || firstGone);
    if (lastGone) ops.push(setOp(doc, target, "last", undefined)!);
    if (firstGone) ops.push(setOp(doc, target, "first", undefined)!);
    if (b.refs?.some(match)) {
      const rest = b.refs.filter((r) => !match(r));
      ops.push(setOp(doc, target, "refs", rest.length > 0 ? rest : undefined)!);
    }
  }
  for (const n of doc.board.nodes) {
    if (n.kind !== "imageAi" || !n.refs?.some(match)) continue;
    const rest = n.refs.filter((r) => !match(r));
    ops.push(setOp(doc, { kind: "node", node: n.id }, "refs", rest.length > 0 ? rest : undefined)!);
  }
  return ops;
}

/** 删一个节点:先断开所有接着它的线 */
export function removeNodeOps(doc: ShotDoc, nodeId: string): ShotOp[] {
  if (!boardNodeOf(doc, nodeId)) return [];
  return compact([...unwireAllOps(doc, (s) => "node" in s && s.node === nodeId), deleteOp(doc, { kind: "nodes" }, nodeId)]);
}

export interface RemoveBeatOptions {
  /**
   * 归属于这一拍、提示词还在跟随剧本的 AI 图片节点:把当时拼出的文字固定成「自己写」。
   * 返回 undefined = 拼不出来(节点就没有提示词了,要自己写)。
   */
  followText?: (nodeId: string) => string | undefined;
  /** 写入时间(ISO);缺省取现在 */
  now?: string;
}

/**
 * 删一拍:清掉画布板上它的连线和生成设置、断开用它末帧的线、待机画面里它的片段;
 * 归属于它的 AI 图片节点留在画布上变成草稿(跟随剧本的提示词固定成自己写,然后清空归属);最后删这一拍。
 */
export function removeBeatOps(doc: ShotDoc, beatId: string, opts: RemoveBeatOptions = {}): ShotOp[] {
  if (!doc.beats.some((b) => b.id === beatId)) return [];
  const ops: ShotOp[] = [];
  const own = doc.board.beats.find((b) => b.beatId === beatId);
  if (own) {
    const target = { kind: "beatBoard" as const, beat: beatId };
    for (const field of ["last", "first", "refs", "prefer", "gen"] as const) {
      if (own[field] !== undefined) ops.push(setOp(doc, target, field, undefined)!);
    }
  }
  ops.push(...unwireAllOps(doc, (s) => "beatEnd" in s && s.beatEnd === beatId));
  const now = opts.now ?? new Date().toISOString();
  for (const n of doc.board.nodes) {
    if (n.kind !== "imageAi" || n.owner?.beatId !== beatId) continue;
    const target = { kind: "node" as const, node: n.id };
    if (!n.prompt) {
      const text = opts.followText?.(n.id)?.trim();
      if (text) ops.push(setOp(doc, target, "prompt", { src: "mine", text, writtenAt: now } satisfies GenPrompt)!);
    }
    ops.push(setOp(doc, target, "owner", undefined)!);
  }
  for (const c of doc.choices) {
    if (!c.idle) continue;
    const clips = c.idle.clips.filter((x) => !("beat" in x.src && x.src.beat === beatId));
    if (clips.length === c.idle.clips.length) continue;
    ops.push(setOp(doc, { kind: "choice", choice: c.id }, "idle", clips.length > 0 ? { clips } : undefined)!);
  }
  ops.push(deleteOp(doc, { kind: "beats" }, beatId)!);
  return compact(ops);
}

/**
 * 复制一拍:copy 是已经换好新 id 的那一拍,插在原来那一拍后面。
 * 归属于原来那一拍的 AI 图片节点一起复制(带着挑中的图和提示词,归属改成新的那一拍);
 * 原来那一拍的画布板条目照抄,指向被复制节点的线改指向复制出来的节点,指向别的节点或设定图的照抄。
 */
export function duplicateBeatOps(doc: ShotDoc, beatId: string, copy: Beat, newNodeId: () => string): ShotOp[] {
  if (!doc.beats.some((b) => b.id === beatId)) return [];
  const ops: ShotOp[] = [insertOp(doc, { kind: "beats" }, copy as unknown as Record<string, unknown>, beatId)];
  const remap = new Map<string, string>();
  for (const n of doc.board.nodes) {
    if (n.kind !== "imageAi" || n.owner?.beatId !== beatId) continue;
    const id = newNodeId();
    remap.set(n.id, id);
    const { at: _at, ...rest } = cloneJson(n);
    ops.push(insertOp(doc, { kind: "nodes" }, { ...rest, id, owner: { ...n.owner, beatId: copy.id } }));
  }
  const mapSrc = (s: BoardSrc): BoardSrc => ("node" in s && remap.has(s.node) ? { node: remap.get(s.node)! } : s);
  // 复制出来的节点的参考也跟着换(参考了同一拍另一个被复制的节点时)
  for (const [from, to] of remap) {
    const n = boardNodeOf(doc, from);
    if (n?.kind !== "imageAi" || !n.refs?.some((r) => "node" in r && remap.has(r.node))) continue;
    const idx = ops.findIndex((o) => o.op === "insert" && o.list.kind === "nodes" && o.item.id === to);
    const ins = ops[idx] as Extract<ShotOp, { op: "insert" }>;
    ops[idx] = { ...ins, item: { ...ins.item, refs: n.refs.map(mapSrc) } };
  }
  const own = beatBoardOf(doc, beatId);
  if (own) {
    const target = { kind: "beatBoard" as const, beat: copy.id };
    if (own.first) ops.push({ op: "set", target, field: "first", value: mapSrc(own.first) });
    if (own.last) ops.push({ op: "set", target, field: "last", value: mapSrc(own.last) });
    if (own.refs) ops.push({ op: "set", target, field: "refs", value: own.refs.map(mapSrc) });
    if (own.prefer) ops.push({ op: "set", target, field: "prefer", value: own.prefer });
    if (own.gen) ops.push({ op: "set", target, field: "gen", value: cloneJson(own.gen) });
  }
  return ops;
}
