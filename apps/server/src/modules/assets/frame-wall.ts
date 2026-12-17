/**
 * 首帧墙与批量受理(整改计划 1.2,ADR-054)的纯函数部分:不碰数据库,便于单测。
 */
import { UnprocessableEntityException } from "@nestjs/common";
import { snapVideoDuration, type VideoCapabilities } from "@actiwave/generation";
import { EntityCard, Shot, characterRefOf, extractMentions, type AssetRef, type Beat } from "@actiwave/dsl";

export interface WallShot {
  slug: string;
  title: string | null;
  shot: Shot;
}

/** 严格读取一条分镜的结果:读不过时只带出错位置(不带内容),由首帧墙列出来 */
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

/** 本拍 @ 到的实体标记(描述、说话人、台词),按出现顺序 */
export function beatMentions(beat: Beat): string[] {
  return [
    ...extractMentions(beat.description),
    ...beat.dialogue.flatMap((l) => [...extractMentions(l.speaker), ...extractMentions(l.text)]),
  ];
}

/**
 * 首帧人物参考:本拍第一个 @ 到的人物,取其定妆照,没有时取首个主图槽位(ADR-056,characterRefOf)。
 * 与分镜页单拍生成的「自动」参考一致;没有人物时不带参考。是否真正带上还要看景别(frameReferencePlan)。
 */
export function firstCharacterRef(beat: Beat, codexDocs: unknown[]): AssetRef | undefined {
  const cards = codexDocs.flatMap((d) => {
    const parsed = EntityCard.safeParse(d);
    return parsed.success ? [parsed.data] : [];
  });
  const byToken = new Map(cards.flatMap((c) => [[c.name, c], [c.id, c]] as const));
  for (const token of beatMentions(beat)) {
    const card = byToken.get(token);
    if (!card || card.type !== "character") continue;
    const ref = characterRefOf(card);
    if (ref) return ref;
  }
  return undefined;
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
 * - 在首帧墙挑中(采纳)的那张优先,多次挑选以最后一次为准(meta.pickedAt;旧采纳按创建时间);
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

/** 视频时长 = 节拍时长按模型的范围取整(ADR-078);不知道模型时取整秒,由 worker 按能力表再降级 */
export function videoDurationOf(beat: Beat, caps: VideoCapabilities | null): number {
  return caps ? snapVideoDuration(beat.durationMs / 1000, caps) : Math.max(1, Math.round(beat.durationMs / 1000));
}
