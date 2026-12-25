/**
 * 0060 文本技能的默认模型(2026-12-23 全部技能复查):列表正好是 [M3] 或 [M3, DeepSeek]、默认是 M3 或没设的文本技能,
 * 改成 DeepSeek 默认、M3 第二;后台调成别的样子的、不是文本技能的不碰;两个模型缺一个就整段不动。
 * 「秘书池·免费」限定的模型从来没建过,改成建过的那个。回退只删迁移记录,再迁移不重复改。
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { SKILL_CATALOG } from '@actiwave/db/skills';
import { structureOf, withDatabase } from './migration-db';
import { JOURNAL, MIGRATIONS, migrateUpTo } from './pre-launch-db';

const IDX = 60;
const TAG = '0060_text_skill_models';
const FAST = 'deepseek-v4-1-flash-1214';
const SLOW = 'minimax-m3';

/** 两个渠道、几个模型;技能的调用顺序由各个用例自己写 */
async function seedModels(pg: postgres.Sql, o: { fast?: boolean; fastEnabled?: boolean } = {}) {
  const mm = randomUUID(), jdo = randomUUID();
  await pg`insert into c_ai_channels (id, name, protocol, base_url, api_key_enc) values (${mm}, 'MM3', 'minimax', 'https://example.invalid', 'x')`;
  await pg`insert into c_ai_channels (id, name, protocol, base_url, api_key_enc, enabled) values (${jdo}, 'JDO', 'aicloud', 'https://example.invalid', 'x', ${o.fastEnabled ?? true})`;
  const model = (key: string, modality: string, channel: string) =>
    pg`insert into c_ai_models (key, name, modality, channel_id, upstream, cost, cost_version, scope) values (${key}, ${key}, ${modality}, ${channel}, ${key}, '[]'::jsonb, 'v', 'creator')`;
  await model(SLOW, 'chat', mm);
  await model('image-01', 'image', mm);
  await model('other-chat', 'chat', mm);
  if (o.fast !== false) await model(FAST, 'chat', jdo);
}

async function setSkill(pg: postgres.Sql, skill: string, models: string[], defaultModel: string | null) {
  await pg`insert into c_ai_skill_settings (skill, default_model) values (${skill}, ${defaultModel}) on conflict (skill) do update set default_model = excluded.default_model`;
  await pg`delete from c_ai_skill_models where skill = ${skill}`;
  for (const [i, key] of models.entries()) await pg`insert into c_ai_skill_models (skill, model_key, position) values (${skill}, ${key}, ${i})`;
}

async function readSkill(pg: postgres.Sql, skill: string) {
  const [row] = await pg`select default_model from c_ai_skill_settings where skill = ${skill}`;
  const models = await pg`select model_key from c_ai_skill_models where skill = ${skill} order by position`;
  return { default: row?.default_model ?? null, models: models.map((m) => m.model_key as string) };
}

describe('0060 文本技能的默认模型', () => {
  it('迁移里写的技能名单就是代码清单里的文本技能(小秘书的两个除外:它接不了 MiniMax)', async () => {
    const sql = await readFile(join(MIGRATIONS, `${TAG}.sql`), 'utf8');
    const listed = [...sql.matchAll(/'([a-z][A-Za-z.]+\.[A-Za-z.]+)'/g)].map((m) => m[1]!).filter((k) => SKILL_CATALOG.some((s) => s.key === k));
    // 之后才有的技能不在这条迁移里:「写设定图提示词」由 0062 照「写画面提示词」配
    const text = SKILL_CATALOG.filter((s) => s.modality === 'chat' && s.category !== 'assistant' && s.key !== 'codex.entity.imageprompt').map((s) => s.key);
    expect([...new Set(listed)].sort()).toEqual([...text].sort());
    expect(text).toHaveLength(16);
  });

  it('只有 M3、或 M3 在前的文本技能换成 DeepSeek 默认;后台调过的、别的技能不动;回退后再迁移不重复改', async () => {
    const journal = JSON.parse(await readFile(JOURNAL, 'utf8')) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const entry = journal.entries.find((e) => e.tag === TAG)!;
    expect(entry.idx).toBe(IDX);
    expect(entry.when).toBeGreaterThan(journal.entries.find((e) => e.idx === IDX - 1)!.when);
    const rollback = await readFile(join(MIGRATIONS, `../rollback/${TAG}.down.sql`), 'utf8');
    expect(rollback).toContain(`WHERE created_at = ${entry.when};`);

    await withDatabase(IDX - 1, async (pg) => {
      const before = await structureOf(pg);
      await seedModels(pg);
      await setSkill(pg, 'codex.bio', [SLOW], SLOW); // 线上 14 个技能的样子
      await setSkill(pg, 'work.translate', [SLOW], null); // 没设默认,按顺序第一个
      await setSkill(pg, 'shot.beat.videoprompt', [SLOW, FAST], SLOW); // 线上写提示词两个技能的样子
      await setSkill(pg, 'wizard.design', [FAST, SLOW], FAST); // 已经是目标的样子
      await setSkill(pg, 'work.theme', [SLOW, 'other-chat'], SLOW); // 后台另外配过
      await setSkill(pg, 'ending.hint', ['other-chat'], 'other-chat');
      await setSkill(pg, 'chapter.recap', [SLOW, FAST], FAST); // 后台已经把默认改了
      await setSkill(pg, 'codex.entity.scene.imageset.generate', ['image-01'], 'image-01'); // 不是文本技能
      const [pool] = await pg`select id, models from c_ai_pool_types where name = '秘书池·免费'`;
      expect(pool!.models).toEqual(['minimax-m3-1-flash']);

      await migrateUpTo(pg, IDX);
      const target = { default: FAST, models: [FAST, SLOW] };
      expect(await readSkill(pg, 'codex.bio')).toEqual(target);
      expect(await readSkill(pg, 'work.translate')).toEqual(target);
      expect(await readSkill(pg, 'shot.beat.videoprompt')).toEqual(target);
      expect(await readSkill(pg, 'wizard.design')).toEqual(target);
      expect(await readSkill(pg, 'work.theme')).toEqual({ default: SLOW, models: [SLOW, 'other-chat'] });
      expect(await readSkill(pg, 'ending.hint')).toEqual({ default: 'other-chat', models: ['other-chat'] });
      expect(await readSkill(pg, 'chapter.recap')).toEqual({ default: FAST, models: [SLOW, FAST] });
      expect(await readSkill(pg, 'codex.entity.scene.imageset.generate')).toEqual({ default: 'image-01', models: ['image-01'] });
      expect((await pg`select models from c_ai_pool_types where id = ${pool!.id}`)[0]!.models).toEqual([FAST]);
      // 别的额度池没有限定模型,不动
      expect((await pg`select count(*)::int as n from c_ai_pool_types where models is not null`)[0]!.n).toBe(1);

      // 回退只删迁移记录,结构和改好的配置都留着;再迁移一次,已经改好的不重复改,列表不是那两种样子的照样不碰
      await pg.unsafe(rollback);
      expect(await structureOf(pg)).toEqual(before);
      expect(await readSkill(pg, 'codex.bio')).toEqual(target);
      await setSkill(pg, 'work.theme', [SLOW, 'other-chat', FAST], SLOW);
      await migrateUpTo(pg, IDX);
      expect(await readSkill(pg, 'codex.bio')).toEqual(target);
      expect(await readSkill(pg, 'work.theme')).toEqual({ default: SLOW, models: [SLOW, 'other-chat', FAST] });
    });
  });

  it('DeepSeek 没建、或者它的渠道停用了:技能一个都不动;没建时免费秘书池的限定也不动', async () => {
    await withDatabase(IDX - 1, async (pg) => {
      await seedModels(pg, { fast: false });
      await setSkill(pg, 'codex.bio', [SLOW], SLOW);
      await migrateUpTo(pg, IDX);
      expect(await readSkill(pg, 'codex.bio')).toEqual({ default: SLOW, models: [SLOW] });
      expect((await pg`select models from c_ai_pool_types where name = '秘书池·免费'`)[0]!.models).toEqual(['minimax-m3-1-flash']);
    });
    await withDatabase(IDX - 1, async (pg) => {
      await seedModels(pg, { fastEnabled: false });
      await setSkill(pg, 'codex.bio', [SLOW], SLOW);
      await migrateUpTo(pg, IDX);
      expect(await readSkill(pg, 'codex.bio')).toEqual({ default: SLOW, models: [SLOW] });
    });
  });

  it('空库(本地开发、测试):没有这两个模型,迁移什么都不改', async () => {
    await withDatabase(IDX - 1, async (pg) => {
      await migrateUpTo(pg, IDX);
      expect((await pg`select count(*)::int as n from c_ai_skill_models`)[0]!.n).toBe(0);
    });
  });
});
