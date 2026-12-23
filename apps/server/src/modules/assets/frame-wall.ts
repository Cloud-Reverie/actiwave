/**
 * 画面与视频(整改计划 1.2;第 2A 期改成画布板口径)的纯函数部分:不碰数据库,便于单测。
 * chooseFrame 是旧的「当前首帧」规则:旧分镜页按拍恢复和缩略图还在用,缩略图改成首帧口口径之后只剩旧分镜页,第 2B 期一起删除;
 * latestByBeat 另外用来找各拍最新的视频任务。
 */
import { UnprocessableEntityException } from "@nestjs/common";
import { Shot } from "@actiwave/dsl";
import { parseShotDoc, type ShotDoc } from "@actiwave/canvas-model";

export interface WallShot {
  slug: string;
  title: string | null;
  shot: Shot;
}

/** 严格读取一条分镜的结果:读不过时只带出错位置(不带内容),由画面与视频列出来 */
export type WallShotRead = { ok: true; wall: WallShot } | { ok: false; slug: string; title: string | null; at: string };

export function readWallShot(row: { slug: string; title: string | null; doc: unknown }): WallShotRead {
  const parsed = Shot.safeParse(row.doc);
  if (parsed.success) return { ok: true, wall: { slug: row.slug, title: row.title, shot: parsed.data } };
  const at = parsed.error.issues.slice(0, 3).map((i) => i.path.join(".") || "(根)").join("、");
  return { ok: false, slug: row.slug, title: row.title, at };
}

/** 严格读取:读不过就明确报错,不改数据(读取时不再重建旧结构,改形状一律走一次性内容迁移) */
export function parseWallShot(row: { slug: string; title: string | null; doc: unknown }): WallShot {
  const read = readWallShot(row);
  if (read.ok) return read.wall;
  throw new UnprocessableEntityException(`分镜「${row.slug}」的内容读不过校验(${read.at}),没有做任何改动;请联系管理员处理`);
}

export interface WallDoc {
  slug: string;
  title: string | null;
  doc: ShotDoc;
}

/** 画面与视频读一条分镜(剧本加画布板,第 2A 期):读不过时只带出错位置(不带内容),由画面与视频列出来,不改数据 */
export function readWallDoc(row: { slug: string; title: string | null; doc: unknown; board: unknown }):
  { ok: true; wall: WallDoc } | { ok: false; slug: string; title: string | null; at: string } {
  const shot = readWallShot(row);
  if (!shot.ok) return shot;
  const parsed = parseShotDoc({ ...shot.wall.shot, board: row.board });
  if (!parsed.success) return { ok: false, slug: row.slug, title: row.title, at: parsed.path };
  return { ok: true, wall: { slug: row.slug, title: row.title, doc: parsed.data } };
}

export interface BeatAssetRow {
  id: string;
  kind: string;
  status: string;
  provenance: unknown;
  createdAt: Date;
  adopted?: boolean;
  meta?: unknown;
}

/** 一轮首帧生成的候选数(整改计划 3.3);旧任务没有这个字段,算 1 张 */
export const candidateCountOf = (provenance: unknown): number => {
  const n = (provenance as { candidates?: unknown } | null)?.candidates;
  return typeof n === "number" && n > 1 ? n : 1;
};

/** 同一轮生成的分组键:批量受理按 batchKey,单拍生成各自一轮 */
export const roundKeyOf = (row: BeatAssetRow): string => {
  const k = (row.provenance as { batchKey?: unknown } | null)?.batchKey;
  return typeof k === "string" ? `batch:${k}` : `asset:${row.id}`;
};

/**
 * 这一拍的「当前首帧」(整改计划 3.3):视频首帧、剧情长卷缩略图、分镜页恢复都按它取。
 * - 在画面与视频挑中(采纳)的那张优先,多次挑选以最后一次为准(meta.pickedAt;旧采纳按创建时间);
 * - 只出一张的生成视为已经选定,比更早的挑选新就用它(兼容单拍生成与旧数据);
 * - 一轮多张候选、还没挑的,不自动顶替:没有任何可用的才退回最新一张。
 * frames 须是同一拍的 image 任务,已按 createdAt 新→旧排序。
 */
export function chooseFrame<T extends BeatAssetRow>(frames: T[]): T | undefined {
  const ready = frames.filter((f) => f.status === "ready");
  let best: { row: T; at: number } | undefined;
  for (const f of ready) {
    const picked = (f.meta as { pickedAt?: unknown } | null)?.pickedAt;
    const at = f.adopted
      ? typeof picked === "string" ? Date.parse(picked) : f.createdAt.getTime()
      : candidateCountOf(f.provenance) === 1 ? f.createdAt.getTime() : Number.NEGATIVE_INFINITY;
    if (at === Number.NEGATIVE_INFINITY) continue;
    if (!best || at > best.at) best = { row: f, at };
  }
  return best?.row ?? ready[0];
}

export interface BeatFrames<T> {
  /** 最新一次首帧任务(状态看它) */
  frame?: T;
  /** 最新一轮的全部候选(按候选编号) */
  round: T[];
  /** 当前首帧(chooseFrame) */
  chosenFrame?: T;
  /** 最新视频任务 */
  video?: T;
}

/** 按拍归并首帧与视频任务;rows 须已按 createdAt 新→旧排序 */
export function latestByBeat<T extends BeatAssetRow>(rows: T[]): Map<string, BeatFrames<T>> {
  const frames = new Map<string, T[]>();
  const out = new Map<string, BeatFrames<T>>();
  for (const row of rows) {
    const p = (row.provenance ?? {}) as { shotId?: unknown; beatId?: unknown };
    if (typeof p.shotId !== "string" || typeof p.beatId !== "string") continue;
    const key = beatKey(p.shotId, p.beatId);
    const slot = out.get(key) ?? { round: [] };
    if (row.kind === "image") {
      if (!slot.frame) slot.frame = row;
      if (roundKeyOf(row) === roundKeyOf(slot.frame)) slot.round.push(row);
      frames.set(key, [...(frames.get(key) ?? []), row]);
    } else if (row.kind === "video") {
      slot.video ??= row;
    }
    out.set(key, slot);
  }
  for (const [key, list] of frames) out.get(key)!.chosenFrame = chooseFrame(list);
  // 同一轮候选在一个事务里写入,createdAt 相同,按时间排不稳定(挑完会换位置);按候选编号固定顺序
  const candidateNo = (r: T) => Number((r.provenance as { candidate?: unknown } | null)?.candidate) || 0;
  for (const slot of out.values()) slot.round.sort((a, b) => candidateNo(a) - candidateNo(b));
  return out;
}

export const beatKey = (shotId: string, beatId: string) => `${shotId}\u0000${beatId}`;

/**
 * 每个 AI 图片节点最新的一轮候选(按候选编号),键是 beatKey(分镜, 节点 id)。
 * rows 须是溯源里记着 shotId 和 nodeId 的图片任务,已按 createdAt 新→旧排序。
 */
export function latestRoundByNode<T extends BeatAssetRow>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  const firstKey = new Map<string, string>();
  for (const row of rows) {
    const p = (row.provenance ?? {}) as { shotId?: unknown; nodeId?: unknown };
    if (row.kind !== "image" || typeof p.shotId !== "string" || typeof p.nodeId !== "string") continue;
    const key = beatKey(p.shotId, p.nodeId);
    const round = roundKeyOf(row);
    if (!firstKey.has(key)) firstKey.set(key, round);
    if (firstKey.get(key) !== round) continue;
    out.set(key, [...(out.get(key) ?? []), row]);
  }
  const candidateNo = (r: T) => Number((r.provenance as { candidate?: unknown } | null)?.candidate) || 0;
  for (const list of out.values()) list.sort((a, b) => candidateNo(a) - candidateNo(b));
  return out;
}

