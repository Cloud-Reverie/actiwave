import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { describe as describeResult, mountIsReadOnly, restoreDrillStorage } from '../../../scripts/drill/restore-storage.mjs';

/**
 * 上线演练的存储卷还原(scripts/drill/restore-storage.mjs,drill.sh db-restore 调用):演练库换成某份备份后,
 * 演练存储卷也要换成同一份备份的文件,部署前备份才找得到被引用的文件。快照列的文件从备份对象池来,
 * 库里其余 ready 的文件从生产存储补,都核 sha256 和大小;生产那边只读。
 */
let dir: string;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
async function put(path: string, text: string) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, text); }
async function walk(root: string, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const key = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...await walk(root, key)); else out.push(key);
  }
  return out.sort();
}

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'actiwave-drill-storage-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function fixture() {
  const storage = join(dir, 'storage'), manifest = join(dir, 'snap/manifest.json'), pool = join(dir, 'blobs'), prod = join(dir, 'prod');
  // 演练卷里上一次留下的东西要清掉
  await put(join(storage, 'old/left-over.png'), 'stale');
  // 快照:两个 key 内容相同(对象池去重后只有一份),一个不同
  const a = 'image-a', b = 'video-b';
  await put(join(pool, sha(a).slice(0, 2), sha(a)), a);
  await put(join(pool, sha(b).slice(0, 2), sha(b)), b);
  await put(manifest, JSON.stringify({ formatVersion: 1, files: [
    { key: 'p1/assets/a.png', sha256: sha(a), size: a.length },
    { key: 'p2/assets/a-copy.png', sha256: sha(a), size: a.length },
    { key: 'p1/videos/b.mp4', sha256: sha(b), size: b.length },
  ] }));
  // 生产存储:快照列的文件内容已经变了也不该用它;其余 ready 文件一个在、一个内容变了、一个已经没了
  await put(join(prod, 'p1/assets/a.png'), 'changed later');
  await put(join(prod, 'p1/tmp/c.png'), 'unreferenced-c');
  await put(join(prod, 'p1/tmp/d.png'), 'changed-d');
  await put(join(prod, 'p1/tmp/e.png'), 'no-digest-e');
  await put(join(prod, 'p3/newer.png'), 'not in the drill db');
  const readyBlobs = [
    { storageKey: 'p1/assets/a.png', sha256: sha(a), size: a.length },
    { storageKey: 'p1/tmp/c.png', sha256: sha('unreferenced-c'), size: 'unreferenced-c'.length },
    { storageKey: 'p1/tmp/d.png', sha256: sha('original-d'), size: 'original-d'.length },
    { storageKey: 'p1/tmp/e.png', sha256: null, size: null },
    { storageKey: 'p1/tmp/gone.png', sha256: sha('gone'), size: 4 },
  ];
  return { storage, manifest, pool, prodStorage: prod, readyBlobs };
}

it('restores the snapshot files from the pool and fills the other ready files from production storage', async () => {
  const f = await fixture();
  const result = await restoreDrillStorage({ ...f, requireReadOnly: false });
  expect(result).toEqual({ cleared: 1, snapshotFiles: 3, snapshotBytes: 21, otherReady: 4, fromProd: 2, fromProdBytes: 25, absentInProd: 1, changedInProd: 1, noDigest: 1 });
  expect(await walk(f.storage)).toEqual(['p1/assets/a.png', 'p1/tmp/c.png', 'p1/tmp/e.png', 'p1/videos/b.mp4', 'p2/assets/a-copy.png']);
  expect(await readFile(join(f.storage, 'p1/assets/a.png'), 'utf8')).toBe('image-a');
  expect(await readFile(join(f.storage, 'p2/assets/a-copy.png'), 'utf8')).toBe('image-a');
  expect(await readFile(join(f.storage, 'p1/tmp/c.png'), 'utf8')).toBe('unreferenced-c');
  // 生产那边一个字节都不动
  expect(await walk(f.prodStorage)).toEqual(['p1/assets/a.png', 'p1/tmp/c.png', 'p1/tmp/d.png', 'p1/tmp/e.png', 'p3/newer.png']);
  expect(await readFile(join(f.prodStorage, 'p1/assets/a.png'), 'utf8')).toBe('changed later');
  expect(describeResult(result)).toContain('按快照从备份对象池放回 3 个文件');
});

it('stops on a damaged pool object without leaving partial files', async () => {
  const f = await fixture();
  const b = 'video-b';
  await writeFile(join(f.pool, sha(b).slice(0, 2), sha(b)), 'tampered');
  await expect(restoreDrillStorage({ ...f, requireReadOnly: false })).rejects.toThrow('备份对象池里的文件和快照记录对不上');
  expect((await walk(f.storage)).filter(key => key.endsWith('.drill-partial'))).toEqual([]);
});

it('refuses to touch anything when production storage is the drill storage or not mounted read-only', async () => {
  const f = await fixture();
  await expect(restoreDrillStorage({ ...f, prodStorage: f.storage, requireReadOnly: false })).rejects.toThrow('同一个目录');
  await expect(restoreDrillStorage({ ...f })).rejects.toThrow('不是只读挂载');
  expect(await walk(f.storage)).toEqual(['old/left-over.png']);
});

it('rejects keys that climb out of the storage root', async () => {
  const f = await fixture();
  await expect(restoreDrillStorage({ ...f, readyBlobs: [{ storageKey: '../escape.png', sha256: null, size: null }], requireReadOnly: false })).rejects.toThrow('不合法');
});

it('reads read-only mounts from mountinfo', async () => {
  const info = [
    '612 590 0:52 / /repo/var/storage rw,relatime - overlay overlay rw',
    '613 590 253:1 /var/lib/docker/volumes/actiwave-prod_storage/_data /drill-prod-storage ro,relatime - xfs /dev/vda1 rw',
    '614 590 253:1 /opt/actiwave/backups/blobs /drill-pool rw,relatime - xfs /dev/vda1 rw',
  ].join('\n');
  expect(await mountIsReadOnly('/drill-prod-storage', info)).toBe(true);
  expect(await mountIsReadOnly('/drill-pool', info)).toBe(false);
  expect(await mountIsReadOnly('/repo/var/storage', info)).toBe(false);
  expect(await mountIsReadOnly('/drill-manifest.json', info)).toBe(false);
});
