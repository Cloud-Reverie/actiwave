/**
 * AI 小秘书第零期(ADR-086)的 0054:只新建七张 c_assistant_* 表(第四期加了事件表)、给创作者加 /api/creator/assistant/* 的授权规则,不动已有的表。
 * 回退 SQL(packages/db/rollback/0054_assistant_tables.down.sql)要让库回到 0053 的结构,再跑 migrate 能重新建出来。
 */
import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { structureOf, withDatabase } from './migration-db';
import { JOURNAL, MIGRATIONS } from './pre-launch-db';

const TABLES = ['c_assistant_changesets', 'c_assistant_control', 'c_assistant_events', 'c_assistant_messages', 'c_assistant_prefs', 'c_assistant_runs', 'c_assistant_threads'];
const ROLLBACK = join(MIGRATIONS, '../rollback/0054_assistant_tables.down.sql');
const BEFORE_IDX = 53;

describe('0054 AI 小秘书七张表', () => {
  it('只新增七张表;回退 SQL 回到 0053 的结构,再迁移能重建', async () => {
    const journal = JSON.parse(await readFile(JOURNAL, 'utf8')) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const entry = journal.entries.find((e) => e.tag === '0054_assistant_tables');
    expect(entry).toBeDefined();
    const before = journal.entries.find((e) => e.idx === BEFORE_IDX)!;
    expect(entry!.when).toBeGreaterThan(before.when);
    const rollback = await readFile(ROLLBACK, 'utf8');
    // 回退 SQL 删的迁移记录必须是 journal 里的这一条
    expect(rollback).toContain(`WHERE created_at = ${entry!.when};`);

    let base: Awaited<ReturnType<typeof structureOf>> | undefined;
    await withDatabase(BEFORE_IDX, async (pg) => {
      base = await structureOf(pg);
    });

    await withDatabase(undefined, async (pg) => {
      await migrate(drizzle(pg), { migrationsFolder: MIGRATIONS });
      const full = await structureOf(pg);
      const tables = (rows: typeof full.columns) => new Set(rows.map((r) => r.table_name as string));
      const added = [...tables(full.columns)].filter((t) => !tables(base!.columns).has(t)).sort();
      expect(added).toEqual(TABLES);
      // 已有的表一列不变
      const old = (rows: typeof full.columns) => rows.filter((r) => !TABLES.includes(r.table_name as string));
      expect(old(full.columns)).toEqual(base!.columns);
      const rules = async () => (await pg<{ v2: string }[]>`select v2 from casbin_rule where ptype = 'p' and v0 = 'creator' and v1 = '/api/creator/assistant/*' order by v2`).map((r) => r.v2);
      expect(await rules()).toEqual(['DELETE', 'GET', 'PATCH', 'POST']);

      // 一行设置、一行偏好,外键和检查约束能用
      const [user] = await pg<{ id: string }[]>`insert into users (id, username, password_hash, nickname) values (gen_random_uuid(), 'asst', 'x', 'asst') returning id`;
      await pg`insert into c_assistant_control (settings) values ('{"enabled":true}'::jsonb)`;
      await pg`insert into c_assistant_prefs (user_id) values (${user!.id})`;
      await expect(pg`insert into c_assistant_control (id) values ('other')`).rejects.toThrow();
      await expect(pg`update c_assistant_prefs set mode = 'auto'`).rejects.toThrow();

      await pg.unsafe(rollback);
      expect(await structureOf(pg)).toEqual(base);
      expect(await rules()).toEqual([]);
      const [{ n }] = await pg<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`;
      expect(n).toBe(BEFORE_IDX + 1);

      await migrate(drizzle(pg), { migrationsFolder: MIGRATIONS });
      expect(await structureOf(pg)).toEqual(full);
      expect(await rules()).toEqual(['DELETE', 'GET', 'PATCH', 'POST']);
    });
  });
});
