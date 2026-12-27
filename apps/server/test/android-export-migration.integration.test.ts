/**
 * 安卓导出(ADR-099)的 0063:export_target 多一个 android-app。
 * 回退 SQL(packages/db/rollback/0063_android_export.down.sql)在已有安卓导出任务时也能让库回到 0062 的结构,再跑 migrate 能重建。
 */
import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { structureOf, withDatabase } from './migration-db';
import { JOURNAL, MIGRATIONS, migrateUpTo } from './pre-launch-db';

const IDX = 63;
type Journal = { entries: Array<{ idx: number; tag: string; when: number }> };

describe('0063 安卓导出', () => {
  it('能记安卓的导出任务;回退只删安卓的,Mac 的留着,再迁移能重建', async () => {
    const journal = JSON.parse(await readFile(JOURNAL, 'utf8')) as Journal;
    const entry = journal.entries.find((e) => e.tag === '0063_android_export');
    expect(entry?.idx).toBe(IDX);
    expect(entry!.when).toBeGreaterThan(journal.entries.find((e) => e.idx === IDX - 1)!.when);
    const rollback = await readFile(join(MIGRATIONS, '../rollback/0063_android_export.down.sql'), 'utf8');
    expect(rollback).toContain(`WHERE created_at = ${entry!.when};`);

    await withDatabase(IDX - 1, async (pg) => {
      const base = await structureOf(pg);
      const [user] = await pg<{ id: string }[]>`insert into users (id, username, nickname, password_hash) values (gen_random_uuid(), 'maker', '作者', 'x') returning id`;
      const [project] = await pg<{ id: string }[]>`insert into c_projects (id, owner_id, title) values (gen_random_uuid(), ${user!.id}, '作品') returning id`;
      // 不用预备语句:回退会重建类型,同一个连接上缓存的语句认不得新类型
      const add = (target: string) => pg.unsafe(`insert into c_export_jobs (id, project_id, version, target) values (gen_random_uuid(), '${project!.id}', 1, '${target}')`);
      const targets = async () => (await pg<{ target: string }[]>`select target::text from c_export_jobs order by c_export_jobs.target`).map((r) => r.target);
      await add('macos-app');
      await expect(add('android-app')).rejects.toThrow(/export_target/);

      await migrateUpTo(pg, IDX);
      await add('android-app');
      expect(await targets()).toEqual(['macos-app', 'android-app']);

      await pg.unsafe(rollback);
      expect(await structureOf(pg)).toEqual(base);
      expect(await targets()).toEqual(['macos-app']);
      await expect(add('android-app')).rejects.toThrow(/export_target/);

      await migrateUpTo(pg, IDX);
      await add('android-app');
    });
  });
});
