/**
 * 接入我的 Codex 第一期(ADR-092)的 0056:五张新表(套餐功能、连接口令、设备、偏好、任务)、渠道 options 列、
 * 技能 allow_creator_local 列、「创作者本机」渠道和两个 0 价模型、创作者的 /api/creator/codex-link/* 授权。
 * 回退 SQL(packages/db/rollback/0056_codex_link.down.sql)要在表里已有数据时也能让库回到 0055 的结构,再跑 migrate 能重建。
 */
import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { structureOf, withDatabase } from './migration-db';
import { JOURNAL, MIGRATIONS, migrateUpTo } from './pre-launch-db';

const TABLES = ['c_ai_plan_features', 'c_codex_link_devices', 'c_codex_link_jobs', 'c_codex_link_prefs', 'c_codex_link_tokens'];
const ROLLBACK = join(MIGRATIONS, '../rollback/0056_codex_link.down.sql');
const BEFORE_IDX = 55;
const IDX = 56;
type Journal = { entries: Array<{ idx: number; tag: string; when: number }> };

describe('0056 接入我的 Codex 地基', () => {
  it('新增五张表、三列和种子;有数据时回退也回到 0055 的结构,再迁移能重建', async () => {
    const journal = JSON.parse(await readFile(JOURNAL, 'utf8')) as Journal;
    const entry = journal.entries.find((e) => e.tag === '0056_codex_link');
    expect(entry?.idx).toBe(IDX);
    expect(entry!.when).toBeGreaterThan(journal.entries.find((e) => e.idx === BEFORE_IDX)!.when);
    const rollback = await readFile(ROLLBACK, 'utf8');
    expect(rollback).toContain(`WHERE created_at = ${entry!.when};`);

    await withDatabase(BEFORE_IDX, async (pg) => {
      const base = await structureOf(pg);
      const seeds = async () => ({
        channels: (await pg<{ id: string; protocol: string }[]>`select id, protocol from c_ai_channels order by id`).map((r) => `${r.id}:${r.protocol}`),
        models: (await pg<{ key: string }[]>`select key from c_ai_models order by key`).map((r) => r.key),
        prices: (await pg<{ n: number }[]>`select count(*)::int as n from c_ai_prices`)[0]!.n,
      });
      const rules = async () => (await pg<{ v2: string }[]>`select v2 from casbin_rule where ptype = 'p' and v0 = 'creator' and v1 = '/api/creator/codex-link/*' order by v2`).map((r) => r.v2);
      const before = await seeds();

      await migrateUpTo(pg, IDX);
      const full = await structureOf(pg);
      const tables = (rows: typeof full.columns) => new Set(rows.map((r) => r.table_name as string));
      expect([...tables(full.columns)].filter((t) => !tables(base.columns).has(t)).sort()).toEqual(TABLES);
      // 已有的表只多三列(第四期:对话用哪边的模型)
      const oldColumns = full.columns.filter((r) => !TABLES.includes(r.table_name as string));
      const added = oldColumns.filter((r) => !base.columns.some((b) => b.table_name === r.table_name && b.column_name === r.column_name));
      expect(added.map((r) => `${r.table_name}.${r.column_name}`).sort()).toEqual(['c_ai_channels.options', 'c_ai_skill_settings.allow_creator_local', 'c_assistant_threads.model_route']);
      expect(await rules()).toEqual(['DELETE', 'GET', 'POST', 'PUT']);

      // 种子:一个渠道、两个开放给创作者的 0 价模型
      const local = await pg<{ name: string; options: Record<string, number> }[]>`select name, options from c_ai_channels where protocol = 'creator-local'`;
      expect(local).toEqual([{ name: '创作者本机', options: { textTimeoutSec: 300, imageTimeoutSec: 600, textLanes: 2, imageLanes: 1, offlineWaitSec: 30 } }]);
      const models = await pg<{ key: string; modality: string; scope: string }[]>`select key, modality, scope from c_ai_models where key like 'codex-local-%' order by key`;
      expect(models).toEqual([{ key: 'codex-local-image', modality: 'image', scope: 'creator' }, { key: 'codex-local-text', modality: 'chat', scope: 'creator' }]);
      expect((await pg<{ n: number }[]>`select count(*)::int as n from c_ai_prices where model_key like 'codex-local-%'`)[0]!.n).toBe(2);
      // 已有渠道的 options 默认是空对象,已有技能默认允许本机模型(真正的开关是套餐功能权限)
      expect((await pg<{ n: number }[]>`select count(*)::int as n from c_ai_channels where protocol <> 'creator-local' and options <> '{}'::jsonb`)[0]!.n).toBe(0);
      expect((await pg<{ n: number }[]>`select count(*)::int as n from c_ai_skill_settings where not allow_creator_local`)[0]!.n).toBe(0);

      // 每张新表写一行,约束能用
      const [plan] = await pg<{ id: string }[]>`select id from c_ai_plans order by sort limit 1`;
      const [user] = await pg<{ id: string }[]>`insert into users (id, username, password_hash, nickname) values (gen_random_uuid(), 'cx', 'x', 'cx') returning id`;
      await pg`insert into c_ai_plan_features (plan_id, feature) values (${plan!.id}, 'codex.local')`;
      await pg`insert into c_codex_link_tokens (token_hash, user_id, expires_at) values ('h1', ${user!.id}, now() + interval '10 minutes')`;
      const [device] = await pg<{ id: string }[]>`insert into c_codex_link_devices (id, user_id, name, os, token_hash) values (gen_random_uuid(), ${user!.id}, 'Mac', 'darwin', 'd1') returning id`;
      await expect(pg`insert into c_codex_link_devices (id, user_id, name, os, token_hash) values (gen_random_uuid(), ${user!.id}, 'PC', 'win32', 'd2')`).rejects.toThrow();
      await expect(pg`update c_codex_link_devices set revoked_at = now(), revoke_reason = 'stolen'`).rejects.toThrow();
      await pg`insert into c_codex_link_prefs (user_id) values (${user!.id})`;
      await pg`insert into c_codex_link_jobs (id, user_id, device_id, kind, skill, model, payload, deadline_at) values (gen_random_uuid(), ${user!.id}, ${device!.id}, 'text', 'work.copilot', 'codex-local-text', '{}'::jsonb, now() + interval '5 minutes')`;
      await expect(pg`update c_codex_link_jobs set status = 'lost'`).rejects.toThrow();
      // 用过本机模型后:生成记录和「自带」流水都引用了这两个模型和渠道(外键 restrict),回退不能卡住
      const execs = await pg<{ id: string }[]>`insert into c_generation_executions (id, project_id, input, model_key, channel_id, status) values
        (gen_random_uuid(), 'p1', '{}'::jsonb, 'codex-local-image', '019b3c60-0000-7000-8000-00000000c0de', 'succeeded'),
        (gen_random_uuid(), 'p1', '{}'::jsonb, 'codex-local-text', '019b3c60-0000-7000-8000-00000000c0de', 'submitted') returning id`;
      await pg`insert into c_ai_ledger (id, skill, kind, mode, model_key, channel_id, call_id) values (gen_random_uuid(), 'shot.beat.frame', 'image', 'shadow', 'codex-local-image', '019b3c60-0000-7000-8000-00000000c0de', ${execs[0]!.id})`;

      await pg.unsafe(rollback);
      const kept = await pg<{ status: string; model_key: string | null; channel_id: string | null }[]>`select status, model_key, channel_id from c_generation_executions where project_id = 'p1' order by status::text`;
      expect(kept).toEqual([{ status: 'failed', model_key: null, channel_id: null }, { status: 'succeeded', model_key: null, channel_id: null }]);
      await pg`delete from c_generation_executions where project_id = 'p1'`;
      expect(await structureOf(pg)).toEqual(base);
      expect(await seeds()).toEqual(before);
      expect(await rules()).toEqual([]);
      const [{ n }] = await pg<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`;
      expect(n).toBe(BEFORE_IDX + 1);

      await migrateUpTo(pg, IDX);
      expect(await structureOf(pg)).toEqual(full);
      expect(await rules()).toEqual(['DELETE', 'GET', 'POST', 'PUT']);
    });
  });
});
