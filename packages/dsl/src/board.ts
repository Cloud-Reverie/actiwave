/**
 * 画布板(分镜改版第 2A 期,ADR-080):这一镜「怎么做出来」——用哪张图开始、参考谁、用哪个模型。
 * 判断标准只有一条:内容放剧本(Shot),怎么把它做出来放画布板。画布板和剧本存在同一条分镜记录里,
 * 同一个版本号、一起保存;连线不另存,就是这里的字段(首帧、尾帧、参考图)。
 * 画布板不进发布包;发布时只把已连线的部分收进源快照,供改编复制。
 */
import { z } from "zod";
import { AssetRef, ContentId, EntityId } from "./types";

/** 提示词字数上限的最大值(各模型自己的上限在能力表里,这里只防超大内容) */
export const PROMPT_TEXT_MAX = 7000;

/**
 * 提示词的指纹(只由服务端计算):AI 写的时候读到的「喂给提示词」的字段,按来源分组记,
 * 标「剧本已改」时能说出是哪一类变了;没有指纹的不标。
 */
export const PromptSourceHash = z
  .object({
    beat: z.string().max(200),
    shot: z.string().max(200).optional(),
    prev: z.string().max(200).optional(),
    style: z.string().max(200),
    entities: z.string().max(200),
  })
  .strict();
export type PromptSourceHash = z.infer<typeof PromptSourceHash>;

/**
 * 提示词(视频提示词和 AI 图片节点的画面提示词共用):AI 写的或自己写的;跟随剧本时不存,生成时现拼。
 * 文字清空 = 回到跟随剧本,不存空的提示词。
 */
export const GenPrompt = z.discriminatedUnion("src", [
  z
    .object({
      src: z.literal("ai"),
      text: z.string().min(1).max(PROMPT_TEXT_MAX),
      sourceHash: PromptSourceHash.optional(),
      writtenAt: z.string().min(1).max(40),
    })
    .strict(),
  z
    .object({
      src: z.literal("mine"),
      text: z.string().min(1).max(PROMPT_TEXT_MAX),
      writtenAt: z.string().min(1).max(40),
    })
    .strict(),
]);
export type GenPrompt = z.infer<typeof GenPrompt>;

/** 画布板节点 id(分镜内唯一) */
export const BoardNodeId = ContentId;

/**
 * 画布按剧本画出的节点(接在拍「指定成片」口上的视频,第 2B 期)用这个前缀加拍 id 当 id,
 * 画布板上的节点 id 不能以它开头,两边不会撞
 */
export const DERIVED_NODE_ID_PREFIX = "@";

/**
 * 接到口上的图从哪来:画布板上的图片节点;设定的定妆照或定场图(换图后自动跟随,slot 缺省 = 定妆照,
 * 没有定妆照取第一张主图);上一拍视频的末帧(第 3 期)。
 */
export const BoardSrc = z.union([
  z.object({ node: BoardNodeId }).strict(),
  z.object({ entity: EntityId, slot: z.string().min(1).max(64).optional() }).strict(),
  z.object({ beatEnd: ContentId }).strict(),
]);
export type BoardSrc = z.infer<typeof BoardSrc>;

export const BoardXY = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
export type BoardXY = z.infer<typeof BoardXY>;

/** AI 图片节点的归属:跟随哪一拍,画的是这一拍开始时还是结束时的画面 */
export const BoardOwner = z.object({ beatId: ContentId, when: z.enum(["start", "end"]) }).strict();
export type BoardOwner = z.infer<typeof BoardOwner>;

/** 节拍参考图口的绝对上限(按模型的上限在能力表里,超出的线标琥珀色,不在保存时拦) */
export const BEAT_REFS_MAX = 30;
/** AI 图片节点参考口手动接的上限:出图模型现在只收 1 张参考图 */
export const IMAGE_NODE_REFS_MAX = 1;
/** 一轮出几张候选 */
export const IMAGE_NODE_COUNT_MAX = 4;
/** 一镜最多多少个画布板节点 */
export const BOARD_NODES_MAX = 300;

export const BoardNode = z.discriminatedUnion("kind", [
  /** 上传或素材库的图 */
  z
    .object({
      id: BoardNodeId,
      kind: z.literal("image"),
      asset: AssetRef,
      at: BoardXY.optional(),
    })
    .strict(),
  /** AI 图:带画面提示词、参考图和各轮候选(候选靠溯源里的节点 id 找回),挑中的那张记在 picked */
  z
    .object({
      id: BoardNodeId,
      kind: z.literal("imageAi"),
      owner: BoardOwner.optional(),
      picked: AssetRef.optional(),
      prompt: GenPrompt.optional(),
      refs: z.array(BoardSrc).max(IMAGE_NODE_REFS_MAX).optional(),
      /** 被移除的自动参考(人物 id),之后不再自动接 */
      refsRemoved: z.array(EntityId).max(50).optional(),
      count: z.number().int().min(1).max(IMAGE_NODE_COUNT_MAX).optional(),
      modelId: z.string().min(1).max(200).optional(),
      at: BoardXY.optional(),
    })
    .strict(),
  /** 还没指定给哪一拍的视频 */
  z
    .object({
      id: BoardNodeId,
      kind: z.literal("video"),
      asset: AssetRef,
      at: BoardXY.optional(),
    })
    .strict(),
]);
export type BoardNode = z.infer<typeof BoardNode>;

/** 一拍的画面输入与生成设置;只有这一拍有东西时才有这一条 */
export const BeatBoard = z
  .object({
    beatId: ContentId,
    first: BoardSrc.optional(),
    last: BoardSrc.optional(),
    refs: z.array(BoardSrc).min(1).max(BEAT_REFS_MAX).optional(),
    /** 首尾帧与参考图二选一时用哪边 */
    prefer: z.enum(["frames", "refs"]).optional(),
    /** 拍级覆盖;改编和剧本导出时去掉 */
    gen: z
      .object({ modelId: z.string().min(1).max(200).optional(), resolution: z.string().min(1).max(40).optional() })
      .strict()
      .optional(),
  })
  .strict();
export type BeatBoard = z.infer<typeof BeatBoard>;

export const ShotBoard = z
  .object({
    nodes: z.array(BoardNode).max(BOARD_NODES_MAX).default([]),
    beats: z.array(BeatBoard).default([]),
  })
  .strict();
export type ShotBoard = z.infer<typeof ShotBoard>;

export const EMPTY_BOARD: ShotBoard = Object.freeze({ nodes: [], beats: [] }) as unknown as ShotBoard;

/** 新的空画布板(可以改的那份) */
export function emptyBoard(): ShotBoard {
  return { nodes: [], beats: [] };
}

/** 一条来源指向的东西,写成一个字符串(连线的「从哪来」那一头、去重用) */
export function boardSrcKey(src: BoardSrc): string {
  if ("node" in src) return `node:${src.node}`;
  if ("entity" in src) return `entity:${src.entity}${src.slot ? `/${src.slot}` : ""}`;
  return `beatEnd:${src.beatEnd}`;
}

/**
 * 画布板自己的引用完整性(和剧本放在一起才查得了):每拍最多一条、拍要在、节点 id 不重复(也不能占画布推出来的 id)、
 * 来源里的节点要在并且是图、尾帧要先有首帧、归属的拍要在、节点不能参考自己。
 * 设定、素材后来失效不算在这里(进问题清单,不让整镜读不过)。
 */
export function boardIntegrityIssues(
  board: ShotBoard,
  beatIds: ReadonlySet<string>,
): Array<{ path: Array<string | number>; message: string }> {
  const issues: Array<{ path: Array<string | number>; message: string }> = [];
  const nodes = new Map<string, BoardNode>();
  board.nodes.forEach((n, i) => {
    if (nodes.has(n.id)) issues.push({ path: ["nodes", i, "id"], message: `节点 id "${n.id}" 重复` });
    if (n.id.startsWith(DERIVED_NODE_ID_PREFIX)) issues.push({ path: ["nodes", i, "id"], message: `节点 id 不能以 "${DERIVED_NODE_ID_PREFIX}" 开头` });
    nodes.set(n.id, n);
  });
  const srcIssue = (src: BoardSrc, path: Array<string | number>, self?: string) => {
    if ("node" in src) {
      const n = nodes.get(src.node);
      if (!n) issues.push({ path, message: `节点 "${src.node}" 不在画布板上` });
      else if (n.kind === "video") issues.push({ path, message: `节点 "${src.node}" 是视频,不能接到画面口` });
      else if (self && src.node === self) issues.push({ path, message: "节点不能参考自己" });
    } else if ("beatEnd" in src && !beatIds.has(src.beatEnd)) {
      issues.push({ path, message: `拍 "${src.beatEnd}" 不在这一镜` });
    }
  };
  board.nodes.forEach((n, i) => {
    if (n.kind !== "imageAi") return;
    if (n.owner && !beatIds.has(n.owner.beatId)) issues.push({ path: ["nodes", i, "owner"], message: `归属的拍 "${n.owner.beatId}" 不在这一镜` });
    n.refs?.forEach((r, j) => srcIssue(r, ["nodes", i, "refs", j], n.id));
  });
  const seen = new Set<string>();
  board.beats.forEach((b, i) => {
    if (seen.has(b.beatId)) issues.push({ path: ["beats", i, "beatId"], message: `拍 "${b.beatId}" 在画布板上有两条` });
    seen.add(b.beatId);
    if (!beatIds.has(b.beatId)) issues.push({ path: ["beats", i, "beatId"], message: `拍 "${b.beatId}" 不在这一镜` });
    if (b.first) srcIssue(b.first, ["beats", i, "first"]);
    if (b.last) {
      srcIssue(b.last, ["beats", i, "last"]);
      if (!b.first) issues.push({ path: ["beats", i, "last"], message: "尾帧要先有首帧" });
    }
    b.refs?.forEach((r, j) => srcIssue(r, ["beats", i, "refs", j]));
    if (b.first && "beatEnd" in b.first && b.first.beatEnd === b.beatId) issues.push({ path: ["beats", i, "first"], message: "不能用这一拍自己的末帧当首帧" });
    if (Object.keys(b).length === 1) issues.push({ path: ["beats", i], message: "空的一条" });
  });
  return issues;
}

// ---------- 被带走的那一份(第 2A 期:发布进源快照、改编、剧本导出与导入) ----------
// 发布时把已连线的部分收进源快照,改编、剧本导出带走的也只是这一部分;没接线的草稿节点不带。
// 纯函数,图能不能用由调用方判断(发布时按「生成时取图」的同一条规则,导入时按「是不是这个作品的素材」)。

/**
 * 已连线的部分:从各拍的首帧、尾帧、参考口出发,顺着 AI 图片节点的参考口能走到的节点,加上各拍的条目。
 * 不能用的图(没就绪、删了、还在生成)这条线不带:上传的图节点连同接它的线一起去掉,
 * AI 图片节点留下(提示词还在),只去掉挑中的那张。首帧去掉时尾帧一起去掉(尾帧要先有首帧)。
 * 节点的位置(at)不带。返回新的一份,不改入参。
 */
export function wiredBoardOf(board: ShotBoard, usable: (ref: AssetRef) => boolean): ShotBoard {
  const byId = new Map(board.nodes.map((n) => [n.id, n]));
  const alive = (id: string): boolean => {
    const n = byId.get(id);
    if (!n) return false;
    if (n.kind === "image") return usable(n.asset);
    return n.kind === "imageAi";
  };
  const keep = (src: BoardSrc): boolean => !("node" in src) || alive(src.node);

  const beats = board.beats.flatMap<BeatBoard>((b) => {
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

  const nodes = board.nodes.flatMap<BoardNode>((n) => {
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
