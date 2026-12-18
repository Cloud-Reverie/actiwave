/**
 * 上线演练专用(scripts/drill/drill.sh db-restore 调用,在演练栈的 server 容器里跑):
 * 把演练的存储卷换成和演练库出自同一份备份的文件。演练库只还原数据库时,部署前备份会因为找不到被引用的文件而失败,
 * 生产上这些文件都在。
 *   1. 清空演练存储卷;
 *   2. 快照 manifest 列的文件(部署前备份要找的那一套)从生产备份对象池复制,边复制边核 sha256 和大小;
 *   3. 演练库里其余 ready 的本地文件,从只读挂进来的生产存储补,同样核对,对不上的不补(备份之后才变的)。
 * 生产的备份对象池、存储卷和 manifest 都必须是只读挂载,否则一个文件都不动。只打印数目,不打印文件名。
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';

const safeKey = key => {
  if (typeof key !== 'string' || !key || key.startsWith('/') || key.includes('..') || key.includes('\\') || key.includes('\0')) throw new Error('文件 key 不合法');
  return key;
};
const exists = async path => { try { await stat(path); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } };

/** /proc/self/mountinfo 里这个目录是一个只读挂载点 */
export async function mountIsReadOnly(path, mountinfo) {
  const text = mountinfo ?? await readFile('/proc/self/mountinfo', 'utf8');
  const target = resolve(path);
  return text.split('\n').some(line => {
    const fields = line.split(' ');
    return fields[4]?.replace(/\\040/g, ' ') === target && fields[5]?.split(',').includes('ro');
  });
}

class Mismatch extends Error {}

async function copyVerified(source, destination, expected) {
  await mkdir(dirname(destination), { recursive: true });
  const partial = `${destination}.drill-partial`, hash = createHash('sha256');
  let size = 0;
  try {
    await pipeline(
      createReadStream(source),
      new Transform({ transform(chunk, _encoding, done) { hash.update(chunk); size += chunk.length; done(null, chunk); } }),
      createWriteStream(partial, { flags: 'w' }),
    );
    const sha256 = hash.digest('hex');
    if (expected.sha256 && (sha256 !== expected.sha256 || size !== expected.size)) throw new Mismatch('内容和记录的摘要对不上');
    await rename(partial, destination);
    return size;
  } finally {
    await unlink(partial).catch(() => {});
  }
}

/**
 * storage: 演练存储卷;manifest: 快照的 manifest.json(只挂这一个文件,快照目录里的其它东西不进容器);
 * pool: 生产备份对象池 blobs/;prodStorage: 生产存储卷;
 * readyBlobs: 演练库 c_blobs 里 backend=local、state=ready 的行 [{ storageKey, sha256, size }]。
 */
export async function restoreDrillStorage({ storage, manifest: manifestPath, pool, prodStorage, readyBlobs, requireReadOnly = true }) {
  if (requireReadOnly) {
    for (const [name, path] of [['生产备份对象池', pool], ['生产存储卷', prodStorage], ['快照 manifest', manifestPath]]) {
      if (!(await mountIsReadOnly(path))) throw new Error(`${name}不是只读挂载,什么都没动`);
    }
  }
  const [mine, theirs] = await Promise.all([stat(storage), stat(prodStorage)]);
  if (mine.dev === theirs.dev && mine.ino === theirs.ino) throw new Error('演练存储和生产存储是同一个目录,什么都没动');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.formatVersion !== 1 || !Array.isArray(manifest.files)) throw new Error('不认识的备份格式');
  for (const file of manifest.files) {
    safeKey(file.key);
    if (!/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.size)) throw new Error('快照里有不合法的文件摘要');
  }
  for (const blob of readyBlobs) safeKey(blob.storageKey);

  const result = { cleared: 0, snapshotFiles: 0, snapshotBytes: 0, otherReady: 0, fromProd: 0, fromProdBytes: 0, absentInProd: 0, changedInProd: 0, noDigest: 0 };
  for (const name of await readdir(storage)) { await rm(join(storage, name), { recursive: true, force: true }); result.cleared++; }

  const restored = new Set();
  for (const file of manifest.files) {
    if (restored.has(file.key)) continue;
    const object = join(pool, file.sha256.slice(0, 2), file.sha256);
    if (!(await exists(object))) throw new Error('备份对象池里缺快照列的文件');
    try { result.snapshotBytes += await copyVerified(object, join(storage, file.key), file); }
    catch (error) { if (error instanceof Mismatch) throw new Error('备份对象池里的文件和快照记录对不上'); throw error; }
    restored.add(file.key);
    result.snapshotFiles++;
  }

  for (const blob of readyBlobs) {
    const key = safeKey(blob.storageKey);
    if (restored.has(key)) continue;
    result.otherReady++;
    const source = join(prodStorage, key);
    if (!(await exists(source))) { result.absentInProd++; continue; }
    const digest = blob.sha256 && Number.isSafeInteger(blob.size) ? { sha256: blob.sha256, size: blob.size } : {};
    if (!digest.sha256) result.noDigest++;
    try { result.fromProdBytes += await copyVerified(source, join(storage, key), digest); }
    catch (error) { if (error instanceof Mismatch) { result.changedInProd++; continue; } throw error; }
    restored.add(key);
    result.fromProd++;
  }
  return result;
}

const mb = bytes => (bytes / 1024 / 1024).toFixed(1);
export function describe(r) {
  return [
    `   演练存储:清掉旧内容 ${r.cleared} 项;按快照从备份对象池放回 ${r.snapshotFiles} 个文件(${mb(r.snapshotBytes)} MB,都核过 sha256 和大小)`,
    `   库里其余 ready 文件 ${r.otherReady} 个:从生产存储补 ${r.fromProd} 个(${mb(r.fromProdBytes)} MB,其中没有摘要照原样补 ${r.noDigest} 个),生产存储里已经没有 ${r.absentInProd} 个,内容对不上没补 ${r.changedInProd} 个`,
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.env.DRILL_STORAGE_RESTORE !== 'actiwave-drill') { console.error('只在演练栈里用(drill.sh db-restore)'); process.exit(1); }
  const { default: postgres } = await import('postgres');
  const sql = postgres(process.env.DATABASE_URL ?? '', { max: 1, onnotice: () => {} });
  try {
    const rows = await sql`select storage_key, sha256, size::text as size from c_blobs where backend = 'local' and state = 'ready' order by storage_key`;
    const readyBlobs = rows.map(row => ({ storageKey: row.storage_key, sha256: row.sha256, size: row.size === null ? null : Number(row.size) }));
    const started = Date.now();
    const result = await restoreDrillStorage({ storage: '/repo/var/storage', manifest: '/drill-manifest.json', pool: '/drill-pool', prodStorage: '/drill-prod-storage', readyBlobs });
    console.log(`${describe(result)}\n   用时 ${((Date.now() - started) / 1000).toFixed(1)} 秒`);
  } catch (error) {
    console.error(`演练存储没换好:${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
