/**
 * 从视频算出来、挂在同一资产上的小文件:首帧图(video-poster.ts)、听写(video-speech.ts)。
 * 都由工具箱服务(apps/toolbox)在后台懒算:上传、采纳、读到时发现缺了就排一次,串行处理;
 * 工具箱没配、不在、算不出来都静默跳过,用到它的地方各有退路。
 */
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { cAssetFiles, cAssets, cBlobs } from "@actiwave/db";
import { bindAssetFile, registerBlob } from "@actiwave/db/files";
import { env } from "../../config";
import { log } from "../../common/log";
import { db } from "../../infra/db/client";
import { storage } from "../../infra/storage";

const RETRY_AFTER_MS = 10 * 60_000;
/** 队列过长时丢掉多余的,下次读到再排 */
const MAX_QUEUE = 200;

/** 后台队列:串行处理,单机不给工具箱和磁盘添堵;已在排、近期失败过的跳过 */
export function derivedQueue(name: string, ensure: (assetId: string) => Promise<boolean>): (assetIds: string[]) => void {
  const inflight = new Set<string>();
  const failedAt = new Map<string, number>();
  const waiting: string[] = [];
  let draining = false;
  const drain = async () => {
    draining = true;
    try {
      for (let id = waiting.shift(); id; id = waiting.shift()) {
        try {
          if (!(await ensure(id))) failedAt.set(id, Date.now());
          else failedAt.delete(id);
        } catch (err) {
          failedAt.set(id, Date.now());
          log.warn(`${name}失败`, { assetId: id, err: err instanceof Error ? err.message : err });
        } finally {
          inflight.delete(id);
        }
      }
    } finally {
      draining = false;
    }
  };
  return (assetIds) => {
    if (!env.TOOLBOX_URL) return;
    const now = Date.now();
    for (const id of assetIds) {
      if (inflight.has(id) || now - (failedAt.get(id) ?? 0) < RETRY_AFTER_MS || waiting.length >= MAX_QUEUE) continue;
      inflight.add(id);
      waiting.push(id);
    }
    if (!draining) void drain();
  };
}

/** 视频资产这个槽位上还缺文件时,给出视频本体的 key;已经有了返回 "done",资产不能用返回 null */
export async function videoMissing(assetId: string, slot: string) {
  const [asset] = await db.select().from(cAssets).where(eq(cAssets.id, assetId));
  if (!asset || asset.kind !== "video" || asset.status !== "ready") return null;
  const files = await db
    .select({ slot: cAssetFiles.slot, storageKey: cBlobs.storageKey, state: cBlobs.state })
    .from(cAssetFiles)
    .innerJoin(cBlobs, eq(cBlobs.id, cAssetFiles.blobId))
    .where(eq(cAssetFiles.assetId, assetId));
  if (files.some((f) => f.slot === slot && f.state === "ready")) return "done" as const;
  const videoKey = files.find((f) => f.slot === "" && f.state === "ready")?.storageKey ?? asset.storageKey;
  return videoKey ? { asset, videoKey } : null;
}

/** 存下算好的文件并挂到资产的槽位上;内容寻址:同一视频重算得到同一 key,重复写入无害 */
export async function attachDerived(
  asset: typeof cAssets.$inferSelect,
  file: { slot: string; dir: string; ext: string; mime: string; body: Uint8Array },
): Promise<void> {
  const sha256 = createHash("sha256").update(file.body).digest("hex");
  const key = `${asset.projectId}/${file.dir}/${asset.id}-${sha256.slice(0, 12)}.${file.ext}`;
  await storage.put(key, file.body, file.mime);
  await db.transaction(async (tx) => {
    const [current] = await tx.select({ id: cAssets.id }).from(cAssets).where(eq(cAssets.id, asset.id)).for("update");
    if (!current) return; // 处理期间资产被删了:文件留给回收
    const blob = await registerBlob(tx, { backend: asset.backend, storageKey: key, sha256, size: file.body.length, mime: file.mime });
    await bindAssetFile(tx, asset.id, file.slot, blob.id);
  });
}
