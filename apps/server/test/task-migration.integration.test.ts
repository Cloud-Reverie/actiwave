import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, copyFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { testAdminUrl } from './database-safety';
import { contentGate, runContentMigrations } from '../src/content-migration';

it('存量库升级:重复导出阻断并整体回滚,核对后升级不丢在途任务,迁移可重跑', async () => {
  const url = testAdminUrl(process.env.TEST_DATABASE_ADMIN_URL);
  const admin = postgres(url.toString(), { max: 1 });
  const name = `actiwave_test_${randomUUID().replaceAll('-', '')}`;
  const folder = await mkdtemp(join(tmpdir(), 'aw-migration-baseline-'));
  let pg: postgres.Sql | undefined;
  let created = false;
  try {
    await admin`CREATE DATABASE ${admin(name)}`; created = true;
    const target = new URL(url); target.pathname = `/${name}`;
    pg = postgres(target.toString(), { max: 1, onnotice: () => {} });
    const migrations = join(import.meta.dirname, '../../../packages/db/drizzle');
    const journal = JSON.parse(await readFile(join(migrations, 'meta/_journal.json'), 'utf8'));
    journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= 20);
    await mkdir(join(folder, 'meta'));
    await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify(journal));
    for (const entry of journal.entries) await copyFile(join(migrations, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
    const db = drizzle(pg);
    await migrate(db, { migrationsFolder: folder });
    const user = randomUUID(), project = randomUUID(), first = randomUUID(), extra = randomUUID();
    await pg`insert into users (id, username, password_hash, nickname) values (${user}, ${user}, 'not-for-login', 'upgrade')`;
    await pg`insert into c_projects (id, owner_id, title) values (${project}, ${user}, 'upgrade')`;
    await pg`insert into c_project_versions (id,project_id,version,bundle) values (${randomUUID()},${project},3,'{"meta":{"title":"legacy"}}'::jsonb)`;
    for (const id of [first, extra]) await pg`insert into c_export_jobs (id, project_id, version, target, status) values (${id}, ${project}, 1, 'macos-app', 'running')`;
    const legacyAssets = [randomUUID(),randomUUID(),randomUUID()];
    for (const [i,asset] of legacyAssets.entries()) await pg`insert into c_assets(id,project_id,kind,status,source,storage_key) values (${asset},${project},'image','ready',${i===2?'upload':'ai'},${i===0?`${project}/tmp/old.png`:`${project}/assets/${i}.png`})`;
    let message = '';
    try { await migrate(db, { migrationsFolder: migrations }); }
    catch (error) { message = (error as { cause?: Error }).cause?.message ?? String(error); }
    expect(message).toContain('同项目多条进行中任务');
    expect((await pg`select to_regclass('public.c_generation_executions') as name`)[0]!.name).toBeNull();
    expect(await pg`select id from c_export_jobs`).toHaveLength(2);
    // 仅处置本测试显式创建的重复夹具;迁移本身禁止擅自丢任务。
    await pg`delete from c_export_jobs where id = ${extra}`;
    await migrate(db, { migrationsFolder: migrations });
    expect((await pg`select published_version from c_projects where id=${project}`)[0]!.published_version).toBe(3);
    expect((await pg`select source_snapshot,file_manifest from c_project_versions where project_id=${project}`)[0]).toMatchObject({source_snapshot:null,file_manifest:null});
    expect((await pg`select adopted from c_assets order by storage_key`).map(r=>r.adopted).sort()).toEqual([false,true,true]);
    const rows = await pg`select id, status, lease_expires_at from c_export_jobs`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: first, status: 'running' });
    expect(rows[0]!.lease_expires_at).toBeTruthy();
    await migrate(db, { migrationsFolder: migrations });
    expect(await pg`select id from c_export_jobs`).toHaveLength(1);
    // 存量库升级到当前版本:SQL 迁移之后接着跑内容迁移并开放(ADR-079),可重跑
    for (let i = 0; i < 2; i++) await runContentMigrations(pg, { open: true });
    expect(await contentGate(pg)).toEqual({ state: 'open' });
  } finally {
    await pg?.end();
    if (created) await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`;
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}, 30_000);
