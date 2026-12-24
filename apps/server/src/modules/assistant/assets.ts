/**
 * 小秘书看素材(第三期,ADR-089):asset_list 的查库部分,和改画布板前查要接的素材能不能用。
 * 只查这部作品的素材(c_assets.project_id);图能不能接到画布板上按生成时取图的同一条规则(usable-image.ts)。
 * 素材 id 不是 uuid 的(示范作品里写的占位 id)一律当查不到。
 */
import { Injectable } from "@nestjs/common";
import { and, count, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { AssetQuery, AssetRowLite, MusicFile, WorkCopy } from "@actiwave/assistant";
import { cAssets } from "@actiwave/db";
import { hydrateAssetFiles } from "@actiwave/db/files";
import { db } from "../../infra/db/client";
import { imageUsable } from "../assets/usable-image";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuids = (ids: Iterable<string>) => [...new Set(ids)].filter((x) => UUID.test(x));

/** 选配乐时最多认最近上传的这么多个 */
const MUSIC_MAX = 300;

/** 素材库里能选作配乐的音频:上传的、已就绪,新的在前(分镜操作接配乐时按同样的条件检查) */
export async function musicFiles(conn: Pick<typeof db, "select">, projectId: string): Promise<MusicFile[]> {
  const rows = await conn.select({ id: cAssets.id, name: cAssets.displayName }).from(cAssets)
    .where(and(eq(cAssets.projectId, projectId), eq(cAssets.source, "upload"), eq(cAssets.kind, "audio"), eq(cAssets.status, "ready"), eq(cAssets.adopted, true)))
    .orderBy(desc(cAssets.createdAt)).limit(MUSIC_MAX);
  return rows.map((r) => ({ id: r.id, name: r.name ?? "未命名音频" }));
}

@Injectable()
export class AssistantAssets {
  /** 按 asset_list 的范围查素材:新的在前,最多 query.limit 个,另给总数 */
  async list(projectId: string, query: AssetQuery, work: WorkCopy): Promise<{ rows: AssetRowLite[]; total: number }> {
    const where: SQL[] = [eq(cAssets.projectId, projectId)];
    if (query.kind) where.push(eq(cAssets.kind, query.kind));
    if (query.scope === "shot") {
      // 这一镜生成过的(溯源里记着分镜 id),加上画布板上接着的上传图和视频
      const own = uuids((work.boards[query.shotId]?.nodes ?? []).flatMap((n) => (n.kind === "imageAi" ? (n.picked ? [n.picked.assetId] : []) : [n.asset.assetId])));
      const byShot = sql`${cAssets.provenance} @> ${JSON.stringify({ shotId: query.shotId })}::jsonb`;
      where.push(own.length ? or(byShot, inArray(cAssets.id, own))! : byShot);
    } else if (query.scope === "entity") {
      const card = work.project.codex.find((c) => c.id === query.entityId);
      const own = uuids([...(card?.visual.slots ?? []).map((s) => s.asset.assetId), ...(card?.visual.anchor ? [card.visual.anchor.assetId] : [])]);
      const byEntity = sql`${cAssets.provenance} @> ${JSON.stringify({ entitySlug: query.entityId })}::jsonb`;
      where.push(eq(cAssets.kind, "image"), own.length ? or(byEntity, inArray(cAssets.id, own))! : byEntity);
    } else {
      where.push(eq(cAssets.source, "upload"), inArray(cAssets.kind, ["image", "video", "audio"]), eq(cAssets.status, "ready"));
    }
    const cond = and(...where)!;
    const [{ n }] = (await db.select({ n: count() }).from(cAssets).where(cond)) as [{ n: number }];
    const raw = await db
      .select({ id: cAssets.id, kind: cAssets.kind, status: cAssets.status, adopted: cAssets.adopted, source: cAssets.source, name: cAssets.displayName, createdAt: cAssets.createdAt, storageKey: cAssets.storageKey, provenance: cAssets.provenance })
      .from(cAssets).where(cond).orderBy(desc(cAssets.createdAt)).limit(query.limit);
    const rows = (await hydrateAssetFiles(db, raw)).map((r) => ({
      id: r.id, kind: r.kind, status: r.status, adopted: r.adopted, source: r.source, name: r.name,
      createdAt: r.createdAt.toISOString(), provenance: r.provenance, usableImage: imageUsable(r),
    }));
    return { rows, total: Number(n) };
  }

  async music(projectId: string): Promise<MusicFile[]> {
    return musicFiles(db, projectId);
  }

  /** 这些素材里能接到画布板上的图(本作品、已就绪的单张图或已采纳的图组) */
  async usableImages(projectId: string, ids: readonly string[]): Promise<Set<string>> {
    const valid = uuids(ids);
    if (!valid.length) return new Set();
    const raw = await db
      .select({ id: cAssets.id, kind: cAssets.kind, status: cAssets.status, adopted: cAssets.adopted, storageKey: cAssets.storageKey, provenance: cAssets.provenance })
      .from(cAssets).where(and(eq(cAssets.projectId, projectId), inArray(cAssets.id, valid)));
    return new Set((await hydrateAssetFiles(db, raw)).filter((r) => imageUsable(r)).map((r) => r.id));
  }
}
