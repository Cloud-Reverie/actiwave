import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { Shot, type ShotBoard } from '@actiwave/dsl';
import { testAdminUrl } from './database-safety';
import { JOURNAL, MIGRATIONS, PRE_LAUNCH_IDX, migrateUpTo, seedPreLaunch } from './pre-launch-db';
import {
  ContentMigrationError,
  checkMigrationJournal,
  contentGate,
  dryRunContentMigrations,
  openContentMigrations,
  runContentMigrations,
} from '../src/content-migration';
import { shotsContentColumn, verifyStoryboardRework } from '../src/content-migration/storyboard-rework';

/** 建一个随机测试库,按迁移日志迁到 uptoIdx(不传 = 全部);fn 结束后删库 */
async function withDatabase(uptoIdx: number | undefined, fn: (pg: postgres.Sql, url: string) => Promise<void>): Promise<void> {
  const adminUrl = testAdminUrl(process.env.TEST_DATABASE_ADMIN_URL);
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const name = `actiwave_test_${randomUUID().replaceAll('-', '')}`;
  let pg: postgres.Sql | undefined;
  let created = false;
  try {
    await admin`CREATE DATABASE ${admin(name)}`;
    created = true;
    const target = new URL(adminUrl);
    target.pathname = `/${name}`;
    pg = postgres(target.toString(), { max: 1, onnotice: () => {} });
    if (uptoIdx !== undefined) await migrateUpTo(pg, uptoIdx);
    await fn(pg, target.toString());
  } finally {
    await pg?.end();
    if (created) await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`;
    await admin.end();
  }
}

/** 公共 schema 的结构指纹:列、约束、索引 */
async function structureOf(pg: postgres.Sql) {
  const columns = await pg`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' order by table_name, column_name`;
  const constraints = await pg`select conrelid::regclass::text as rel, conname, pg_get_constraintdef(oid) as def from pg_constraint where connamespace = 'public'::regnamespace order by rel, conname`;
  const indexes = await pg`select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by tablename, indexname`;
  return { columns, constraints, indexes };
}

const runScript = (url: string, args: string[], script = 'migrate.mjs') =>
  spawnSync(process.execPath, [join(import.meta.dirname, '../scripts', script), ...args], {
    env: { ...process.env, DATABASE_URL: url }, encoding: 'utf8', cwd: join(import.meta.dirname, '..'),
  });

describe('首批内容迁移(ADR-079)', () => {
  it('停服前的 SQL 迁移不改名;试转不写库;正式迁移一个事务转完、改名、校验;开放后结构和全新库一致;可重跑', async () => {
    let migratedStructure: Awaited<ReturnType<typeof structureOf>> | undefined;
    await withDatabase(PRE_LAUNCH_IDX, async (pg) => {
      const { project, frames } = await seedPreLaunch(pg);
      const before = await pg`select slug, doc::text as doc, revision from c_shots order by slug`;
      await migrate(drizzle(pg), { migrationsFolder: MIGRATIONS });
      // 有数据的库:0044 什么都不做,旧服务照常读写 doc
      expect(await shotsContentColumn(pg)).toBe('doc');
      expect(await contentGate(pg)).toEqual({ state: 'pending', ids: ['2026-12-storyboard-rework'] });
      expect(await checkMigrationJournal(pg, JOURNAL)).toMatchObject({ ok: true, missing: [] });

      const lines: string[] = [];
      const dry = await dryRunContentMigrations(pg, (l) => lines.push(l));
      expect(dry).toEqual({ ok: true, ids: ['2026-12-storyboard-rework'], failures: [] });
      expect(lines.join('\n')).toContain('旧版分镜转成分镜表行');
      expect(lines.join('\n')).toContain('发布包:删掉拍上的视频提示词:1');
      expect(lines.join('\n')).toContain('skill 自定义:出图那段自定义搬到 shot.beat.imageprompt:1');
      expect(await pg`select slug, doc::text as doc, revision from c_shots order by slug`).toEqual(before);
      expect(await pg`select id from content_migrations`).toHaveLength(0);

      expect(await runContentMigrations(pg, { open: false })).toEqual({ ran: ['2026-12-storyboard-rework'] });
      expect(await shotsContentColumn(pg)).toBe('content');
      expect(await contentGate(pg)).toEqual({ state: 'sealed', ids: ['2026-12-storyboard-rework'] });
      expect(await verifyStoryboardRework(pg)).toEqual([]);
      const shots = (await pg<{ slug: string; content: string; revision: number }[]>`select slug, content::text as content, revision from c_shots where project_id = ${project} order by slug`)
        .map((r) => ({ ...r, content: JSON.parse(r.content) as unknown }));
      for (const s of shots) expect(Shot.parse(s.content).id).toBe(s.slug);
      expect(shots.map((s) => [s.slug, s.revision])).toEqual([['s_frames', 2], ['s_legacy', 2], ['s_noids', 2], ['s_ok', 1]]);
      const legacy = Shot.parse(shots[1]!.content);
      expect(legacy.beats[0]!.dialogue[0]).toMatchObject({ speaker: '沈砚', text: '案子不说谎' });
      const noIds = Shot.parse(shots[2]!.content);
      expect(noIds.beats[1]!.dialogue.map((l) => l.id)[0]).toBe('l1');
      // 旧提示词转成新形状:改过的记成自己写,AI 写没改过的记成 AI 写,模板没改过的回到跟随剧本
      expect(noIds.beats[0]!.videoprompt).toEqual({ src: 'mine', text: '推', writtenAt: expect.any(String) });
      const framesShot = Shot.parse(shots[0]!.content);
      expect(framesShot.beats.map((b) => b.videoprompt && [b.videoprompt.src, b.videoprompt.text])).toEqual([['ai', '推'], undefined, ['mine', '推'], undefined]);
      expect('sourceHash' in framesShot.beats[0]!.videoprompt!).toBe(false);
      // 后台对旧 skill 的自定义:出图那段搬到新 skill,视频那段成为产物描述
      const skills = new Map((await pg<{ skill: string; system_output: string | null; format: string | null; json_field_descs: string | null }[]>`
        select skill, system_output, format, json_field_descs::text as json_field_descs from c_llm_skills where skill like 'shot.beat.%prompt'`).map((r) => [r.skill, r]));
      expect(skills.get('shot.beat.videoprompt')).toMatchObject({ system_output: '我的视频要求', format: null, json_field_descs: null });
      expect(skills.get('shot.beat.imageprompt')).toMatchObject({ system_output: '我的出图要求' });
      // 旧首帧搬到画布板:AI 首帧接首帧口并挑中后来选的那张,上传的首帧成文件图片节点,只有提示词的拍建还没出图的节点
      const boards = new Map((await pg<{ slug: string; board: string }[]>`select slug, board::text as board from c_shots where project_id = ${project}`)
        .map((r) => [r.slug, JSON.parse(r.board) as ShotBoard]));
      const framesBoard = boards.get('s_frames')!;
      expect(framesBoard.beats).toEqual([
        { beatId: 'f1', first: { node: 'node_f1_first' } },
        { beatId: 'f2', first: { node: 'node_f2_first' } },
        { beatId: 'f3', first: { node: 'node_f3_first' } },
      ]);
      expect(framesBoard.nodes).toEqual([
        { id: 'node_f1_first', kind: 'imageAi', owner: { beatId: 'f1', when: 'start' }, picked: { assetId: frames.a2 }, prompt: { src: 'ai', text: '巷口起雾', writtenAt: expect.any(String) } },
        { id: 'node_f2_first', kind: 'image', asset: { assetId: frames.upload } },
        { id: 'node_f3_first', kind: 'imageAi', owner: { beatId: 'f3', when: 'start' }, prompt: { src: 'mine', text: '只有提示词', writtenAt: expect.any(String) } },
      ]);
      expect(boards.get('s_noids')!.nodes).toMatchObject([{ kind: 'imageAi', prompt: { src: 'mine', text: '雾' } }]);
      expect(boards.get('s_ok')).toEqual({ nodes: [], beats: [] });
      const provenance = new Map((await pg<{ id: string; provenance: string | null }[]>`select id, provenance::text as provenance from c_assets where project_id = ${project}`)
        .map((r) => [r.id, r.provenance === null ? null : JSON.parse(r.provenance) as Record<string, unknown>]));
      for (const id of [frames.a1, frames.a2, frames.a3]) expect(provenance.get(id)).toMatchObject({ shotId: 's_frames', beatId: 'f1', nodeId: 'node_f1_first' });
      expect(provenance.get(frames.upload)).toBeNull();
      expect(provenance.get(frames.video)).not.toHaveProperty('nodeId');

      const [row] = await pg<{ source_snapshot: string; bundle: string }[]>`select source_snapshot::text as source_snapshot, bundle::text as bundle from c_project_versions`;
      const version = { source_snapshot: JSON.parse(row!.source_snapshot) as { formatVersion: number; shots: Array<{ doc: unknown }> }, bundle: JSON.parse(row!.bundle) as { shots: Record<string, { beats: object[] }> } };
      expect(version!.source_snapshot.formatVersion).toBe(2);
      expect(Shot.parse(version!.source_snapshot.shots[0]!.doc).beats[0]!.dialogue[0]!.id).toMatch(/^line_/);
      expect(version!.bundle.shots.s_noids!.beats[0]).not.toHaveProperty('videoprompt');
      // 源快照每镜都带画布板:快照里有的首帧图接上,只有提示词的拍建还没出图的节点;上传的首帧快照里没有线索
      const snapBoards = new Map((version.source_snapshot.shots as Array<{ slug: string; board: ShotBoard }>).map((s) => [s.slug, s.board]));
      expect(snapBoards.get('s_frames')).toEqual({
        nodes: [
          { id: 'node_f1_first', kind: 'imageAi', owner: { beatId: 'f1', when: 'start' }, picked: { assetId: frames.a2 }, prompt: { src: 'ai', text: '巷口起雾', writtenAt: expect.any(String) } },
          { id: 'node_f3_first', kind: 'imageAi', owner: { beatId: 'f3', when: 'start' }, prompt: { src: 'mine', text: '只有提示词', writtenAt: expect.any(String) } },
        ],
        beats: [{ beatId: 'f1', first: { node: 'node_f1_first' } }, { beatId: 'f3', first: { node: 'node_f3_first' } }],
      });
      expect(snapBoards.get('s_noids')!.beats).toHaveLength(1);

      expect(await openContentMigrations(pg)).toEqual(['2026-12-storyboard-rework']);
      expect(await contentGate(pg)).toEqual({ state: 'open' });
      expect(await runContentMigrations(pg, { open: true })).toEqual({ ran: [] });
      // 开放之后再跑 SQL 迁移(之后的平常 Deploy):什么都不变
      await migrate(drizzle(pg), { migrationsFolder: MIGRATIONS });
      migratedStructure = await structureOf(pg);
    });
    await withDatabase(undefined, async (pg) => {
      await migrate(drizzle(pg), { migrationsFolder: MIGRATIONS });
      // 全新的空库:0044 在 SQL 迁移里改名
      expect(await shotsContentColumn(pg)).toBe('content');
      await runContentMigrations(pg, { open: true });
      expect(await contentGate(pg)).toEqual({ state: 'open' });
      expect(await structureOf(pg)).toEqual(migratedStructure);
    });
  });

  it('有一条转不了:试转报出来,正式迁移整体回滚,库和完成记录都不动', async () => {
    await withDatabase(PRE_LAUNCH_IDX, async (pg) => {
      await seedPreLaunch(pg, { broken: true });
      await migrate(drizzle(pg), { migrationsFolder: MIGRATIONS });
      const before = await pg`select slug, doc::text as doc, revision from c_shots order by slug`;
      const dry = await dryRunContentMigrations(pg);
      expect(dry.ok).toBe(false);
      expect(dry.failures.join('\n')).toContain('s_broken');
      expect(dry.failures.join('\n')).toContain('第 2 版:转换后改编检查不过(源快照含未绑定资产)');

      const error = await runContentMigrations(pg, { open: true }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ContentMigrationError);
      expect((error as ContentMigrationError).failures.join('\n')).toContain('s_broken');
      expect(await shotsContentColumn(pg)).toBe('doc');
      expect(await pg`select slug, doc::text as doc, revision from c_shots order by slug`).toEqual(before);
      expect(await pg`select id from content_migrations`).toHaveLength(0);
      expect((await contentGate(pg)).state).toBe('pending');
    });
  });

  it('迁移脚本:不带参数时有内容迁移待跑就报错、什么都不动;--sql-only 只跑 SQL 迁移;--content 跑完并开放', async () => {
    await withDatabase(PRE_LAUNCH_IDX, async (pg, url) => {
      await seedPreLaunch(pg);
      const applied = async () => Number((await pg`select count(*)::int as n from drizzle.__drizzle_migrations`)[0]!.n);
      const preLaunch = await applied();

      const plain = runScript(url, []);
      expect(plain.status).toBe(1);
      expect(plain.stderr).toContain('有内容迁移还没跑');
      expect(await applied()).toBe(preLaunch);

      expect(runScript(url, ['--bogus']).status).toBe(2);

      const sqlOnly = runScript(url, ['--sql-only']);
      expect(sqlOnly.status, sqlOnly.stderr).toBe(0);
      // 上线前之后的 SQL 迁移(0043 起)全部跑完
      const journal = JSON.parse(readFileSync(JOURNAL, 'utf8')) as { entries: Array<{ idx: number }> };
      expect(await applied()).toBe(preLaunch + journal.entries.filter((e) => e.idx > PRE_LAUNCH_IDX).length);
      expect(await shotsContentColumn(pg)).toBe('doc');
      expect((await contentGate(pg)).state).toBe('pending');

      const content = runScript(url, ['--content']);
      expect(content.status, content.stderr).toBe(0);
      expect(await contentGate(pg)).toEqual({ state: 'open' });
      expect(await shotsContentColumn(pg)).toBe('content');
      expect(runScript(url, []).status).toBe(0);
    });
  });

  it('切换脚本用的命令行入口:闸门、迁移日志核对、试转、正式迁移、开放,各自的退出码', async () => {
    await withDatabase(PRE_LAUNCH_IDX, async (pg, url) => {
      await seedPreLaunch(pg);
      const cli = (action: string) => runScript(url, action ? [action] : [], 'content-migrate.mjs');
      expect(cli('').status).toBe(2);
      expect(cli('status').status).toBe(2);
      expect(runScript(url, ['--sql-only']).status).toBe(0);
      expect(cli('gate').stdout.trim()).toBe('pending');
      expect(cli('journal')).toMatchObject({ status: 0 });
      const dry = cli('dry-run');
      expect(dry.status, dry.stdout).toBe(0);
      expect(await shotsContentColumn(pg)).toBe('doc');
      const run = cli('run');
      expect(run.status, run.stdout).toBe(0);
      expect(cli('gate').stdout.trim()).toBe('sealed');
      expect(cli('open').status).toBe(0);
      expect(cli('gate').stdout.trim()).toBe('open');
      expect(cli('run').stdout).toContain('没有待跑的内容迁移');
      // 有 SQL 迁移被跳过(P-42 的样子):核对不过
      await pg`delete from drizzle.__drizzle_migrations where id = (select max(id) from drizzle.__drizzle_migrations)`;
      const journal = cli('journal');
      expect(journal.status).toBe(1);
      const entries = (JSON.parse(readFileSync(JOURNAL, 'utf8')) as { entries: Array<{ tag: string }> }).entries;
      expect(journal.stdout).toContain(entries.at(-1)!.tag);
    });
  });

  it('库里有这版代码不认识的已完成内容迁移:迁移脚本三种用法都拒绝', async () => {
    await withDatabase(undefined, async (pg, url) => {
      await migrate(drizzle(pg), { migrationsFolder: MIGRATIONS });
      await runContentMigrations(pg, { open: true });
      await pg`insert into content_migrations (id, opened_at) values ('2099-01-from-the-future', now())`;
      expect((await contentGate(pg)).state).toBe('unknown');
      for (const args of [[], ['--sql-only'], ['--content']]) {
        const r = runScript(url, args);
        expect(r.status).toBe(1);
        expect(r.stderr).toContain('不认识');
      }
    });
  });
});
