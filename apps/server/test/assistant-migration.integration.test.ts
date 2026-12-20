/**
 * AI 小秘书第零期(ADR-086)的 0054:只新建七张 c_assistant_* 表(第四期加了事件表)、给创作者加 /api/creator/assistant/* 的授权规则,不动已有的表。
 * 回退 SQL(packages/db/rollback/0054_assistant_tables.down.sql)要让库回到 0053 的结构,再跑 migrate 能重新建出来。
 * 小秘书区的 0055:创作备忘从对话搬到按作品一份、自定义人设、做事侧重、PUT 授权;回退 SQL 把备忘搬回对话、回到 0054 的结构。
 */
import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { structureOf, withDatabase } from './migration-db';
import { JOURNAL, MIGRATIONS, migrateUpTo } from './pre-launch-db';

const TABLES = ['c_assistant_changesets', 'c_assistant_control', 'c_assistant_events', 'c_assistant_messages', 'c_assistant_prefs', 'c_assistant_runs', 'c_assistant_threads'];
const ROLLBACK = join(MIGRATIONS, '../rollback/0054_assistant_tables.down.sql');
const BEFORE_IDX = 53;
const IDX = 54;
type Journal = { entries: Array<{ idx: number; tag: string; when: number }> };

describe('0054 AI 小秘书七张表', () => {
  it('只新增七张表;回退 SQL 回到 0053 的结构,再迁移能重建', async () => {
    const journal = JSON.parse(await readFile(JOURNAL, 'utf8')) as Journal;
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

    // 只迁到 0054:之后的迁移(0055 起)另有测试
    await withDatabase(IDX, async (pg) => {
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

      await migrateUpTo(pg, IDX);
      expect(await structureOf(pg)).toEqual(full);
      expect(await rules()).toEqual(['DELETE', 'GET', 'PATCH', 'POST']);
    });
  });
});

describe('0055 小秘书区:作品备忘、自定义人设、做事侧重', () => {
  it('备忘按用户和作品搬成一份(取最近的对话);回退把备忘搬回对话、回到 0054 的结构,再迁移能重建', async () => {
    const journal = JSON.parse(await readFile(JOURNAL, 'utf8')) as Journal;
    const entry = journal.entries.find((e) => e.tag === '0055_assistant_home');
    expect(entry?.idx).toBe(55);
    expect(entry!.when).toBeGreaterThan(journal.entries.find((e) => e.idx === IDX)!.when);
    const rollback = await readFile(join(MIGRATIONS, '../rollback/0055_assistant_home.down.sql'), 'utf8');
    expect(rollback).toContain(`WHERE created_at = ${entry!.when};`);

    await withDatabase(IDX, async (pg) => {
      const base = await structureOf(pg);
      const rules = async () => (await pg<{ v2: string }[]>`select v2 from casbin_rule where ptype = 'p' and v0 = 'creator' and v1 = '/api/creator/assistant/*' order by v2`).map((r) => r.v2);
      const user = async (name: string) => (await pg<{ id: string }[]>`insert into users (id, username, password_hash, nickname) values (gen_random_uuid(), ${name}, 'x', ${name}) returning id`)[0]!.id;
      const a = await user('asst-a'), b = await user('asst-b');
      const project = async (owner: string) => (await pg<{ id: string }[]>`insert into c_projects (id, owner_id, title) values (gen_random_uuid(), ${owner}, 'p') returning id`)[0]!.id;
      const p1 = await project(a), p2 = await project(a);
      const thread = async (owner: string, projectId: string, memo: string, hoursAgo: number) =>
        (await pg<{ id: string }[]>`insert into c_assistant_threads (id, user_id, project_id, memo, updated_at) values (gen_random_uuid(), ${owner}, ${projectId}, ${memo}, now() - make_interval(hours => ${hoursAgo})) returning id`)[0]!.id;
      const old = await thread(a, p1, '旧备忘', 3);
      const latest = await thread(a, p1, '新备忘', 1);
      await thread(a, p2, '', 2);
      await thread(b, p1, 'B 的备忘', 5);
      await pg`insert into c_assistant_prefs (user_id, persona) values (${a}, 'pai')`;

      await migrateUpTo(pg, 55);
      const full = await structureOf(pg);
      const memos = await pg<{ user_id: string; project_id: string; memo: string }[]>`select user_id, project_id, memo from c_assistant_memos order by memo`;
      expect(memos.map((m) => [m.user_id, m.project_id, m.memo])).toEqual([[b, p1, 'B 的备忘'], [a, p1, '新备忘']]);
      expect(await rules()).toEqual(['DELETE', 'GET', 'PATCH', 'POST', 'PUT']);
      const [prefs] = await pg<{ persona: string; traits: string[] }[]>`select persona, traits from c_assistant_prefs where user_id = ${a}`;
      expect(prefs).toEqual({ persona: 'pai', traits: [] });

      // 用上自定义人设和做事侧重,再改一次备忘
      const [persona] = await pg<{ id: string }[]>`insert into c_assistant_personas (id, user_id, name, glyph, color, tempers) values (gen_random_uuid(), ${a}, '小夏', '夏', 'wave', '{careful}') returning id`;
      await pg`update c_assistant_prefs set persona = ${persona!.id}, traits = '{cost,voice}' where user_id = ${a}`;
      await pg`update c_assistant_memos set memo = '改过的备忘' where user_id = ${a} and project_id = ${p1}`;

      await pg.unsafe(rollback);
      expect(await structureOf(pg)).toEqual(base);
      expect(await rules()).toEqual(['DELETE', 'GET', 'PATCH', 'POST']);
      const threads = await pg<{ id: string; memo: string }[]>`select id, memo from c_assistant_threads where user_id = ${a} and project_id = ${p1} order by updated_at`;
      expect(threads).toEqual([{ id: old, memo: '改过的备忘' }, { id: latest, memo: '改过的备忘' }]);
      expect((await pg<{ memo: string }[]>`select memo from c_assistant_threads where user_id = ${b}`).map((t) => t.memo)).toEqual(['B 的备忘']);
      expect((await pg<{ memo: string }[]>`select memo from c_assistant_threads where project_id = ${p2}`).map((t) => t.memo)).toEqual(['']);
      expect((await pg<{ persona: string }[]>`select persona from c_assistant_prefs where user_id = ${a}`)[0]!.persona).toBe('lan');
      const [{ n }] = await pg<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`;
      expect(n).toBe(IDX + 1);

      await migrateUpTo(pg, 55);
      expect(await structureOf(pg)).toEqual(full);
      expect(await rules()).toEqual(['DELETE', 'GET', 'PATCH', 'POST', 'PUT']);
    });
  });
});
