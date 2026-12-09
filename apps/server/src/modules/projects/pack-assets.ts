/**
 * 纹样包位图素材（ADR-061 补充九，播放器皮肤 B2c）：源文件随代码在 `packages/theme/assets/<id>/<version>/`，
 * 镜像里也带着。服务端启动时同步进对象存储（`packs/<id>/<version>/…`，同一版本目录写入后不再覆盖）并登记文件目录；
 * 组装发布包（草稿试玩与发布）时把已同步素材的地址写进 `skin.assets`，发布时随文件清单绑定到版本，导出按 URL 扫描打包。
 * 源文件缺失、或对象存储里同 key 内容不同（改了素材却没升纹样包版本）时只记日志，回廊退回封面虚化，不影响发布。
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Logger } from "@nestjs/common";
import { cBlobs, type FileManifestEntry } from "@actiwave/db";
import { registerBlob } from "@actiwave/db/files";
import type { JobTransaction } from "@actiwave/db/jobs";
import { getOrnament, listOrnaments, packAssetFiles, packAssetKey, type OrnamentPack, type PackAssetUrls } from "@actiwave/theme";
import { and, eq } from "drizzle-orm";
import { db } from "../../infra/db/client";
import { storage } from "../../infra/storage";

const log = new Logger("PackAssets");

/** 已同步进对象存储的素材 key（启动同步后填好；测试可直接调用 syncPackAssets） */
const synced = new Set<string>();

export interface SyncResult {
  synced: string[];
  skipped: { key: string; reason: string }[];
}

/** 把所有纹样包的位图素材同步进对象存储并登记；可重复调用（已有且内容相同的直接登记） */
export async function syncPackAssets(dir: string, packs: OrnamentPack[] = listOrnaments(), conn: typeof db = db): Promise<SyncResult> {
  const result: SyncResult = { synced: [], skipped: [] };
  for (const pack of packs) {
    for (const rel of packAssetFiles(pack)) {
      const key = packAssetKey(pack, rel);
      let bytes: Buffer;
      try {
        bytes = await readFile(join(dir, pack.id, String(pack.version), rel));
      } catch {
        result.skipped.push({ key, reason: "源文件缺失" });
        continue;
      }
      try {
        await storage.put(key, bytes);
        const meta = await storage.inspect(key);
        await conn.transaction((tx) => registerBlob(tx as unknown as JobTransaction, { backend: "local", storageKey: key, ...meta }));
        synced.add(key);
        result.synced.push(key);
      } catch (e) {
        result.skipped.push({ key, reason: (e as Error).message });
      }
    }
  }
  for (const s of result.skipped) log.warn(`纹样包素材未同步 ${s.key}：${s.reason}`);
  if (result.synced.length) log.log(`纹样包素材已同步 ${result.synced.length} 个`);
  return result;
}

/** 主题所选纹样包里已同步素材的地址；没有或不全时缺省 */
export function packAssetUrls(ornament: string | undefined): PackAssetUrls | undefined {
  const pack = getOrnament(ornament);
  if (!pack) return undefined;
  /** 一组素材全部同步好才给地址，缺一张就整组不给（播放器退回封面虚化或矢量名牌） */
  const urls = <T extends Record<string, string>>(rels: T): T | undefined => {
    const keys = Object.entries(rels).map(([k, rel]) => [k, packAssetKey(pack, rel)] as const);
    if (!keys.every(([, key]) => synced.has(key))) return undefined;
    return Object.fromEntries(keys.map(([k, key]) => [k, storage.publicUrl(key)])) as T;
  };
  const b = pack.player?.backdrop;
  const p = pack.player?.plate;
  const backdrop = b ? urls({ landscape: b.landscape, portrait: b.portrait }) : undefined;
  const plate = p ? urls({ normal: p.normal, active: p.active, ...(p.primary ? { primary: p.primary.file } : {}) }) : undefined;
  const i = pack.player?.menuIcons;
  const menuIcons = i ? urls({ gallery: i.gallery, codex: i.codex, ending: i.ending }) : undefined;
  if (!backdrop && !plate && !menuIcons) return undefined;
  return { ...(backdrop ? { backdrop } : {}), ...(plate ? { plate } : {}), ...(menuIcons ? { menuIcons } : {}) };
}

/** 发布：发布包里用到的纹样包素材 → 文件清单条目（登记过的才收） */
export async function packAssetManifest(assets: PackAssetUrls | undefined, conn: typeof db = db): Promise<FileManifestEntry[]> {
  const urls = [
    ...(assets?.backdrop ? [assets.backdrop.landscape, assets.backdrop.portrait] : []),
    ...(assets?.plate ? [assets.plate.normal, assets.plate.active, ...(assets.plate.primary ? [assets.plate.primary] : [])] : []),
    ...(assets?.menuIcons ? [assets.menuIcons.gallery, assets.menuIcons.codex, assets.menuIcons.ending] : []),
  ];
  const out: FileManifestEntry[] = [];
  for (const url of urls) {
    const key = [...synced].find((k) => storage.publicUrl(k) === url);
    if (!key) continue;
    const [blob] = await conn.select().from(cBlobs).where(and(eq(cBlobs.backend, "local"), eq(cBlobs.storageKey, key)));
    if (!blob || blob.state !== "ready" || !blob.sha256 || blob.size === null) continue;
    out.push({ blobId: blob.id, backend: blob.backend, storageKey: blob.storageKey, url, sha256: blob.sha256, size: blob.size, mime: blob.mime });
  }
  return out;
}

/** 测试用：清空已同步记录 */
export function resetPackAssetsForTest(): void {
  synced.clear();
}
