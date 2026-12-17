/**
 * 画布板被带走的那一份(第 2A 期,方案「数据放在哪里 · 存取规则」的改编与剧本导出两条):
 * 发布时把已连线的部分收进源快照,改编、剧本导出带走的也只是这一部分;没接线的草稿节点不带。
 * 纯函数,图能不能用由调用方判断(发布时按「生成时取图」的同一条规则)。
 */
import type { AssetRef, BeatBoard, BoardNode, BoardSrc, ShotBoard } from "@actiwave/dsl";
import type { ShotDoc } from "./doc";

/**
 * 已连线的部分:从各拍的首帧、尾帧、参考口出发,顺着 AI 图片节点的参考口能走到的节点,加上各拍的条目。
 * 不能用的图(没就绪、删了、还在生成)这条线不带:上传的图节点连同接它的线一起去掉,
 * AI 图片节点留下(提示词还在),只去掉挑中的那张。首帧去掉时尾帧一起去掉(尾帧要先有首帧)。
 * 节点的位置(at)不带。返回新的一份,不改入参。
 */
export function wiredBoardOf(doc: Pick<ShotDoc, "board">, usable: (ref: AssetRef) => boolean): ShotBoard {
  const byId = new Map(doc.board.nodes.map((n) => [n.id, n]));
  const alive = (id: string): boolean => {
    const n = byId.get(id);
    if (!n) return false;
    if (n.kind === "image") return usable(n.asset);
    return n.kind === "imageAi";
  };
  const keep = (src: BoardSrc): boolean => !("node" in src) || alive(src.node);

  const beats = doc.board.beats.flatMap<BeatBoard>((b) => {
    const next: BeatBoard = { beatId: b.beatId };
    if (b.first && keep(b.first)) next.first = b.first;
    if (b.last && next.first && keep(b.last)) next.last = b.last;
    const refs = b.refs?.filter(keep);
    if (refs && refs.length > 0) next.refs = refs;
    if (b.prefer) next.prefer = b.prefer;
    if (b.gen) next.gen = b.gen;
    return Object.keys(next).length > 1 ? [next] : [];
  });

  const reached = new Set<string>();
  const queue = beats.flatMap((b) => [b.first, b.last, ...(b.refs ?? [])].flatMap((s) => (s && "node" in s ? [s.node] : [])));
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (reached.has(id)) continue;
    reached.add(id);
    const n = byId.get(id);
    if (n?.kind === "imageAi") for (const r of n.refs ?? []) if ("node" in r && keep(r)) queue.push(r.node);
  }

  const nodes = doc.board.nodes.flatMap<BoardNode>((n) => {
    if (!reached.has(n.id)) return [];
    const { at: _at, ...rest } = n;
    if (rest.kind !== "imageAi") return [rest];
    const next = { ...rest };
    if (next.picked && !usable(next.picked)) delete next.picked;
    const refs = next.refs?.filter(keep);
    if (refs && refs.length > 0) next.refs = refs;
    else delete next.refs;
    return [next];
  });
  return { nodes, beats };
}

/** 画布板上引用的图(节点的图、AI 图片节点挑中的那张);设定图不算,它们跟着设定走 */
export function boardImageRefs(board: Pick<ShotBoard, "nodes">): AssetRef[] {
  return board.nodes.flatMap((n) => {
    if (n.kind === "image") return [n.asset];
    if (n.kind === "imageAi") return n.picked ? [n.picked] : [];
    return [];
  });
}

/** 去掉所有提示词指纹:改编和导入之后「剧本已改」从头算,别人的剧本对不上原作的指纹 */
export function withoutSourceHash<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => withoutSourceHash(v)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (k !== "sourceHash") out[k] = withoutSourceHash(v);
    return out as T;
  }
  return value;
}

/**
 * 给别人用的那一份(改编、剧本导出):去掉每拍单独选的模型和分辨率(gen,模型 id 是平台配置,对方用自己的作品默认),
 * 去掉提示词指纹。只剩拍 id 的条目一起去掉。返回新的一份。
 */
export function boardForCopy(board: ShotBoard): ShotBoard {
  const beats = board.beats.flatMap<BeatBoard>((b) => {
    const { gen: _gen, ...rest } = b;
    return Object.keys(rest).length > 1 ? [rest] : [];
  });
  return withoutSourceHash({ nodes: board.nodes, beats });
}
