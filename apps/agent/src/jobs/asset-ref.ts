/**
 * 图资产 → data URL(人物参考/首帧等「引用另一资产产物」的场景共用,ADR-029):
 * 单张=完整 storageKey;图组=variant 指定的槽位文件(ADR-056,P-89),未指定或该槽位无文件时取首个已生成槽位。
 */
import { hydrateAssetFiles } from "@actiwave/db/files";
import { log } from "../log";
import { and, eq } from "drizzle-orm";
import { cAssets } from "@actiwave/db";
import type { ActiwaveDb } from "@actiwave/db/node";
import type { StorageAdapter } from "@actiwave/storage";

export function imageKeyOf(asset: { storageKey: string | null; provenance: unknown }, variant?: string): string | null {
  if (!asset.storageKey) return null;
  const items = (asset.provenance as { items?: { slot: string; ext?: string; storageKey?: string }[] } | null)?.items;
  if (Array.isArray(items) && items.length > 0) {
    const first = (variant ? items.find((it) => it.slot === variant && it.ext) : undefined) ?? items.find((it) => it.ext);
    return first ? first.storageKey ?? `${asset.storageKey}/${first.slot}.${first.ext}` : null;
  }
  return asset.storageKey;
}

export async function loadImageDataUrl(
  db: ActiwaveDb,
  storage: StorageAdapter,
  projectId: string,
  assetId: string,
  variant?: string,
): Promise<string | null> {
  const row = (
    await db.select().from(cAssets).where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId))).limit(1)
  )[0];
  const hydrated = row ? (await hydrateAssetFiles(db, [row]))[0] : null;
  const key = hydrated ? imageKeyOf(hydrated, variant) : null;
  if (!key) return null;
  const bytes = await storage.get(key);
  const contentType = key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg";
  return `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`;
}
