/** Node协调器:导出一致快照、保留GC租约、内容寻址增量文件和受控配置。只输出摘要。 */
import postgres from 'postgres';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile, rename, readdir, stat, unlink, copyFile, chmod } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { createGzip, createGunzip } from 'node:zlib';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const coreTables = ['users', 'c_projects', 'c_codex_entities', 'c_shots', 'c_storyboard_maps', 'c_project_versions', 'c_assets', 'c_blobs', 'c_asset_files', 'c_version_files', 'c_export_jobs', 'c_generation_executions', 'c_budget_windows', 'c_budget_reservations', 'c_budget_adjustments'];
const delay = ms => new Promise(done => setTimeout(done, ms));
const safeKey = key => { if (!key || key.startsWith('/') || key.includes('..') || key.includes('\\') || key.includes('\0')) throw new Error('备份存在非法文件key'); return key; };
const exists = async path => { try { await stat(path); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } };
async function atomicJson(path, value) { await mkdir(dirname(path), { recursive: true, mode: 0o700 }); const temp = `${path}.${randomUUID()}.partial`; await writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600 }); await rename(temp, path); }
export async function digest(path) { const hash = createHash('sha256'); let size = 0; for await (const chunk of createReadStream(path)) { hash.update(chunk); size += chunk.length; } return { sha256: hash.digest('hex'), size }; }
async function databaseFacts(sql) {
  const counts = {};
  for (const table of coreTables) if ((await sql`select to_regclass(${table}) as name`)[0].name) counts[table] = Number((await sql.unsafe(`select count(*) as n from "${table}"`))[0].n);
  const migrations = (await sql`select to_regclass('drizzle.__drizzle_migrations') as name`)[0].name
    ? await sql`select hash, created_at::text as created_at from drizzle.__drizzle_migrations order by id` : [];
  return { counts, migrations };
}
async function keysAtSnapshot(sql, storageRoot, hasBlobs) {
  const keys = new Map();
  if (hasBlobs) {
    const invalid = await sql`select b.id from c_blobs b where (b.backend<>'local' or b.state<>'ready' or b.sha256 is null or b.size is null)
      and (exists(select 1 from c_asset_files a where a.blob_id=b.id) or exists(select 1 from c_version_files v where v.blob_id=b.id) or exists(select 1 from c_export_jobs e where e.blob_id=b.id and e.status='done')) limit 1`;
    if (invalid.length) throw new Error('被引用文件未就绪,备份拒绝报告成功');
    for (const row of await sql`select storage_key,sha256,size::text as size from c_blobs b where backend='local' and state='ready' and (exists(select 1 from c_asset_files a where a.blob_id=b.id) or exists(select 1 from c_version_files v where v.blob_id=b.id) or exists(select 1 from c_export_jobs e where e.blob_id=b.id and e.status='done') or exists(select 1 from c_generation_executions g where g.asset_id is not null and g.result->>'storageKey'=b.storage_key))`) keys.set(safeKey(row.storage_key), { sha256: row.sha256, size: Number(row.size) });
  }
  // 尚未完成回填的旧库:保留全部物理文件,同时检查数据库中可定位的历史引用。
  const backfilled = hasBlobs && (await sql`select backfill_completed_at from c_file_control where id='global'`)[0]?.backfill_completed_at;
  if (!backfilled) {
    const walk = async (dir, prefix = '') => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) throw new Error('存储目录存在软链,请先处理再备份');
        const key = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await walk(join(dir, entry.name), key);
        else if (entry.isFile() && !key.endsWith('.partial') && !keys.has(key)) keys.set(safeKey(key), null);
      }
    };
    await walk(storageRoot);
    const add = key => { if (key && !keys.has(key)) keys.set(safeKey(key), null); };
    for (const row of await sql`select id,project_id,storage_key,provenance from c_assets`) {
      const items = row.provenance?.items;
      if (Array.isArray(items) && items.length) {
        const prefix = row.storage_key ?? `${row.project_id}/tmp/${row.id}`;
        items.filter(item => item.ext).forEach(item => add(item.storageKey ?? `${prefix}/${item.slot}.${item.ext}`));
      } else add(row.storage_key);
    }
    const scan = value => {
      if (typeof value === 'string' && (value.startsWith('/api/files/') || /^https?:\/\//.test(value)) && value.includes('/api/files/')) add(decodeURIComponent(value.split('/api/files/')[1].split(/[?#]/)[0]));
      else if (Array.isArray(value)) value.forEach(scan);
      else if (value && typeof value === 'object') Object.values(value).forEach(scan);
    };
    for (const row of await sql`select bundle from c_project_versions`) scan(row.bundle);
    for (const row of await sql`select storage_key from c_export_jobs where status='done'`) add(row.storage_key);
  }
  return keys;
}
async function storeObject(root, source, expected) {
  const actual = expected ?? await digest(source);
  if (!/^[a-f0-9]{64}$/.test(actual.sha256) || !Number.isSafeInteger(actual.size) || actual.size < 0) throw new Error('无效文件摘要');
  const object = join(root, 'blobs', actual.sha256.slice(0, 2), actual.sha256);
  if (await exists(object)) {
    const stored = await digest(object);
    if (stored.size !== actual.size || stored.sha256 !== actual.sha256) throw new Error('备份池已有对象损坏');
    return actual;
  }
  await mkdir(dirname(object), { recursive: true, mode: 0o700 });
  const partial = `${object}.${randomUUID()}.partial`, hash = createHash('sha256'); let size = 0;
  try {
    await pipeline(createReadStream(source), new Transform({ transform(chunk, _enc, done) { hash.update(chunk); size += chunk.length; done(null, chunk); } }), createWriteStream(partial, { flags: 'wx', mode: 0o600 }));
    if (size !== actual.size || hash.digest('hex') !== actual.sha256) throw new Error('文件与数据库SHA-256不匹配');
    await rename(partial, object); return actual;
  } finally { await unlink(partial).catch(() => {}); }
}
async function runDump(command, snapshot, destination) {
  if (!Array.isArray(command) || !command.length || command.some(arg => typeof arg !== 'string')) throw new Error('无效dump命令配置');
  const child = spawn(command[0], [...command.slice(1), `--snapshot=${snapshot}`], { stdio: ['ignore', 'pipe', 'ignore'] });
  const exited = new Promise((done, fail) => { child.once('error', fail); child.once('close', code => code === 0 ? done() : fail(new Error('pg_dump失败'))); });
  try { await Promise.all([pipeline(child.stdout, createGzip(), createWriteStream(destination, { flags: 'wx', mode: 0o600 })), exited]); }
  catch (error) { child.kill('SIGTERM'); throw error; }
}
export async function updateStatus(root, patch) {
  let prior = {}; try { prior = JSON.parse(await readFile(join(root, 'status.json'), 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await atomicJson(join(root, 'status.json'), { ...prior, ...patch, updatedAt: new Date().toISOString() });
}
export async function createBackup(options = {}) {
  const root = resolve(options.root ?? process.env.BACKUP_DIR ?? ''), storage = resolve(options.storage ?? process.env.STORAGE_DIR ?? '');
  if (!(options.root ?? process.env.BACKUP_DIR) || !(options.storage ?? process.env.STORAGE_DIR)) throw new Error('必须显式提供BACKUP_DIR和STORAGE_DIR');
  if (root === storage || root.startsWith(`${storage}/`)) throw new Error('备份目录不能位于业务文件目录内');
  const kind = options.kind ?? 'daily'; if (!['daily', 'weekly', 'predeploy', 'launch'].includes(kind)) throw new Error('非法备份类型');
  const id = options.id ?? `${new Date().toISOString().replace(/[:.]/g, '-')}-${kind}-${randomUUID()}`;
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('非法备份ID');
  const retention = options.retention ?? retentionFromEnv();
  const stage = join(root, '.partial', id), token = randomUUID();
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('必须显式提供DATABASE_URL');
  const sql = postgres(databaseUrl, { max: 3, onnotice: () => {} });
  let lease = false, timer, leaseError, heartbeat = Promise.resolve(), lockConnection;
  await mkdir(stage, { recursive: true, mode: 0o700 }); await chmod(root, 0o700);
  try {
    // 会话锁覆盖整个复制/滚动保留阶段,包括尚无文件控制表的旧库;end()释放锁。
    lockConnection = await sql.reserve();
    if (!(await lockConnection`select pg_try_advisory_lock(hashtext('actiwave.backup')) as acquired`)[0].acquired) throw new Error('另一备份正在运行');
    const hasBlobs = !!(await sql`select to_regclass('c_file_control') as name`)[0].name;
    if (hasBlobs) {
      await sql`insert into c_file_control(id) values('global') on conflict do nothing`;
      const acquired = await sql`update c_file_control set backup_token=${token},backup_lease_until=now()+interval '2 minutes' where id='global' and (backup_lease_until is null or backup_lease_until<now()) returning id`;
      if (!acquired.length) throw new Error('另一备份仍持有GC保护租约');
      lease = true;
      timer = setInterval(() => {
        heartbeat = heartbeat.then(async () => { const rows = await sql`update c_file_control set backup_lease_until=now()+interval '2 minutes' where id='global' and backup_token=${token} returning id`; if (!rows.length) throw new Error('备份GC租约丢失'); }).catch(error => { leaseError = error; });
      }, 15_000);
    }
    const manifest = await sql.begin('isolation level repeatable read read only', async tx => {
      const [{ snapshot, at }] = await tx`select pg_export_snapshot() as snapshot,clock_timestamp()::text as at`;
      const facts = await databaseFacts(tx), keys = await keysAtSnapshot(tx, storage, hasBlobs);
      const databasePath = join(stage, 'database.sql.gz');
      const dumpCommand = options.dumpCommand ?? (process.env.BACKUP_DUMP_COMMAND_JSON ? JSON.parse(process.env.BACKUP_DUMP_COMMAND_JSON) : null);
      if (dumpCommand) await runDump(dumpCommand, snapshot, databasePath);
      else {
        await writeFile(join(stage, 'dump.snapshot'), snapshot, { flag: 'wx', mode: 0o600 });
        const deadline = Date.now() + 60 * 60_000;
        while (!await exists(join(stage, 'dump.complete'))) {
          if (leaseError) throw leaseError;
          if (await exists(join(stage, 'dump.failed')) || Date.now() > deadline) throw new Error('外部pg_dump失败或超时');
          await delay(200);
        }
      }
      const files = [];
      for (const [key, expected] of keys) { if (leaseError) throw leaseError; files.push({ key, ...await storeObject(root, join(storage, safeKey(key)), expected) }); }
      let config = null;
      const configFile = options.configFile ?? process.env.BACKUP_CONFIG_FILE;
      if (configFile) { await copyFile(configFile, join(stage, 'environment.secret')); await chmod(join(stage, 'environment.secret'), 0o600); config = await digest(join(stage, 'environment.secret')); }
      if (leaseError) throw leaseError;
      return { formatVersion: 1, id, kind, snapshotAt: new Date(at).toISOString(), completedAt: new Date().toISOString(), ...facts, database: await digest(databasePath), config, files };
    });
    await atomicJson(join(stage, 'manifest.json'), manifest);
    await mkdir(join(root, 'snapshots'), { recursive: true, mode: 0o700 });
    await rename(stage, join(root, 'snapshots', id));
    await updateStatus(root, { local: 'ok', lastSnapshotId: id, snapshotAt: manifest.snapshotAt, completedAt: manifest.completedAt, fileCount: manifest.files.length, configIncluded: !!manifest.config, error: null });
    await retainBackups(root, retention);
    return manifest;
  } catch (error) { await updateStatus(root, { local: 'failed', error: '最近备份失败,请检查受控运维日志' }).catch(() => {}); throw error; }
  finally {
    clearInterval(timer); await heartbeat;
    if (lease) await sql`update c_file_control set backup_lease_until=null,backup_token=null where id='global' and backup_token=${token}`.catch(() => {});
    lockConnection?.release();
    await sql.end();
  }
}
function weekOf(date) { const d = new Date(date); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }
function keepCount(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > 100) throw new Error('非法备份保留份数');
  return n;
}
export function retentionFromEnv(env = process.env) {
  // 每日/每周/部署前三类各自保留的份数;默认7/4/2。内测期可设2/0/1以压低异地容量。
  const policy = { daily: keepCount(env.BACKUP_KEEP_DAILY, 7), weekly: keepCount(env.BACKUP_KEEP_WEEKLY, 4), predeploy: keepCount(env.BACKUP_KEEP_PREDEPLOY, 2) };
  if (policy.daily + policy.weekly + policy.predeploy < 1) throw new Error('至少保留一份备份');
  return policy;
}
export async function retainBackups(root, policy = { daily: 7, weekly: 4, predeploy: 2 }) {
  const { rm } = await import('node:fs/promises');
  const snapshots = [];
  for (const dir of await readdir(join(root, 'snapshots'))) snapshots.push(JSON.parse(await readFile(join(root, 'snapshots', dir, 'manifest.json'), 'utf8')));
  snapshots.sort((a, b) => b.snapshotAt.localeCompare(a.snapshotAt));
  const keep = new Set(snapshots.filter(s => s.kind === 'daily').slice(0, policy.daily).map(s => s.id));
  snapshots.filter(s => s.kind === 'predeploy').slice(0, policy.predeploy).forEach(s => keep.add(s.id));
  // 内容迁移上线那次 Deploy 的部署前备份(ADR-079)不参加轮换,确认新版本稳定后由人删
  snapshots.filter(s => s.kind === 'launch').forEach(s => keep.add(s.id));
  const weeks = new Set();
  for (const s of snapshots.filter(s => s.kind !== 'predeploy' && s.kind !== 'launch')) { const week = weekOf(s.snapshotAt); if (!weeks.has(week) && weeks.size < policy.weekly) { keep.add(s.id); weeks.add(week); } }
  // 只清理本工具生成的快照;文件池在独立维护窗口回收,不与备份并发删除共享对象。
  for (const s of snapshots) if (!keep.has(s.id) && /^[A-Za-z0-9_-]+$/.test(s.id)) await rm(join(root, 'snapshots', s.id), { recursive: true });
  const referenced = new Set(snapshots.filter(s => keep.has(s.id)).flatMap(s => (s.files ?? []).map(file => file.sha256)));
  // 对象池只回收超过7天、且没有保留快照引用的内容;恢复时应暂停备份维护。
  if (await exists(join(root, 'blobs'))) for (const folder of await readdir(join(root, 'blobs'))) {
    if (!/^[a-f0-9]{2}$/.test(folder)) continue;
    for (const name of await readdir(join(root, 'blobs', folder))) {
      if (!/^[a-f0-9]{64}$/.test(name) || referenced.has(name)) continue;
      const path = join(root, 'blobs', folder, name);
      if (Date.now() - (await stat(path)).mtimeMs > 7 * 86400_000) await unlink(path);
    }
  }
  if (await exists(join(root, '.partial'))) for (const entry of await readdir(join(root, '.partial'), { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[A-Za-z0-9_-]+$/.test(entry.name)) continue;
    const path = join(root, '.partial', entry.name);
    if (Date.now() - (await stat(path)).mtimeMs > 7 * 86400_000) await rm(path, { recursive: true });
  }
}
export async function verifyBackup(root, id) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('非法备份ID');
  const snapshot = join(root, 'snapshots', id), manifest = JSON.parse(await readFile(join(snapshot, 'manifest.json'), 'utf8'));
  if (manifest.formatVersion !== 1 || manifest.id !== id) throw new Error('不支持的备份格式');
  const check = async (path, expected) => { if (!expected || !/^[a-f0-9]{64}$/.test(expected.sha256)) throw new Error('非法摘要'); const actual = await digest(path); if (actual.sha256 !== expected.sha256 || actual.size !== expected.size) throw new Error('备份checksum校验失败'); };
  await check(join(snapshot, 'database.sql.gz'), manifest.database);
  if (manifest.config) await check(join(snapshot, 'environment.secret'), manifest.config);
  for (const file of manifest.files) { safeKey(file.key); await check(join(root, 'blobs', file.sha256.slice(0, 2), file.sha256), file); }
  return manifest;
}
export async function restoreBackup(options) {
  const started = Date.now(), { root, id, databaseUrl, storage, psqlCommand } = options;
  if (!root || !databaseUrl || !storage) throw new Error('必须显式提供备份目录、隔离数据库和空存储目录');
  const target = new URL(databaseUrl).pathname.slice(1);
  if (!/^actiwave_(?:test_)?restore_[a-z0-9_]+$/.test(target)) throw new Error('恢复只允许显式隔离的actiwave_restore_*数据库');
  if (!Array.isArray(psqlCommand) || !psqlCommand.length) throw new Error('必须显式提供psql恢复命令');
  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  try {
    const manifest = await verifyBackup(root, id);
    if (Number((await sql`select count(*) as n from information_schema.tables where table_schema not in ('pg_catalog','information_schema')`)[0].n) !== 0) throw new Error('恢复目标库必须为空');
    await mkdir(storage, { recursive: true, mode: 0o700 });
    if ((await readdir(storage)).length) throw new Error('恢复目标存储目录必须为空');
    for (const file of manifest.files) { const destination = join(storage, safeKey(file.key)); await mkdir(dirname(destination), { recursive: true }); await copyFile(join(root, 'blobs', file.sha256.slice(0, 2), file.sha256), destination, 1); }
    const child = spawn(psqlCommand[0], psqlCommand.slice(1), { stdio: ['pipe', 'ignore', 'ignore'] });
    const exited = new Promise((done, fail) => { child.once('error', fail); child.once('close', code => code === 0 ? done() : fail(new Error('psql恢复失败'))); });
    try { await Promise.all([pipeline(createReadStream(join(root, 'snapshots', id, 'database.sql.gz')), createGunzip(), child.stdin), exited]); } catch (error) { child.kill('SIGTERM'); throw error; }
    const facts = await databaseFacts(sql);
    if (JSON.stringify(facts) !== JSON.stringify({ counts: manifest.counts, migrations: manifest.migrations })) throw new Error('恢复后行数或迁移记录不一致');
    if (facts.counts.c_blobs !== undefined) await sql`update c_file_control set gc_enabled=false,backup_token=null,backup_lease_until=null,restore_verified_at=now() where id='global'`;
    const report = { status: 'ok', scope: 'isolated', snapshotId: id, snapshotAt: manifest.snapshotAt, restoredAt: new Date().toISOString(), durationMs: Date.now() - started, fileCount: manifest.files.length, counts: facts.counts, migrationsVerified: true };
    await atomicJson(join(root, 'restore-status.json'), report); return report;
  } catch (error) { await atomicJson(join(root, 'restore-status.json'), { status: 'failed', scope: 'isolated', attemptedAt: new Date().toISOString(), error: '隔离恢复未通过校验' }); throw error; }
  finally { await sql.end(); }
}
async function main() {
  const [command, argument] = process.argv.slice(2), root = process.env.BACKUP_DIR;
  if (command === 'create') { const m = await createBackup({ kind: argument, id: process.env.BACKUP_RUN_ID }); console.log(JSON.stringify({ id: m.id, snapshotAt: m.snapshotAt, files: m.files.length })); }
  else if (command === 'offsite') { if (!['ok','failed','unconfigured'].includes(argument)) throw new Error('非法异机状态'); await updateStatus(root, { offsite: argument, offsiteCheckedAt: new Date().toISOString(), ...(argument === 'ok' ? { offsiteSnapshotId: process.env.BACKUP_RUN_ID } : {}) }); }
  else if (command === 'verify') { const m = await verifyBackup(root, argument); console.log(JSON.stringify({ verified: true, id: m.id, files: m.files.length })); }
  else if (command === 'restore') console.log(JSON.stringify(await restoreBackup({ root, id: argument, databaseUrl: process.env.RESTORE_DATABASE_URL, storage: process.env.RESTORE_STORAGE_DIR, psqlCommand: JSON.parse(process.env.RESTORE_PSQL_COMMAND_JSON ?? 'null') })));
  else throw new Error('用法: backup-runner.mjs create [daily|weekly|predeploy|launch] | verify ID | restore ID | offsite [ok|failed|unconfigured]');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(() => { console.error('备份/恢复失败;请在受控终端检查数据库、磁盘、引用与命令配置,密钥不会写入日志。'); process.exitCode = 1; });
