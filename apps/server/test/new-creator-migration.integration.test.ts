/**
 * 0058 新手上手(ADR-094):已有作品里没挑过的图、没采纳的拍视频一次补齐,空白作品补上主线和「开始」,
 * 创作者自己挑过、采纳过的不改;回退只删迁移记录,再迁移不重复改。
 * 0059:作品的上手记录和 Wiki 没答上的问题,加一列一张表,回退还原结构。
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { structureOf, withDatabase } from './migration-db';
import { beat, j, JOURNAL, MIGRATIONS, migrateUpTo } from './pre-launch-db';

const IDX = 58;
const TAG = '0058_new_creator';

describe('0058 新手上手', () => {
  it('没挑过的节点用最新一轮第一张;没采纳过的拍采纳生成好的视频;已有的选择不变', async () => {
    const journal = JSON.parse(await readFile(JOURNAL, 'utf8')) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const entry = journal.entries.find((e) => e.tag === TAG)!;
    expect(entry.idx).toBe(IDX);
    expect(entry.when).toBeGreaterThan(journal.entries.find((e) => e.idx === IDX - 1)!.when);
    const rollback = await readFile(join(MIGRATIONS, `../rollback/${TAG}.down.sql`), 'utf8');
    expect(rollback).toContain(`WHERE created_at = ${entry.when};`);

    await withDatabase(IDX - 1, async (pg) => {
      const before = await structureOf(pg);
      const user = randomUUID(), project = randomUUID();
      await pg`insert into users (id, username, password_hash, nickname) values (${user}, 'auto', 'not-for-login', 'auto')`;
      await pg`insert into c_projects (id, owner_id, title) values (${project}, ${user}, 'auto')`;
      const node = (id: string, extra: object = {}) => ({ id, kind: 'imageAi', ...extra });
      const chosen = randomUUID();
      const board = { nodes: [node('n_new'), node('n_chosen', { picked: { assetId: chosen } }), node('n_empty'), { id: 'n_file', kind: 'image', asset: { assetId: chosen } }], beats: [] };
      const doc = { id: 's1', title: '雨夜', intent: '', beats: [beat('b1', []), beat('b2', []), beat('b3', [])], effects: [] };
      await pg`insert into c_shots (id, project_id, slug, title, content, board, updated_at) values (${randomUUID()}, ${project}, 's1', '雨夜', ${j(doc)}::text::jsonb, ${j(board)}::text::jsonb, now() - interval '2 hours')`;

      const asset = async (kind: string, provenance: object, minutesAgo: number, o: { status?: string; adopted?: boolean; file?: boolean } = {}) => {
        const id = randomUUID();
        await pg`insert into c_assets (id, project_id, kind, status, adopted, provenance, storage_key, created_at)
          values (${id}, ${project}, ${kind}, ${o.status ?? 'ready'}, ${o.adopted ?? false}, ${j(provenance)}::text::jsonb, ${`blobs/${id}`}, now() - ${minutesAgo} * interval '1 minute')`;
        if (o.file !== false) {
          const blob = randomUUID();
          await pg`insert into c_blobs (id, backend, storage_key, sha256, size, mime, state) values (${blob}, 'local', ${`blobs/${id}`}, ${'0'.repeat(64)}, 1, 'video/mp4', 'ready')`;
          await pg`insert into c_asset_files (asset_id, slot, blob_id) values (${id}, '', ${blob})`;
        }
        return id;
      };
      await asset('image', { shotId: 's1', nodeId: 'n_new', candidate: 1, candidates: 2 }, 50);
      await asset('image', { shotId: 's1', nodeId: 'n_new', candidate: 1, candidates: 2 }, 10, { status: 'failed' });
      const secondReady = await asset('image', { shotId: 's1', nodeId: 'n_new', candidate: 2, candidates: 2 }, 10);
      await asset('image', { shotId: 's1', nodeId: 'n_chosen' }, 5);
      // b1:没采纳过,两段都采纳;b2:现在播的是中间那段,更早的补上,更新的不动;b3:文件没登记的不动
      const b1 = [await asset('video', { shotId: 's1', beatId: 'b1' }, 40), await asset('video', { shotId: 's1', beatId: 'b1' }, 20)];
      const old = await asset('video', { shotId: 's1', beatId: 'b2' }, 40);
      const playing = await asset('video', { shotId: 's1', beatId: 'b2' }, 30, { adopted: true });
      const newer = await asset('video', { shotId: 's1', beatId: 'b2' }, 20);
      const noFile = await asset('video', { shotId: 's1', beatId: 'b3' }, 20, { file: false });
      const orphan = await asset('video', { shotId: 'gone', beatId: 'b9' }, 20);

      await migrateUpTo(pg, IDX);
      const read = async () => {
        const raw = (await pg`select board::text as board, revision, (updated_at < now() - interval '1 hour') as old from c_shots`)[0]!;
        return { board: JSON.parse(raw.board as string), revision: raw.revision, old: raw.old };
      };
      const shot = await read();
      expect(shot.board.nodes).toEqual([node('n_new', { picked: { assetId: secondReady } }), board.nodes[1], board.nodes[2], board.nodes[3]]);
      expect(shot).toMatchObject({ revision: 2, old: true });

      const adopted = (await pg<{ id: string }[]>`select id from c_assets where kind = 'video' and adopted`).map((r) => r.id).sort();
      expect(adopted).toEqual([...b1, old, playing, orphan].sort());
      expect(adopted).not.toContain(newer);
      expect(adopted).not.toContain(noFile);
      const names = await pg<{ id: string; name: string; folder: string; kind: string }[]>`select a.id, a.display_name as name, f.name as folder, f.kind::text as kind from c_assets a join c_asset_folders f on f.id = a.folder_id`;
      expect(Object.fromEntries(names.map((r) => [r.id, r.name]))).toEqual({ [b1[0]!]: '视频·雨夜 第 1 拍', [b1[1]!]: '视频·雨夜 第 1 拍', [old]: '视频·雨夜 第 2 拍', [orphan]: '视频·gone' });
      expect(new Set(names.map((r) => `${r.folder}/${r.kind}`))).toEqual(new Set(['AI/system']));
      expect(await structureOf(pg)).toEqual(before);

      // 回退只删迁移记录;再迁移没有新的可补,内容不变
      await pg.unsafe(rollback);
      await migrateUpTo(pg, IDX);
      expect(await read()).toEqual(shot);
      expect((await pg`select count(*)::int as n from c_asset_folders`)[0]!.n).toBe(1);
    });
  });

  it('空白作品:多建出来的空主线只留一条,没有线的补一条,空线放上「开始」;写过内容、配过主角、有背景的不删', async () => {
    await withDatabase(IDX - 1, async (pg) => {
      const user = randomUUID();
      await pg`insert into users (id, username, password_hash, nickname) values (${user}, 'blank', 'not-for-login', 'blank')`;
      const project = async (selection: object | null = null) => {
        const id = randomUUID();
        await pg`insert into c_projects (id, owner_id, title, selection) values (${id}, ${user}, 'blank', ${selection ? j(selection) : null}::text::jsonb)`;
        return id;
      };
      const EMPTY = { nodes: [], edges: [] }, FULL = { nodes: [{ id: 'n1', kind: 'start' }, { id: 'n2', kind: 'shot', shot: 's1' }], edges: [{ from: 'n1', to: 'n2' }] };
      const line = (id: string, slug: string, doc: object, o: { title?: string; backdrop?: object } = {}) =>
        pg`insert into c_storyboard_maps (project_id, storyline_slug, title, doc, backdrop) values (${id}, ${slug}, ${o.title ?? '主线'}, ${j(doc)}::text::jsonb, ${o.backdrop ? j(o.backdrop) : null}::text::jsonb)`;

      const none = await project();
      const three = await project();
      for (const s of ['line_b', 'line_a', 'line_c']) await line(three, s, EMPTY);
      const written = await project();
      await line(written, 'line_a', EMPTY);
      await line(written, 'line_b', FULL);
      await line(written, 'line_c', EMPTY, { title: '支线' });
      const cast = await project({ candidates: [{ character: 'chen', storyline: 'line_b' }, { character: 'lin', storyline: 'line_a' }] });
      await line(cast, 'line_a', EMPTY);
      await line(cast, 'line_b', EMPTY);
      const painted = await project();
      await line(painted, 'line_a', FULL);
      await line(painted, 'line_b', EMPTY, { backdrop: { landscape: { assetId: randomUUID() } } });

      await migrateUpTo(pg, IDX);
      const START = { nodes: [{ id: 'start', kind: 'start' }], edges: [] };
      const read = async (id: string) =>
        (await pg`select storyline_slug as slug, title, doc::text as doc from c_storyboard_maps where project_id = ${id} order by storyline_slug`).map((r) => [r.slug, r.title, JSON.parse(r.doc as string)]);
      expect(await read(none)).toEqual([['main', '主线', START]]);
      expect(await read(three)).toEqual([['line_a', '主线', START]]);
      expect(await read(written)).toEqual([['line_b', '主线', FULL], ['line_c', '支线', START]]);
      expect(await read(cast)).toEqual([['line_a', '主线', START], ['line_b', '主线', START]]);
      expect(await read(painted)).toEqual([['line_a', '主线', FULL], ['line_b', '主线', START]]);
    });
  });
});

describe('0059 上手记录和 Wiki 没答上的问题', () => {
  it('已有作品补上空的上手记录;删了用户,问的问题留着;回退后结构和迁移前一样,再迁移也行', async () => {
    const [idx, tag] = [59, '0059_wiki_and_guide'];
    const journal = JSON.parse(await readFile(JOURNAL, 'utf8')) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const entry = journal.entries.find((e) => e.tag === tag)!;
    expect(entry.idx).toBe(idx);
    expect(entry.when).toBeGreaterThan(journal.entries.find((e) => e.idx === idx - 1)!.when);
    const rollback = await readFile(join(MIGRATIONS, `../rollback/${tag}.down.sql`), 'utf8');
    expect(rollback).toContain(`WHERE created_at = ${entry.when};`);
    await withDatabase(idx - 1, async (pg) => {
      const before = await structureOf(pg);
      const user = randomUUID(), asker = randomUUID();
      for (const [id, name] of [[user, 'guide'], [asker, 'asker']] as const) await pg`insert into users (id, username, password_hash, nickname) values (${id}, ${name}, 'not-for-login', ${name})`;
      await pg`insert into c_projects (id, owner_id, title) values (${randomUUID()}, ${user}, 'guide')`;
      await migrateUpTo(pg, idx);
      expect((await pg`select guide::text as g, sample from c_projects`)[0]).toMatchObject({ g: '{}', sample: false });
      await pg`insert into c_wiki_questions (id, user_id, question) values (${randomUUID()}, ${asker}, '怎么退点数')`;
      await pg`delete from users where id = ${asker}`;
      expect((await pg`select user_id, question, handled_at from c_wiki_questions`)[0]).toMatchObject({ user_id: null, question: '怎么退点数', handled_at: null });
      await pg.unsafe(rollback);
      expect(await structureOf(pg)).toEqual(before);
      await migrateUpTo(pg, idx);
      expect((await pg`select count(*)::int as n from c_wiki_questions`)[0]!.n).toBe(0);
    });
  });
});
