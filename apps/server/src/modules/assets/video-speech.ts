/**
 * 视频里说的话(ADR-101):工具箱听写视频自己的声音,每个字从第几毫秒开始,存成 JSON 挂在同一资产的 `speech` 槽位上。
 * 只和视频有关,和台词无关:台词改了不用重听,组装发布包时拿当前的台词去对(projects/line-cues.ts)。
 * 没有声音、没人说话的视频也存一份空的,不再重听。排队与存放见 video-derived.ts。
 */
import { and, eq, inArray } from "drizzle-orm";
import { cAssetFiles, cAssets, cBlobs } from "@actiwave/db";
import { env } from "../../config";
import { log } from "../../common/log";
import type { db } from "../../infra/db/client";
import { storage } from "../../infra/storage";
import type { SpeechTranscript } from "../projects/line-cues";
import { attachDerived, derivedQueue, videoMissing } from "./video-derived";

export const SPEECH_SLOT = "speech";
/** 发布前最多等听写这么久;没等到的拍按时间依次展示,不拦发布 */
const PUBLISH_WAIT_MS = 45_000;

/** 工具箱返回的、存下来的 JSON → 听写结果;格式不对返回 null */
export function parseTranscript(raw: unknown): SpeechTranscript | null {
  const v = raw as { ms?: unknown; tokens?: unknown } | null;
  if (!v || typeof v.ms !== "number" || !Array.isArray(v.tokens)) return null;
  const ok = v.tokens.every((t) => Array.isArray(t) && typeof t[0] === "string" && typeof t[1] === "number" && Number.isFinite(t[1]));
  return ok ? { ms: v.ms, tokens: v.tokens as Array<[string, number]> } : null;
}

/** 听写一个视频并挂上 speech 槽位;已有则直接返回 true。工具箱不可用或听不了返回 false */
export async function ensureSpeech(assetId: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!env.TOOLBOX_URL) return false;
  const video = await videoMissing(assetId, SPEECH_SLOT);
  if (!video || video === "done") return video === "done";
  const url = `${env.TOOLBOX_URL}/speech/tokens?key=${encodeURIComponent(video.videoKey)}`;
  let res = await fetcher(url, { signal: AbortSignal.timeout(150_000) });
  // 工具箱同时只听一个:另一个进程正占着就等一等
  for (let i = 0; res.status === 503 && i < 10; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    res = await fetcher(url, { signal: AbortSignal.timeout(150_000) });
  }
  if (!res.ok) {
    log.warn("工具箱听写未成功", { assetId, status: res.status });
    return false;
  }
  const speech = parseTranscript(await res.json().catch(() => null));
  if (!speech) return false;
  await attachDerived(video.asset, { slot: SPEECH_SLOT, dir: "speech", ext: "json", mime: "application/json", body: new TextEncoder().encode(JSON.stringify(speech)) });
  return true;
}

/** 排队听写(不等结果);听过的、在排的、近期失败过的跳过 */
export const scheduleSpeech = derivedQueue("视频听写", (id) => ensureSpeech(id));

/** 发布前把还没听写的视频听完;超过时限就不等了,剩下的留给后台 */
export async function settleSpeech(assetIds: string[]): Promise<void> {
  if (!env.TOOLBOX_URL || !assetIds.length) return;
  const deadline = Date.now() + PUBLISH_WAIT_MS;
  for (const [i, id] of assetIds.entries()) {
    const left = deadline - Date.now();
    const done = left > 0 && (await Promise.race([
      ensureSpeech(id).then(() => true, (err: unknown) => {
        log.warn("视频听写失败", { assetId: id, err: err instanceof Error ? err.message : err });
        return true;
      }),
      new Promise<false>((r) => setTimeout(() => r(false), left).unref()),
    ]));
    if (!done) return scheduleSpeech(assetIds.slice(i));
  }
}

/** 本作品里这些地址的视频:地址 → 资产 id 与听写结果(还没听写的没有 speech) */
export async function speechOf(
  conn: Pick<typeof db, "select">,
  projectId: string,
  urls: ReadonlySet<string>,
): Promise<Map<string, { assetId: string; speech: SpeechTranscript | null }>> {
  const out = new Map<string, { assetId: string; speech: SpeechTranscript | null }>();
  if (!urls.size) return out;
  const assets = await conn
    .select({ id: cAssets.id, storageKey: cAssets.storageKey })
    .from(cAssets)
    .where(and(eq(cAssets.projectId, projectId), eq(cAssets.kind, "video"), eq(cAssets.status, "ready")));
  const files = assets.length
    ? await conn
        .select({ assetId: cAssetFiles.assetId, slot: cAssetFiles.slot, storageKey: cBlobs.storageKey })
        .from(cAssetFiles)
        .innerJoin(cBlobs, eq(cBlobs.id, cAssetFiles.blobId))
        .where(and(inArray(cAssetFiles.assetId, assets.map((a) => a.id)), eq(cBlobs.state, "ready")))
    : [];
  await Promise.all(assets.map(async (a) => {
    const own = files.filter((f) => f.assetId === a.id);
    const used = [a.storageKey, own.find((f) => f.slot === "")?.storageKey].flatMap((k) => (k ? [storage.publicUrl(k)] : [])).filter((u) => urls.has(u));
    if (!used.length) return;
    const key = own.find((f) => f.slot === SPEECH_SLOT)?.storageKey;
    const speech = key ? await readTranscript(key) : null;
    for (const url of used) out.set(url, { assetId: a.id, speech });
  }));
  return out;
}

async function readTranscript(key: string): Promise<SpeechTranscript | null> {
  try {
    return parseTranscript(JSON.parse(new TextDecoder().decode(await storage.get(key))));
  } catch (err) {
    log.warn("听写结果读不出来", { key, err: err instanceof Error ? err.message : err });
    return null;
  }
}
