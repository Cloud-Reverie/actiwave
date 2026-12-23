/**
 * 小秘书对话压缩(ADR-093)的 0057:压缩记录表、模型的上下文长度和压缩阈值两列,全局设置里去掉没用过的 compactThresholdTokens。
 * 回退 SQL(packages/db/rollback/0057_assistant_compaction.down.sql)在表里已有数据时也能让库回到 0056 的结构,再跑 migrate 能重建。
 */
import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { structureOf, withDatabase } from './migration-db';
import { JOURNAL, MIGRATIONS, migrateUpTo } from './pre-launch-db';

const IDX = 57;
type Journal = { entries: Array<{ idx: number; tag: string; when: number }> };

describe('0057 小秘书对话压缩', () => {
  it('新增一张表、两列;有数据时回退也回到 0056 的结构,再迁移能重建', async () => {
    const journal = JSON.parse(await readFile(JOURNAL, 'utf8')) as Journal;
    const entry = journal.entries.find((e) => e.tag === '0057_assistant_compaction');
    expect(entry?.idx).toBe(IDX);
    expect(entry!.when).toBeGreaterThan(journal.entries.find((e) => e.idx === IDX - 1)!.when);
    const rollback = await readFile(join(MIGRATIONS, '../rollback/0057_assistant_compaction.down.sql'), 'utf8');
    expect(rollback).toContain(`WHERE created_at = ${entry!.when};`);

    await withDatabase(IDX - 1, async (pg) => {
      const base = await structureOf(pg);
      await pg`insert into c_assistant_control (id, settings) values ('global', '{"enabled": true, "compactThresholdTokens": 90000}'::jsonb)
        on conflict (id) do update set settings = excluded.settings`;

      await migrateUpTo(pg, IDX);
      const full = await structureOf(pg);
      const added = full.columns.filter((r) => !base.columns.some((b) => b.table_name === r.table_name && b.column_name === r.column_name));
      expect(new Set(added.map((r) => r.table_name))).toEqual(new Set(['c_assistant_compactions', 'c_ai_models']));
      expect(added.filter((r) => r.table_name === 'c_ai_models').map((r) => r.column_name).sort()).toEqual(['compact_threshold', 'context_window']);
      const [control] = await pg<{ settings: Record<string, unknown> }[]>`select settings from c_assistant_control where id = 'global'`;
      expect(control!.settings).toEqual({ enabled: true });

      // 只有文本模型能填这两项,阈值不低于 4 万
      await pg`update c_ai_models set context_window = 1000000, compact_threshold = 150000 where key = 'codex-local-text'`;
      await expect(pg`update c_ai_models set context_window = 1000000 where key = 'codex-local-image'`).rejects.toThrow(/c_ai_models_context_window/);
      await expect(pg`update c_ai_models set compact_threshold = 100 where key = 'codex-local-text'`).rejects.toThrow(/c_ai_models_compact_threshold/);

      // 摘要的两列要有都有;对话删了压缩记录跟着删
      const [user] = await pg<{ id: string }[]>`insert into users (id, username, password_hash, nickname) values (gen_random_uuid(), 'cp', 'x', 'cp') returning id`;
      const [thread] = await pg<{ id: string }[]>`insert into c_assistant_threads (id, user_id) values (gen_random_uuid(), ${user!.id}) returning id`;
      const add = (summarySeq: number | null, head: string | null) => pg`insert into c_assistant_compactions (id, thread_id, seq, trim_seq, summary_seq, head, tokens_before, tokens_after)
        values (gen_random_uuid(), ${thread!.id}, 9, 4, ${summarySeq}, ${head}, 100, 50)`;
      await add(null, null);
      await add(5, '摘要');
      await expect(add(5, null)).rejects.toThrow(/c_assistant_compactions_summary/);

      await pg.unsafe(rollback);
      expect(await structureOf(pg)).toEqual(base);
      await migrateUpTo(pg, IDX);
      expect(await structureOf(pg)).toEqual(full);
      expect((await pg<{ n: number }[]>`select count(*)::int as n from c_assistant_threads`)[0]!.n).toBe(1);
    });
  });
});
