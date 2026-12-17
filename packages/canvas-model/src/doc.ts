/**
 * 一镜的完整内容 = 剧本(Shot)+ 画布板(ShotBoard)。两者存在同一条分镜记录里(content 列和 board 列),
 * 同一个版本号、一起保存;操作、重放、编辑会话都作用在这份合起来的内容上。
 * 剧本照旧按 Shot 校验(播放器、发布包、导出只看它),画布板另外校验,再查画布板对剧本的引用。
 */
import { Shot, ShotBoard, boardIntegrityIssues, emptyBoard, type BoardSrc } from "@actiwave/dsl";

export type ShotDoc = Shot & { board: ShotBoard };

/** 合起来:board 缺省 = 空画布板 */
export function joinShotDoc(shot: Shot, board?: ShotBoard | null): ShotDoc {
  return { ...shot, board: board ?? emptyBoard() };
}

/** 拆开存:剧本进 content 列,画布板进 board 列 */
export function splitShotDoc(doc: ShotDoc): { shot: Shot; board: ShotBoard } {
  const { board, ...shot } = doc;
  return { shot: shot as Shot, board };
}

export type ShotDocParse = { success: true; data: ShotDoc } | { success: false; path: string; message: string };

/** 严格校验合起来的内容:剧本按 Shot,画布板按 ShotBoard,再查画布板对剧本的引用;通过时返回补齐缺省值后的样子 */
export function parseShotDoc(raw: unknown): ShotDocParse {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { success: false, path: "分镜", message: "不是对象" };
  const { board: rawBoard, ...rest } = raw as Record<string, unknown>;
  const shot = Shot.safeParse(rest);
  if (!shot.success) {
    const issue = shot.error.issues[0]!;
    return { success: false, path: issue.path.join(".") || "分镜", message: issue.message };
  }
  const board = ShotBoard.safeParse(rawBoard ?? emptyBoard());
  if (!board.success) {
    const issue = board.error.issues[0]!;
    return { success: false, path: ["board", ...issue.path].join("."), message: issue.message };
  }
  const integrity = boardIntegrityIssues(board.data, new Set(shot.data.beats.map((b) => b.id)));
  if (integrity.length > 0) {
    const issue = integrity[0]!;
    return { success: false, path: ["board", ...issue.path].join("."), message: issue.message };
  }
  // 拍的条目按剧本里拍的顺序排(顺序没有含义,排好了比较内容时不会因为先后误报)
  const order = new Map(shot.data.beats.map((b, i) => [b.id, i]));
  const beats = [...board.data.beats].sort((a, b) => order.get(a.beatId)! - order.get(b.beatId)!);
  return { success: true, data: { ...shot.data, board: { ...board.data, beats } } };
}

/**
 * 让画布板对得上剧本(旧的整镜保存接口在第 2B 期删除之前、导入剧本时用):剧本里已经没有的拍,
 * 它的条目去掉、用它末帧的线断开、归属于它的 AI 图片节点清空归属(变成草稿)。返回新的一份,不改入参。
 */
export function fitBoardToShot(board: ShotBoard, shot: Pick<Shot, "beats">): ShotBoard {
  const ids = new Set(shot.beats.map((b) => b.id));
  const keep = (src: BoardSrc) => !("beatEnd" in src) || ids.has(src.beatEnd);
  const nodes = board.nodes.map((n) => {
    if (n.kind !== "imageAi") return n;
    const next = { ...n };
    if (next.owner && !ids.has(next.owner.beatId)) delete next.owner;
    if (next.refs) {
      const refs = next.refs.filter(keep);
      if (refs.length > 0) next.refs = refs;
      else delete next.refs;
    }
    return next;
  });
  const beats = board.beats.flatMap((b) => {
    if (!ids.has(b.beatId)) return [];
    const next = { ...b };
    if (next.first && !keep(next.first)) delete next.first;
    if (next.last && (!next.first || !keep(next.last))) delete next.last;
    if (next.refs) {
      const refs = next.refs.filter(keep);
      if (refs.length > 0) next.refs = refs;
      else delete next.refs;
    }
    return Object.keys(next).length > 1 ? [next] : [];
  });
  return { nodes, beats };
}
