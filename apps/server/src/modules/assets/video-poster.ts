/**
 * 视频首帧图(ADR-070):视频资产的第一帧截成 JPEG,挂在同一资产的 `poster` 槽位上,
 * 分镜缩略图(剧情画布、回廊、卷首)优先用它,不再用另行生成的 AI 首帧图。
 *
 * 截帧由独立的工具箱服务(apps/toolbox,内网 ffmpeg)完成;没配 TOOLBOX_URL、服务不在、
 * 截不出来时都静默跳过,缩略图退回 AI 首帧图,不影响其他功能。排队与存放见 video-derived.ts。
 */
import { and, eq, inArray } from "drizzle-orm";
import { cAssetFiles, cBlobs } from "@actiwave/db";
import { env } from "../../config";
import { log } from "../../common/log";
import type { db } from "../../infra/db/client";
import { storage } from "../../infra/storage";
import { attachDerived, derivedQueue, videoMissing } from "./video-derived";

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

/** 排队补截(不等结果);已有图、在排、近期失败过的跳过 */
export const schedulePosters = derivedQueue("视频首帧截取", (id) => ensurePoster(id));

/** 截一个视频的首帧并挂上 poster 槽位;已有则直接返回 true。工具箱不可用或截不出返回 false */
export async function ensurePoster(assetId: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!env.TOOLBOX_URL) return false;
  const video = await videoMissing(assetId, POSTER_SLOT);
  if (!video || video === "done") return video === "done";
  const res = await fetcher(`${env.TOOLBOX_URL}/ffmpeg/frame?key=${encodeURIComponent(video.videoKey)}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    log.warn("工具箱截帧未成功", { assetId, status: res.status });
    return false;
  }
  const jpeg = new Uint8Array(await res.arrayBuffer());
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return false;
  await attachDerived(video.asset, { slot: POSTER_SLOT, dir: "posters", ext: "jpg", mime: "image/jpeg", body: jpeg });
  return true;
}
