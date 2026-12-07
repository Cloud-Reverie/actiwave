/**
 * 视频首帧图(ADR-070):视频资产的第一帧截成 JPEG,挂在同一资产的 `poster` 槽位上,
 * 分镜缩略图(剧情画布、回廊、卷首)优先用它,不再用另行生成的 AI 首帧图。
 *
 * 截帧由独立的工具箱服务(apps/toolbox,内网 ffmpeg)完成;没配 TOOLBOX_URL、服务不在、
 * 截不出来时都静默跳过,缩略图退回 AI 首帧图,不影响其他功能。
 * 补截是懒触发的:上传视频、采纳视频、读分镜素材时发现缺图就排一次,同一资产失败后冷却一段时间再试。
 */
import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { cAssetFiles, cAssets, cBlobs } from "@actiwave/db";
import { bindAssetFile, registerBlob } from "@actiwave/db/files";
import { env } from "../../config";
import { log } from "../../common/log";
import { db } from "../../infra/db/client";
import { storage } from "../../infra/storage";

export const POSTER_SLOT = "poster";

/** 已有首帧图的视频 → 首帧图地址(只看 ready 的 blob) */
export async function posterUrls(conn: Pick<typeof db, "select">, videoIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!videoIds.length) return out;
  const rows = await conn
    .select({ assetId: cAssetFiles.assetId, storageKey: cBlobs.storageKey, state: cBlobs.state })
    .from(cAssetFiles)
    .innerJoin(cBlobs, eq(cBlobs.id, cAssetFiles.blobId))
    .where(and(inArray(cAssetFiles.assetId, [...new Set(videoIds)]), eq(cAssetFiles.slot, POSTER_SLOT)));
  for (const r of rows) if (r.state === "ready") out.set(r.assetId, storage.publicUrl(r.storageKey));
  return out;
}

const inflight = new Set<string>();
const failedAt = new Map<string, number>();
const RETRY_AFTER_MS = 10 * 60_000;
/** 串行处理,单机不给工具箱和磁盘添堵;队列过长时丢掉多余的,下次读到再排 */
const MAX_QUEUE = 200;
const waiting: string[] = [];
let draining = false;

/** 排队补截(不等结果);已有图、在排、近期失败过的跳过 */
export function schedulePosters(videoIds: string[]): void {
  if (!env.TOOLBOX_URL) return;
  const now = Date.now();
  for (const id of videoIds) {
    if (inflight.has(id) || now - (failedAt.get(id) ?? 0) < RETRY_AFTER_MS || waiting.length >= MAX_QUEUE) continue;
    inflight.add(id);
    waiting.push(id);
  }
  if (!draining) void drain();
}

async function drain() {
  draining = true;
  try {
    for (let id = waiting.shift(); id; id = waiting.shift()) {
      try {
        if (!(await ensurePoster(id))) failedAt.set(id, Date.now());
        else failedAt.delete(id);
      } catch (err) {
        failedAt.set(id, Date.now());
        log.warn("视频首帧截取失败", { assetId: id, err: err instanceof Error ? err.message : err });
      } finally {
        inflight.delete(id);
      }
    }
  } finally {
    draining = false;
  }
}

/** 截一个视频的首帧并挂上 poster 槽位;已有则直接返回 true。工具箱不可用或截不出返回 false */
export async function ensurePoster(assetId: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!env.TOOLBOX_URL) return false;
  const [asset] = await db.select().from(cAssets).where(eq(cAssets.id, assetId));
  if (!asset || asset.kind !== "video" || asset.status !== "ready") return false;
  const files = await db
    .select({ slot: cAssetFiles.slot, storageKey: cBlobs.storageKey, state: cBlobs.state })
    .from(cAssetFiles)
    .innerJoin(cBlobs, eq(cBlobs.id, cAssetFiles.blobId))
    .where(eq(cAssetFiles.assetId, assetId));
  if (files.some((f) => f.slot === POSTER_SLOT && f.state === "ready")) return true;
  const videoKey = files.find((f) => f.slot === "" && f.state === "ready")?.storageKey ?? asset.storageKey;
  if (!videoKey) return false;
  const res = await fetcher(`${env.TOOLBOX_URL}/ffmpeg/frame?key=${encodeURIComponent(videoKey)}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    log.warn("工具箱截帧未成功", { assetId, status: res.status });
    return false;
  }
  const jpeg = new Uint8Array(await res.arrayBuffer());
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return false;
  const sha256 = createHash("sha256").update(jpeg).digest("hex");
  // 内容寻址:同一视频重截得到同一 key,重复写入无害
  const key = `${asset.projectId}/posters/${assetId}-${sha256.slice(0, 12)}.jpg`;
  await storage.put(key, jpeg, "image/jpeg");
  await db.transaction(async (tx) => {
    const [current] = await tx.select({ id: cAssets.id }).from(cAssets).where(eq(cAssets.id, assetId)).for("update");
    if (!current) return; // 截帧期间资产被删了:文件留给回收
    const blob = await registerBlob(tx, { backend: asset.backend, storageKey: key, sha256, size: jpeg.length, mime: "image/jpeg" });
    await bindAssetFile(tx, assetId, POSTER_SLOT, blob.id);
  });
  return true;
}
