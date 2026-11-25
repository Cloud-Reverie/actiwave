/**
 * 首帧墙与批量受理(整改计划 1.2,ADR-054)的纯函数部分:不碰数据库,便于单测。
 */
import { EntityCard, MAIN_IMAGE_SLOT_ORDER, Shot, extractMentions, type Beat } from "@actiwave/dsl";

export interface WallShot {
  slug: string;
  title: string | null;
  shot: Shot;
}

/** 分镜 doc → 可用于首帧墙的分镜;旧结构或损坏的 doc 返回 null(在分镜页保存一次即迁移) */
export function parseWallShot(row: { slug: string; title: string | null; doc: unknown }): WallShot | null {
  const parsed = Shot.safeParse(row.doc);
  return parsed.success ? { slug: row.slug, title: row.title, shot: parsed.data } : null;
}

/** 本拍 @ 到的实体标记(描述、说话人、台词),按出现顺序 */
export function beatMentions(beat: Beat): string[] {
  return [
    ...extractMentions(beat.description),
    ...beat.dialogue.flatMap((l) => [...extractMentions(l.speaker), ...extractMentions(l.text)]),
  ];
}

/**
 * 首帧人物参考:本拍第一个 @ 到、且有主图槽位的人物,取其首个主图槽位的资产。
 * 与分镜页单拍生成的「自动」参考一致(ADR-029);没有人物时不带参考。
 */
export function firstCharacterRef(beat: Beat, codexDocs: unknown[]): string | undefined {
  const cards = codexDocs.flatMap((d) => {
    const parsed = EntityCard.safeParse(d);
    return parsed.success ? [parsed.data] : [];
  });
  const byToken = new Map(cards.flatMap((c) => [[c.name, c], [c.id, c]] as const));
  for (const token of beatMentions(beat)) {
    const card = byToken.get(token);
    if (!card || card.type !== "character") continue;
    for (const slot of MAIN_IMAGE_SLOT_ORDER) {
      const hit = card.visual.slots.find((s) => s.slot === slot && s.asset.assetId);
      if (hit) return hit.asset.assetId;
    }
  }
  return undefined;
}

export interface BeatAssetRow {
  id: string;
  kind: string;
  status: string;
  provenance: unknown;
  createdAt: Date;
}

/** 按拍取最新的首帧(image)与视频(video)任务;rows 须已按 createdAt 新→旧排序 */
export function latestByBeat<T extends BeatAssetRow>(rows: T[]): Map<string, { frame?: T; video?: T; readyFrame?: T }> {
  const out = new Map<string, { frame?: T; video?: T; readyFrame?: T }>();
  for (const row of rows) {
    const p = (row.provenance ?? {}) as { shotId?: unknown; beatId?: unknown };
    if (typeof p.shotId !== "string" || typeof p.beatId !== "string") continue;
    const key = beatKey(p.shotId, p.beatId);
    const slot = out.get(key) ?? {};
    if (row.kind === "image") {
      slot.frame ??= row;
      if (row.status === "ready") slot.readyFrame ??= row;
    } else if (row.kind === "video") {
      slot.video ??= row;
    }
    out.set(key, slot);
  }
  return out;
}

export const beatKey = (shotId: string, beatId: string) => `${shotId}\u0000${beatId}`;

/** 视频时长档位:渠道只支持 6 秒与 10 秒,超过 6 秒的拍取 10 秒(与分镜页一致) */
export function videoDurationOf(beat: Beat): 6 | 10 {
  return Math.round(beat.durationMs / 1000) > 6 ? 10 : 6;
}
