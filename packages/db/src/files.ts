/** 不可变文件目录与引用。引用写入锁 blob,GC 标记删除后禁止新引用。 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { ActiwaveDb } from './client';
import type { JobTransaction } from './jobs';
import { cAssetFiles, cAssets, cBlobs, cExportJobs, cFileControl, cProjects, cProjectVersions, cVersionFiles, type FileManifestEntry } from './schema';
export interface CatalogStorage { inspect(key: string): Promise<{ sha256: string; size: number; mime: string }>; listKeys(): AsyncIterable<string>; delete(key: string): Promise<void>; publicUrl(key: string): string }
export async function registerBlob(tx: JobTransaction, file: { backend: string; storageKey: string; sha256: string; size: number; mime: string }) {
  await tx.insert(cBlobs).values(file).onConflictDoNothing({ target: [cBlobs.backend, cBlobs.storageKey] });
  const [blob] = await tx.select().from(cBlobs).where(and(eq(cBlobs.backend, file.backend), eq(cBlobs.storageKey, file.storageKey))).for('update');
  if (!blob || blob.state === 'deleting' || blob.state === 'deleted') throw new Error('文件已进入回收,不能新增引用');
  if (blob.sha256 !== file.sha256 || blob.size !== file.size) throw new Error(`文件校验冲突:${file.storageKey}`);
  if (blob.state === 'missing') await tx.update(cBlobs).set({ state: 'ready' }).where(eq(cBlobs.id, blob.id));
  return { ...blob, state: 'ready' as const };
}
async function lockReadyBlob(tx: JobTransaction, blobId: string) {
  const [blob] = await tx.select().from(cBlobs).where(eq(cBlobs.id, blobId)).for('update');
  if (blob?.state !== 'ready') throw new Error('文件尚未就绪或正在回收');
  await tx.update(cBlobs).set({ unreferencedAt: null }).where(eq(cBlobs.id, blobId));
  return blob;
}
export async function bindAssetFile(tx: JobTransaction, assetId: string, slot: string, blobId: string) {
  await lockReadyBlob(tx, blobId);
  await tx.insert(cAssetFiles).values({ assetId, slot, blobId }).onConflictDoUpdate({ target: [cAssetFiles.assetId, cAssetFiles.slot], set: { blobId } });
}
export async function bindVersionFile(tx: JobTransaction, versionId: string, url: string, blobId: string) {
  await lockReadyBlob(tx, blobId);
  await tx.insert(cVersionFiles).values({ versionId, url, blobId }).onConflictDoNothing();
  const [ref] = await tx.select().from(cVersionFiles).where(and(eq(cVersionFiles.versionId, versionId), eq(cVersionFiles.url, url)));
  if (ref!.blobId !== blobId) throw new Error('发布版本文件引用不可覆盖');
}
export async function assetFileRows(tx: Pick<ActiwaveDb, 'select'>, assetIds: string[]) {
  if (!assetIds.length) return [];
  return tx.select({ assetId: cAssetFiles.assetId, slot: cAssetFiles.slot, blob: cBlobs }).from(cAssetFiles).innerJoin(cBlobs, eq(cBlobs.id, cAssetFiles.blobId)).where(inArray(cAssetFiles.assetId, assetIds));
}
export async function hydrateAssetFiles<T extends { id: string; storageKey: string | null; provenance: unknown }>(db: Pick<ActiwaveDb, 'select'>, assets: T[]): Promise<T[]> {
  const refs = await assetFileRows(db, assets.map(a => a.id));
  return assets.map(asset => {
    const files = refs.filter(f => f.assetId === asset.id && f.blob.state === 'ready');
    if (!files.length) return asset; // 未回填旧记录兼容读取;GC 在全量校验前保持关闭。
    const single = files.find(f => f.slot === '');
    if (single) return { ...asset, storageKey: single.blob.storageKey };
    const p = (asset.provenance ?? {}) as Record<string, unknown>;
    const items = Array.isArray(p.items) ? p.items as Array<Record<string, unknown>> : [];
    return { ...asset, storageKey: asset.storageKey ?? `group/${asset.id}`, provenance: { ...p, items: items.map(i => ({ ...i, storageKey: files.find(f => f.slot === i.slot)?.blob.storageKey ?? i.storageKey })) } };
  });
}
export function legacyAssetKeys(asset: { storageKey: string | null; provenance: unknown; id?: string; projectId?: string }): Array<{ slot: string; key: string }> {
  const items = (asset.provenance as { items?: Array<{ slot: string; ext?: string; storageKey?: string }> } | null)?.items;
  const prefix = asset.storageKey ?? (asset.id && asset.projectId ? `${asset.projectId}/tmp/${asset.id}` : null);
  return items?.length && prefix ? items.filter(i => i.ext).map(i => ({ slot: i.slot, key: i.storageKey ?? `${prefix}/${i.slot}.${i.ext}` })) : asset.storageKey ? [{ slot: '', key: asset.storageKey }] : [];
}
/** 文件IO在事务外,每个资产的引用写入再锁项目/资产并确认locator未变。 */
export async function ensureAssetFiles(db: ActiwaveDb, storage: CatalogStorage, asset: typeof cAssets.$inferSelect) {
  const known = await assetFileRows(db, [asset.id]);
  const keys = legacyAssetKeys(asset);
  const missing = keys.filter(k => !known.some(r => r.slot === k.slot && r.blob.state === 'ready'));
  const inspected = await Promise.all(missing.map(async k => ({ ...k, meta: await storage.inspect(k.key) })));
  await db.transaction(async tx => {
    await tx.select({ id: cProjects.id }).from(cProjects).where(eq(cProjects.id, asset.projectId)).for('update');
    const [current] = await tx.select().from(cAssets).where(eq(cAssets.id, asset.id)).for('update');
    if (!current || JSON.stringify(legacyAssetKeys(current)) !== JSON.stringify(keys)) throw new Error('资产引用在校验期间改变,请重试');
    for (const file of inspected) { const blob = await registerBlob(tx, { backend: current.backend, storageKey: file.key, ...file.meta }); await bindAssetFile(tx, asset.id, file.slot, blob.id); }
  });
}
export function localKeyOf(url: string): string | null {
  const marker = '/api/files/', index = url.indexOf(marker);
  if (index < 0) return null;
  try { const key = decodeURIComponent(url.slice(index + marker.length).split(/[?#]/)[0]!); return key && !key.includes('..') && !key.startsWith('/') ? key : null; } catch { return null; }
}
export function fileUrls(value: unknown): string[] {
  const found = new Set<string>();
  const walk = (v: unknown) => { if (typeof v === 'string' && (v.startsWith('/api/files/') || /^https?:\/\//.test(v)) && localKeyOf(v)) found.add(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(value); return [...found];
}
export async function backfillFiles(db: ActiwaveDb, storage: CatalogStorage) {
  const issues: Array<{ kind: string; id: string; key: string; error: string }> = [];
  let assets = 0, versions = 0, files = 0;
  for (const asset of await db.select().from(cAssets)) if (legacyAssetKeys(asset).length) {
    try { await ensureAssetFiles(db, storage, asset); assets++; } catch (e) { for (const f of legacyAssetKeys(asset)) issues.push({ kind: 'asset', id: asset.id, key: f.key, error: String(e) }); }
  }
  for (const version of await db.select().from(cProjectVersions)) {
    const manifest: FileManifestEntry[] = []; let complete = true;
    for (const url of fileUrls(version.bundle)) {
      const key = localKeyOf(url)!;
      try {
        const meta = await storage.inspect(key);
        const blob = await db.transaction(async tx => { const b = await registerBlob(tx, { backend: 'local', storageKey: key, ...meta }); await bindVersionFile(tx, version.id, url, b.id); return b; });
        manifest.push({ blobId: blob.id, backend: blob.backend, storageKey: key, url, ...meta });
      } catch (e) { complete = false; issues.push({ kind: 'version', id: version.id, key, error: String(e) }); }
    }
    // 源快照素材引用的文件(画布板的图等,不进发布包)也算进清单:只按发布包重建,回填一次就把它们去掉,之后改编会报「源快照文件清单不完整」
    const snapshotBlobs = ((version.sourceSnapshot as { files?: Array<{ blobId?: unknown }> } | null)?.files ?? []).flatMap(f => typeof f.blobId === 'string' ? [f.blobId] : []);
    for (const blobId of new Set(snapshotBlobs)) {
      if (manifest.some(m => m.blobId === blobId)) continue;
      const [known] = await db.select().from(cBlobs).where(eq(cBlobs.id, blobId));
      if (!known) { complete = false; issues.push({ kind: 'version', id: version.id, key: blobId, error: '源快照引用的文件不在文件目录里' }); continue; }
      try {
        const meta = await storage.inspect(known.storageKey);
        const url = storage.publicUrl(known.storageKey);
        const blob = await db.transaction(async tx => { const b = await registerBlob(tx, { backend: known.backend, storageKey: known.storageKey, ...meta }); await bindVersionFile(tx, version.id, url, b.id); return b; });
        manifest.push({ blobId: blob.id, backend: blob.backend, storageKey: blob.storageKey, url, ...meta });
      } catch (e) { complete = false; issues.push({ kind: 'version', id: version.id, key: known.storageKey, error: String(e) }); }
    }
    if (complete) { await db.update(cProjectVersions).set({ fileManifest: manifest }).where(eq(cProjectVersions.id, version.id)); versions++; }
  }
  for (const job of await db.select().from(cExportJobs)) if (job.storageKey && job.status === 'done') {
    try { const meta = await storage.inspect(job.storageKey); await db.transaction(async tx => { const blob = await registerBlob(tx, { backend: 'local', storageKey: job.storageKey!, ...meta }); await tx.update(cExportJobs).set({ blobId: blob.id }).where(eq(cExportJobs.id, job.id)); }); }
    catch (e) { issues.push({ kind: 'export', id: job.id, key: job.storageKey, error: String(e) }); }
  }
  // 包括 W1 为保留旧URL留下的副本,不能只扫描当前资产表。
  for await (const key of storage.listKeys()) {
    try { const meta = await storage.inspect(key); await db.transaction(tx => registerBlob(tx, { backend: 'local', storageKey: key, ...meta })); files++; }
    catch (e) { issues.push({ kind: 'file', id: key, key, error: String(e) }); }
  }
  await db.insert(cFileControl).values({ id: 'global' }).onConflictDoNothing();
  await db.update(cFileControl).set({ backfillCompletedAt: issues.length ? null : new Date(), gcEnabled: false }).where(eq(cFileControl.id, 'global'));
  return { assets, versions, files, issues };
}
const noRefs = (id: string) => sql`NOT EXISTS (SELECT 1 FROM c_asset_files WHERE blob_id=${id}) AND NOT EXISTS (SELECT 1 FROM c_version_files WHERE blob_id=${id}) AND NOT EXISTS (SELECT 1 FROM c_export_jobs WHERE blob_id=${id}) AND NOT EXISTS (SELECT 1 FROM c_generation_executions WHERE asset_id IS NOT NULL AND result->>'storageKey'=(SELECT storage_key FROM c_blobs WHERE id=${id}))`;
/** 默认关闭。全量回填+恢复验证+7日观察和7日无引用保留期同时满足才可回收。 */
export async function collectFiles(db: ActiwaveDb, storage: CatalogStorage, now = new Date()) {
  const candidates = await db.transaction(async tx => {
    await tx.insert(cFileControl).values({ id: 'global' }).onConflictDoNothing();
    const [control] = await tx.select().from(cFileControl).where(eq(cFileControl.id, 'global')).for('update');
    if (!control?.gcEnabled || !control.backfillCompletedAt || !control.restoreVerifiedAt || now.getTime() - control.backfillCompletedAt.getTime() < 7*86400_000 || control.backupLeaseUntil && control.backupLeaseUntil > now) return [];
    // 观察期内出现未完成回填的新记录也必须阻断GC,不能只相信历史完成标记。
    const [uncataloged] = await tx.execute(sql`SELECT 1 WHERE EXISTS (SELECT 1 FROM c_project_versions WHERE file_manifest IS NULL)
      OR EXISTS (SELECT 1 FROM c_assets a WHERE a.storage_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM c_asset_files f WHERE f.asset_id=a.id))`);
    if (uncataloged) return [];
    const rows = await tx.select().from(cBlobs).where(and(eq(cBlobs.backend, 'local'), inArray(cBlobs.state, ['ready', 'deleting']))).for('update', { skipLocked: true });
    const selected = [];
    for (const blob of rows) {
      const [unreferenced] = await tx.select({ id: cBlobs.id }).from(cBlobs).where(and(eq(cBlobs.id, blob.id), noRefs(blob.id)));
      if (!unreferenced) { if (blob.unreferencedAt) await tx.update(cBlobs).set({ unreferencedAt: null }).where(eq(cBlobs.id, blob.id)); continue; }
      if (!blob.unreferencedAt) { await tx.update(cBlobs).set({ unreferencedAt: now }).where(eq(cBlobs.id, blob.id)); continue; }
      if (now.getTime() - blob.unreferencedAt.getTime() < 7*86400_000) continue;
      await tx.update(cBlobs).set({ state: 'deleting' }).where(eq(cBlobs.id, blob.id)); selected.push(blob);
    }
    return selected;
  });
  const deleted = [];
  for (const blob of candidates) {
    await storage.delete(blob.storageKey); // 失败保留deleting,下次可重试;新引用已被栅栏拒绝。
    await db.update(cBlobs).set({ state: 'deleted' }).where(and(eq(cBlobs.id, blob.id), eq(cBlobs.state, 'deleting'))); deleted.push(blob.id);
  }
  return deleted;
}
