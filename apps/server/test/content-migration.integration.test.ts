import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { Shot } from '@actiwave/dsl';
import { testAdminUrl } from './database-safety';
import {
  ContentMigrationError,
  checkMigrationJournal,
  contentGate,
  dryRunContentMigrations,
  openContentMigrations,
  runContentMigrations,
} from '../src/content-migration';
import { shotsContentColumn, verifyStoryboardRework } from '../src/content-migration/storyboard-rework';

const MIGRATIONS = join(import.meta.dirname, '../../../packages/db/drizzle');
const JOURNAL = join(MIGRATIONS, 'meta/_journal.json');
/** 首批上线之前生产库的结构:0042 及以前(0043 建完成记录表,0044 是有条件的改名) */
const PRE_LAUNCH_IDX = 42;

/** 建一个随机测试库,按迁移日志迁到 uptoIdx(不传 = 全部);fn 结束后删库 */
async function withDatabase(uptoIdx: number | undefined, fn: (pg: postgres.Sql, url: string) => Promise<void>): Promise<void> {
  const adminUrl = testAdminUrl(process.env.TEST_DATABASE_ADMIN_URL);
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const name = `actiwave_test_${randomUUID().replaceAll('-', '')}`;
  const folder = await mkdtemp(join(tmpdir(), 'aw-content-migration-'));
  let pg: postgres.Sql | undefined;
  let created = false;
  try {
    await admin`CREATE DATABASE ${admin(name)}`;
    created = true;
    const target = new URL(adminUrl);
    target.pathname = `/${name}`;
    pg = postgres(target.toString(), { max: 1, onnotice: () => {} });
    if (uptoIdx !== undefined) {
      const journal = JSON.parse(await readFile(JOURNAL, 'utf8'));
      journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= uptoIdx);
      await mkdir(join(folder, 'meta'));
      await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify(journal));
      for (const entry of journal.entries) await copyFile(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
      await migrate(drizzle(pg), { migrationsFolder: folder });
    }
    await fn(pg, target.toString());
  } finally {
    await pg?.end();
    if (created) await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`;
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * JSON 列按文本读写:drizzle 的迁移器会把传给它的连接的 json 解析/序列化换成原样透传(migrate.mjs 和测试建库都是这样),
 * 内容迁移按文本走,测试也一样,顺带覆盖「连接被 drizzle 包过」的情况。
 */
const j = (value: unknown) => JSON.stringify(value);

const beat = (id: string | undefined, lines: Array<{ id?: string; speaker: string; text: string }>, extra: Record<string, unknown> = {}) => ({
  ...(id ? { id } : {}),
  durationMs: 3000, description: '雾里', shotSize: '中景', cameraMove: '固定', lighting: '', dialogue: lines, sfx: '', ...extra,
});

/** 上线前形状的数据:旧版分镜、缺 id 的分镜、完整的分镜;一个带 1 版源快照和视频提示词的发布版本 */
async function seedPreLaunch(pg: postgres.Sql, opts: { broken?: boolean } = {}) {
  const user = randomUUID(), project = randomUUID();
  await pg`insert into users (id, username, password_hash, nickname) values (${user}, ${user}, 'not-for-login', 'launch')`;
  await pg`insert into c_projects (id, owner_id, title) values (${project}, ${user}, 'launch')`;
  await pg`insert into c_codex_entities (id, project_id, type, slug, name, doc) values (${randomUUID()}, ${project}, 'character', 'shen_yan', '沈砚', ${j({ id: 'shen_yan', type: 'character', name: '沈砚' })}::text::jsonb)`;
  const legacy = { id: 's_legacy', title: '旧版', characters: ['shen_yan'], beats: [{ kind: 'shot', prompt: '巷口', durationMs: 4000 }, { kind: 'line', character: 'shen_yan', text: '案子不说谎' }] };
  const noIds = { id: 's_noids', intent: '', beats: [beat(undefined, [{ speaker: '旁白', text: '一' }], { videoprompt: { shotPrompt: '雾', motionPrompt: '推', origin: 'ai', edited: true } }), beat('b2', [{ id: 'l1', speaker: '旁白', text: '二' }, { speaker: '沈砚', text: '三' }])], effects: [] };
  const ok = { id: 's_ok', intent: '', beats: [beat('b1', [{ id: 'l1', speaker: '旁白', text: '好' }])], effects: [] };
  const shots: Array<[string, unknown]> = [['s_legacy', legacy], ['s_noids', noIds], ['s_ok', ok]];
  // 字段类型不对:补 id 也读不过严格校验
  if (opts.broken) shots.push(['s_broken', { id: 's_broken', intent: '', beats: [beat('b1', [], { durationMs: '很长' })], effects: [] }]);
  for (const [slug, doc] of shots) await pg`insert into c_shots (id, project_id, slug, doc) values (${randomUUID()}, ${project}, ${slug}, ${j(doc)}::text::jsonb)`;
  const snapshot = { formatVersion: 1, project: { title: 'launch' }, codex: [], shots: [{ slug: 's_noids', title: null, doc: noIds, revision: 1 }], storylines: [], assets: [], files: [] };
  const bundle = { meta: { title: 'launch' }, shots: { s_noids: { id: 's_noids', beats: [{ id: 'b1', videoprompt: { text: '雾' }, dialogue: [] }] } } };
  await pg`insert into c_project_versions (id, project_id, version, bundle, source_snapshot) values (${randomUUID()}, ${project}, 1, ${j(bundle)}::text::jsonb, ${j(snapshot)}::text::jsonb)`;
  return { project };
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
      const { project } = await seedPreLaunch(pg);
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
      expect(await pg`select slug, doc::text as doc, revision from c_shots order by slug`).toEqual(before);
      expect(await pg`select id from content_migrations`).toHaveLength(0);

      expect(await runContentMigrations(pg, { open: false })).toEqual({ ran: ['2026-12-storyboard-rework'] });
      expect(await shotsContentColumn(pg)).toBe('content');
      expect(await contentGate(pg)).toEqual({ state: 'sealed', ids: ['2026-12-storyboard-rework'] });
      expect(await verifyStoryboardRework(pg)).toEqual([]);
      const shots = (await pg<{ slug: string; content: string; revision: number }[]>`select slug, content::text as content, revision from c_shots where project_id = ${project} order by slug`)
        .map((r) => ({ ...r, content: JSON.parse(r.content) as unknown }));
      for (const s of shots) expect(Shot.parse(s.content).id).toBe(s.slug);
      expect(shots.map((s) => [s.slug, s.revision])).toEqual([['s_legacy', 2], ['s_noids', 2], ['s_ok', 1]]);
      const legacy = Shot.parse(shots[0]!.content);
      expect(legacy.beats[0]!.dialogue[0]).toMatchObject({ speaker: '沈砚', text: '案子不说谎' });
      const noIds = Shot.parse(shots[1]!.content);
      expect(noIds.beats[1]!.dialogue.map((l) => l.id)[0]).toBe('l1');
      expect(noIds.beats[0]!.videoprompt).toMatchObject({ shotPrompt: '雾', edited: true });
      const [row] = await pg<{ source_snapshot: string; bundle: string }[]>`select source_snapshot::text as source_snapshot, bundle::text as bundle from c_project_versions`;
      const version = { source_snapshot: JSON.parse(row!.source_snapshot) as { formatVersion: number; shots: Array<{ doc: unknown }> }, bundle: JSON.parse(row!.bundle) as { shots: Record<string, { beats: object[] }> } };
      expect(version!.source_snapshot.formatVersion).toBe(2);
      expect(Shot.parse(version!.source_snapshot.shots[0]!.doc).beats[0]!.dialogue[0]!.id).toMatch(/^line_/);
      expect(version!.bundle.shots.s_noids!.beats[0]).not.toHaveProperty('videoprompt');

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
      expect(await applied()).toBe(preLaunch + 2);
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
      expect(journal.stdout).toContain('0044_shots_content_column');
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
