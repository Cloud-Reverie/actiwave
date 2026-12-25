/**
 * 0062 设定图出好就用(ADR-098):旧图组去掉没出成的几张、归好素材库目录;没有定妆照的人物补上现在照着画的那张,
 * 空着的格子用最近出好、还没用过的补上;创作者挑过的不动。新技能照「写画面提示词」配。回退只删新技能和迁移记录,再迁移不重复改。
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { structureOf, withDatabase } from './migration-db';
import { j, JOURNAL, MIGRATIONS, migrateUpTo } from './pre-launch-db';

const IDX = 62;
const TAG = '0062_codex_images';
const ANGLES = ['portrait', 'full_front', 'full_back', 'full_left', 'full_right'];

async function seedProject(pg: postgres.Sql) {
  const user = randomUUID(), project = randomUUID();
  await pg`insert into users (id, username, password_hash, nickname) values (${user}, ${user}, 'not-for-login', 'look')`;
  await pg`insert into c_projects (id, owner_id, title) values (${project}, ${user}, 'look')`;
  let minute = 0;
  const entity = async (type: string, slug: string, name: string, visual?: object) => {
    const doc = { id: slug, type, name, profile: '', ...(visual ? { visual } : {}) };
    await pg`insert into c_codex_entities (id, project_id, type, slug, name, doc) values (${randomUUID()}, ${project}, ${type}, ${slug}, ${name}, ${j(doc)}::text::jsonb)`;
  };
  /** 一行素材:slots 是图组里各张的结果(true = 出好了);后建的更新 */
  const asset = async (provenance: Record<string, unknown>, slots: Record<string, boolean> | null, o: { status?: string; adopted?: boolean; file?: boolean; running?: string } = {}) => {
    const id = randomUUID();
    minute += 1;
    const items = slots ? Object.entries(slots).map(([slot, ok]) => ({ slot, prompt: 'p', ...(ok ? { ext: 'png' } : { error: '内容审核' }) })) : null;
    const status = o.status ?? (slots && Object.values(slots).some((ok) => !ok) ? 'failed' : 'ready');
    await pg`insert into c_assets (id, project_id, kind, status, adopted, provenance, storage_key, created_at)
      values (${id}, ${project}, 'image', ${status}, ${o.adopted ?? false}, ${j({ ...provenance, ...(items ? { items } : {}) })}::text::jsonb, ${status === 'failed' ? null : `t/${id}`}, now() - interval '1 day' + ${minute} * interval '1 minute')`;
    for (const slot of o.file === false ? [] : slots ? Object.keys(slots).filter((s) => slots[s]) : ['']) {
      const blob = randomUUID();
      await pg`insert into c_blobs (id, backend, storage_key, sha256, size, mime, state) values (${blob}, 'local', ${`blobs/${blob}`}, ${'0'.repeat(64)}, 1, 'image/png', 'ready')`;
      await pg`insert into c_asset_files (asset_id, slot, blob_id) values (${id}, ${slot}, ${blob})`;
    }
    if (o.running) await pg`insert into c_generation_executions (id, asset_id, project_id, slot, input, status) values (${randomUUID()}, ${id}, ${project}, ${o.running}, '{}'::jsonb, 'running')`;
    return id;
  };
  const cards = async () => Object.fromEntries((await pg`select slug, doc::text as doc, revision from c_codex_entities where project_id = ${project}`)
    .map((r) => [r.slug as string, { visual: JSON.parse(r.doc as string).visual, revision: r.revision as number }]));
  const assets = async () => Object.fromEntries((await pg`select a.id, a.status, a.adopted, a.provenance::text as p, a.display_name as name, f.name as folder, r.name as root, f.kind::text as kind, f.entity_slug
    from c_assets a left join c_asset_folders f on f.id = a.folder_id left join c_asset_folders r on r.id = f.parent_id where a.project_id = ${project}`)
    .map((r) => [r.id as string, { ...r, p: JSON.parse(r.p as string) }]));
  return { entity, asset, cards, assets };
}

describe('0062 设定图出好就用', () => {
  it('补上定妆照和空着的格子;挑过的、正在出的、没登记文件的不动;再迁移不重复改', async () => {
    const journal = JSON.parse(await readFile(JOURNAL, 'utf8')) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const entry = journal.entries.find((e) => e.tag === TAG)!;
    expect(entry.idx).toBe(IDX);
    expect(entry.when).toBeGreaterThan(journal.entries.find((e) => e.idx === IDX - 1)!.when);
    const rollback = await readFile(join(MIGRATIONS, `../rollback/${TAG}.down.sql`), 'utf8');
    expect(rollback).toContain(`WHERE created_at = ${entry.when};`);

    await withDatabase(IDX - 1, async (pg) => {
      const before = await structureOf(pg);
      const p = await seedProject(pg);
      const all = Object.fromEntries(ANGLES.map((s) => [s, true]));

      // 沈砚:图组采纳过、没有定妆照(首帧现在照着头像画),还有一次没挑的候选 → 定妆照 = 头像,候选不抢
      const shenSet = await p.asset({ entitySlug: 'shen' }, all, { adopted: true });
      await p.asset({ entitySlug: 'shen', target: 'anchor' }, { anchor_a: true, anchor_b: true });
      await p.entity('character', 'shen', '沈砚', { prompt: '灰风衣', slots: ANGLES.map((slot) => ({ slot, asset: { assetId: shenSet } })) });
      // 林小满:什么都没挂;两次候选,用后一次的第一张;图组有一张没出成 → 去掉那张,其余补上
      await p.entity('character', 'lin', '林小满');
      await p.asset({ entitySlug: 'lin', target: 'anchor' }, { anchor_a: true, anchor_b: true });
      const linAnchor = await p.asset({ entitySlug: 'lin', target: 'anchor' }, { anchor_a: true, anchor_b: true });
      const linSet = await p.asset({ entitySlug: 'lin' }, { portrait: true, full_front: false, full_left: true });
      // 老周:挑过定妆照,后来又出了一次候选和图组(图组还有一张在出)→ 都不动
      const zhouAnchor = await p.asset({ entitySlug: 'zhou', target: 'anchor' }, { anchor_a: true, anchor_b: true }, { adopted: true });
      await p.entity('character', 'zhou', '老周', { prompt: '', slots: [], anchor: { assetId: zhouAnchor, variant: 'anchor_b' } });
      const zhouNewer = await p.asset({ entitySlug: 'zhou', target: 'anchor' }, { anchor_a: true, anchor_b: true });
      const zhouBusy = await p.asset({ entitySlug: 'zhou' }, { portrait: true, full_front: false }, { running: 'full_front' });
      // 阿珂:只有没采纳的图组,没出过定妆照 → 图组补上,头像当定妆照
      await p.entity('character', 'ake', '阿珂', { prompt: '', slots: [] });
      const akeSet = await p.asset({ entitySlug: 'ake' }, all);
      // 小北:头像是上传的单张 → 定妆照指向它,不带 variant
      const upload = await p.asset({}, null, { adopted: true });
      await p.entity('character', 'bei', '小北', { prompt: '', slots: [{ slot: 'portrait', asset: { assetId: upload } }] });
      // 场景:两次定场图,用后一次;再早的单张记在顶层 slot;文件没登记的不用
      await p.entity('scene', 'dock', '码头');
      await p.asset({ entitySlug: 'dock', slot: 'establishing' }, null);
      const dock = await p.asset({ entitySlug: 'dock', slot: 'establishing' }, null);
      await p.asset({ entitySlug: 'dock' }, { establishing: true }, { file: false });
      // 用过又被作者清空的(图组已采纳)不再补回去
      await p.entity('item', 'lamp', '灯', { prompt: '', slots: [] });
      await p.asset({ entitySlug: 'lamp' }, { main: true }, { adopted: true });

      await migrateUpTo(pg, IDX);
      const cards = await p.cards();
      expect(cards.shen).toEqual({ revision: 2, visual: { prompt: '灰风衣', slots: ANGLES.map((slot) => ({ slot, asset: { assetId: shenSet } })), anchor: { assetId: shenSet, variant: 'portrait' } } });
      expect(cards.lin).toEqual({ revision: 2, visual: { prompt: '', anchor: { assetId: linAnchor, variant: 'anchor_a' }, slots: [
        { slot: 'full_left', asset: { assetId: linSet, variant: 'full_left' } }, { slot: 'portrait', asset: { assetId: linSet, variant: 'portrait' } }] } });
      expect(cards.zhou).toEqual({ revision: 1, visual: { prompt: '', slots: [], anchor: { assetId: zhouAnchor, variant: 'anchor_b' } } });
      expect(cards.ake!.visual.anchor).toEqual({ assetId: akeSet, variant: 'portrait' });
      expect(cards.ake!.visual.slots).toHaveLength(5);
      expect(cards.bei).toEqual({ revision: 2, visual: { prompt: '', slots: [{ slot: 'portrait', asset: { assetId: upload } }], anchor: { assetId: upload } } });
      expect(cards.dock).toEqual({ revision: 2, visual: { prompt: '', slots: [{ slot: 'establishing', asset: { assetId: dock } }] } });
      expect(cards.lamp).toEqual({ revision: 1, visual: { prompt: '', slots: [] } });

      const assets = await p.assets();
      expect(assets[linSet]).toMatchObject({ status: 'ready', adopted: true, name: '林小满', folder: 'lin', root: 'AI', kind: 'system', entity_slug: 'lin' });
      expect(assets[linSet]!.p).toMatchObject({ droppedSlots: ['full_front'], items: [{ slot: 'portrait' }, { slot: 'full_left' }] });
      expect(assets[linAnchor]).toMatchObject({ adopted: true, name: '定妆照·林小满' });
      expect(assets[zhouNewer]).toMatchObject({ adopted: false, folder: 'zhou' });
      expect(assets[zhouBusy]).toMatchObject({ status: 'failed', adopted: false });
      expect(assets[dock]).toMatchObject({ adopted: true, name: '定场图·码头' });
      expect(assets[upload]).toMatchObject({ name: null, folder: null });
      expect(await structureOf(pg)).toEqual(before);

      await pg.unsafe(rollback);
      await migrateUpTo(pg, IDX);
      expect(await p.cards()).toEqual(cards);
      expect(await p.assets()).toEqual(assets);
    });
  });

  it('「写设定图提示词」照「写画面提示词」配,能付它的额度池也能付;回退一起删掉', async () => {
    await withDatabase(IDX - 1, async (pg) => {
      const channel = randomUUID();
      await pg`insert into c_ai_channels (id, name, protocol, base_url, api_key_enc) values (${channel}, 'T', 'aicloud', 'https://example.invalid', 'x')`;
      for (const key of ['fast', 'slow']) await pg`insert into c_ai_models (key, name, modality, channel_id, upstream, cost, cost_version, scope) values (${key}, ${key}, 'chat', ${channel}, ${key}, '[]'::jsonb, 'v', 'creator')`;
      await pg`insert into c_ai_skill_settings (skill, default_model, creator_choice, max_tokens, temperature, user_template) values ('shot.beat.imageprompt', 'fast', false, 9000, 60, '改过的模板')
        on conflict (skill) do update set default_model = 'fast', creator_choice = false, max_tokens = 9000, temperature = 60, user_template = '改过的模板'`;
      await pg`insert into c_ai_skill_models (skill, model_key, position) values ('shot.beat.imageprompt', 'fast', 0), ('shot.beat.imageprompt', 'slow', 1)`;
      const pools = async () => (await pg`select name, skills from c_ai_pool_types order by name`).map((r) => ({ name: r.name as string, skills: r.skills as string[] }));
      const old = await pools();
      expect(old.some((x) => x.skills.includes('shot.beat.imageprompt'))).toBe(true);

      await migrateUpTo(pg, IDX);
      expect((await pg`select default_model, creator_choice, max_tokens, temperature, user_template from c_ai_skill_settings where skill = 'codex.entity.imageprompt'`)[0])
        .toEqual({ default_model: 'fast', creator_choice: false, max_tokens: 9000, temperature: 60, user_template: null });
      expect((await pg`select model_key from c_ai_skill_models where skill = 'codex.entity.imageprompt' order by position`).map((r) => r.model_key)).toEqual(['fast', 'slow']);
      expect(await pools()).toEqual(old.map((x) => (x.skills.includes('shot.beat.imageprompt') ? { ...x, skills: [...x.skills, 'codex.entity.imageprompt'] } : x)));

      await pg.unsafe(await readFile(join(MIGRATIONS, `../rollback/${TAG}.down.sql`), 'utf8'));
      expect(await pools()).toEqual(old);
      expect((await pg`select count(*)::int as n from c_ai_skill_settings where skill = 'codex.entity.imageprompt'`)[0]!.n).toBe(0);
    });
  });
});
