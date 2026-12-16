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

async function imageKey(db: ActiwaveDb, projectId: string, assetId: string, variant?: string): Promise<string | null> {
  const row = (
    await db.select().from(cAssets).where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId))).limit(1)
  )[0];
  const hydrated = row ? (await hydrateAssetFiles(db, [row]))[0] : null;
  return hydrated ? imageKeyOf(hydrated, variant) : null;
}

/**
 * 图资产 → 公网 https 直链(ADR-078:AICloud 这类渠道不收 data URL,要自己去拉图)。
 * /api/files 本来就是公开读(files.controller),拼上站点域名即可;先确认文件在,免得渠道拉到 404 白扣费。
 */
export async function loadImagePublicUrl(
  db: ActiwaveDb,
  storage: StorageAdapter,
  projectId: string,
  assetId: string,
  variant: string | undefined,
  publicOrigin: string | undefined,
): Promise<string | null> {
  if (!publicOrigin || !/^https:\/\//.test(publicOrigin)) {
    throw new Error("这个视频模型只收公网图片链接,agent 需要配置 PUBLIC_ORIGIN(如 https://actiwave.ai)");
  }
  const key = await imageKey(db, projectId, assetId, variant);
  if (!key) return null;
  await storage.stat(key);
  return `${publicOrigin.replace(/\/+$/, "")}/api/files/${key.split("/").map(encodeURIComponent).join("/")}`;
}

export async function loadImageDataUrl(
  db: ActiwaveDb,
  storage: StorageAdapter,
  projectId: string,
  assetId: string,
  variant?: string,
): Promise<string | null> {
  const key = await imageKey(db, projectId, assetId, variant);
  if (!key) return null;
  const bytes = await storage.get(key);
  const contentType = key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg";
  return `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`;
}
