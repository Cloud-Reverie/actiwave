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
import { createDb } from '@actiwave/db/node';
import { fuseSnapshot } from '@actiwave/db/budget';
it('W2 升级账本:已知费用只计一次,旧默认0保持未知,显式0价可核对;迁移可重跑', async () => {
  const url = testAdminUrl(process.env.TEST_DATABASE_ADMIN_URL), admin = postgres(url.toString(), { max: 1 });
  const name = `actiwave_test_${randomUUID().replaceAll('-', '')}`, folder = await mkdtemp(join(tmpdir(), 'aw-budget-upgrade-'));
  let pg: postgres.Sql | undefined, created = false;
  try {
    await admin`CREATE DATABASE ${admin(name)}`; created = true;
    const target = new URL(url); target.pathname = `/${name}`; pg = postgres(target.toString(), { max: 1, onnotice: () => {} });
    const migrations = join(import.meta.dirname, '../../../packages/db/drizzle');
    const journal = JSON.parse(await readFile(join(migrations, 'meta/_journal.json'), 'utf8')); journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= 22);
    await mkdir(join(folder, 'meta')); await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify(journal));
    for (const entry of journal.entries) await copyFile(join(migrations, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
    const migrationDb = drizzle(pg); await migrate(migrationDb, { migrationsFolder: folder });
    const user = randomUUID(), project = randomUUID();
    await pg`insert into users(id,username,password_hash,nickname) values (${user},${user},'fixture','fixture')`;
    await pg`insert into c_projects(id,owner_id,title) values (${project},${user},'budget upgrade')`;
    for (const price of [100, null, 0]) {
      const asset = randomUUID(), op = randomUUID();
      const context = { providerType: 'mock', baseUrl: '', model: 'old', priceVersion: 'old', pricePerImageMilli: price, pricePerCallMilli: null };
      await pg`insert into c_assets(id,project_id,kind,status) values (${asset},${project},'image','ready')`;
      await pg`insert into c_generation_executions(id,asset_id,project_id,status,input,context,result) values (${op},${asset},${project},'succeeded','{}',${JSON.stringify(context)}::jsonb,${JSON.stringify({ url: 'https://old.local/proof' })}::jsonb)`;
      await pg`insert into c_llm_usage(id,operation_id,user_id,project_id,skill,model,cost_milli) values (${randomUUID()},${op},${user},${project},'old','old',${price ?? 0})`;
    }
    await migrate(migrationDb, { migrationsFolder: migrations }); await migrate(migrationDb, { migrationsFolder: migrations });
    // 存量库升级到当前版本:SQL 迁移之后接着跑内容迁移并开放(ADR-079),可重跑
    for (let i = 0; i < 2; i++) await runContentMigrations(pg, { open: true });
    expect(await contentGate(pg)).toEqual({ state: 'open' });
    // 第三期(ADR-084)把预占和流水合成账本:每次调用一行,旧表删掉
    const rows = await pg`select status, cost_milli, estimated_milli, call_id from c_ai_ledger`;
    expect(rows).toHaveLength(3); expect(rows.filter(r => r.status === 'settled')).toHaveLength(2);
    expect(rows.every(r => r.call_id !== null)).toBe(true);
    expect(rows.find(r => r.status === 'needs_reconciliation')).toMatchObject({ cost_milli: null, estimated_milli: null });
    // 第四期(ADR-085):旧限额换成按发起方的平台保险丝;旧账补上只供显示的点数(不挂额度池)
    expect(rows.every(r => r.call_id !== null)).toBe(true);
    const points = await pg`select status, pool_id, list_mpt::text as list from c_ai_ledger order by list_mpt nulls first`;
    expect(points.map(r => [r.status, r.pool_id, r.list])).toEqual([['needs_reconciliation', null, null], ['settled', null, '0'], ['settled', null, '1429']]);
    const appDb = createDb(target.toString(), 1);
    try {
      const snapshot = await appDb.transaction(tx => fuseSnapshot(tx)); expect(snapshot.inflightUnknownCount).toBe(1);
      expect(snapshot.items.find(i => i.initiator === 'manual')?.spentMilli).toBe(100);
    } finally { await appDb.$client.end(); }
    for (const table of ['c_llm_usage', 'c_budget_reservations', 'c_budget_windows', 'c_budget_adjustments', 'c_llm_budgets', 'c_budget_control']) {
      expect((await pg`select to_regclass(${`public.${table}`}) is null as gone`)[0]!.gone).toBe(true);
    }
  } finally {
    await pg?.end(); if (created) await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`; await admin.end(); await rm(folder, { recursive: true, force: true });
  }
});
