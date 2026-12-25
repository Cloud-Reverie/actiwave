/**
 * 计费改造的内容迁移「2026-12-billing-layers」:第一期(ADR-082)渠道与模型、第二期(ADR-083)技能设置、第三期(ADR-084)账本、第四期(ADR-085)套餐与额度池。
 * 对着分镜上线之后生产库的样子(迁到 0049、分镜的内容迁移已经开放)写进旧形状的渠道、模型、路由、提示词覆盖、调用记录、
 * 预占、生成任务溯源、画布板、源快照和作品生成默认,再跑 0050 到 0052 和内容迁移。
 */
import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { Shot } from '@actiwave/dsl';
import { resolveGenerationContext } from '@actiwave/db/budget';
import { structureOf, withDatabase } from './migration-db';
import { MIGRATIONS, beat, j } from './pre-launch-db';
import { contentGate, dryRunContentMigrations, openContentMigrations, runContentMigrations } from '../src/content-migration';
import { verifyAiModels } from '../src/content-migration/ai-models';

/** 计费改造之前的最后一条 SQL 迁移(0050 建新表) */
const BEFORE_BILLING_IDX = 49;

const SEEDANCE_PRICING = { unit: 'mtoken', rates: { '480p': 49000, '720p': 49000, '1080p': 53900 } };

async function tableExists(pg: postgres.Sql, name: string): Promise<boolean> {
  const [row] = await pg<{ present: boolean }[]>`select to_regclass(${`public.${name}`}) is not null as present`;
  return Boolean(row?.present);
}

/** 分镜上线之后、计费改造之前生产库里的配置和作品 */
async function seedBeforeBilling(pg: postgres.Sql) {
  await pg`insert into content_migrations (id, opened_at) values ('2026-12-storyboard-rework', now())`;
  const user = randomUUID(), project = randomUUID();
  const ch = { minimax: randomUUID(), jdo: randomUUID(), jdoImage: randomUUID(), jdoImageTest: randomUUID() };
  const m = {
    m3: randomUUID(), hailuo: randomUUID(), speech: randomUUID(), noPrice: randomUUID(), image01: randomUUID(),
    seedance: randomUUID(), h3: randomUUID(), deepseek: randomUUID(), m3Jdo: randomUUID(), h3ImageOld: randomUUID(), h3Image: randomUUID(),
  };
  await pg`insert into users (id, username, password_hash, nickname) values (${user}, ${user}, 'not-for-login', 'billing')`;
  // 创作者角色(第四期:现有创作者加入新用户默认套餐);另一位不是创作者的用户不分配套餐
  const reader = randomUUID(), creatorRole = randomUUID();
  await pg`insert into users (id, username, password_hash, nickname) values (${reader}, ${reader}, 'not-for-login', 'reader')`;
  await pg`insert into roles (id, key, name) values (${creatorRole}, 'creator', '创作者')`;
  await pg`insert into user_roles (user_id, role_id) values (${user}, ${creatorRole})`;
  // 旧限额(第四期换成平台保险丝):平台每日 30 元、强制模式、在途 80 元;档位和个人限额不再使用
  await pg`update c_budget_control set mode = 'enforce', inflight_limit_milli = 80000 where id = 'global'`;
  await pg`insert into c_llm_budgets (id, scope, scope_key, period, limit_milli, enabled) values
    (${randomUUID()}, 'platform', '', 'daily', 30000, true), (${randomUUID()}, 'tier', 'free', 'daily', 5000, true),
    (${randomUUID()}, 'user', ${user}, 'monthly', 9000, false)`;
  const provider = (id: string, name: string, type: string, enabled: boolean, minutesAgo: number) => pg`
    insert into c_llm_providers (id, name, type, base_url, api_key_enc, enabled, created_at)
    values (${id}, ${name}, ${type}, ${`https://${type}.example.test`}, ${`enc:${name}`}, ${enabled}, now() - make_interval(mins => ${minutesAgo}))`;
  await provider(ch.minimax, 'MiniMax', 'minimax', true, 40);
  await provider(ch.jdo, 'JDO', 'aicloud', true, 30);
  await provider(ch.jdoImage, 'JDO-Image', 'aicloud', false, 20);
  await provider(ch.jdoImageTest, 'JDO-Image-Test', 'aicloud', true, 10);
  const model = (id: string, providerId: string, name: string, modality: string, p: Record<string, unknown>, minutesAgo: number) => pg`
    insert into c_llm_models (id, provider_id, model, modality, enabled, price_prompt_milli, price_completion_milli, price_per_image_milli,
      price_per_call_milli, price_video_6_milli, price_video_10_milli, video_pricing, creator_selectable, creator_note, created_at)
    values (${id}, ${providerId}, ${name}, ${modality}::llm_modality, ${(p.enabled as boolean | undefined) ?? true},
      ${(p.prompt as number | undefined) ?? null}, ${(p.completion as number | undefined) ?? null}, ${(p.image as number | undefined) ?? null},
      ${(p.call as number | undefined) ?? null}, ${(p.v6 as number | undefined) ?? null}, ${(p.v10 as number | undefined) ?? null},
      ${p.video ? j(p.video) : null}::text::jsonb, ${(p.creator as boolean | undefined) ?? false}, ${(p.note as string | undefined) ?? null},
      now() - make_interval(mins => ${minutesAgo}))`;
  await model(m.m3, ch.minimax, 'MiniMax-M3', 'chat', { prompt: 1, completion: 8, creator: true, note: '写得稳' }, 40);
  await model(m.hailuo, ch.minimax, 'MiniMax-Hailuo-2.3', 'video', { v6: 2000, v10: 4000 }, 39);
  await model(m.speech, ch.minimax, 'speech-2.6-hd', 'audio', { prompt: 350 }, 38);
  await model(m.noPrice, ch.minimax, 'MiniMax-Text-Draft', 'chat', { prompt: 1 }, 37);
  await model(m.image01, ch.minimax, 'image-01', 'image', { image: 25, enabled: false }, 36);
  await model(m.seedance, ch.jdo, 'doubao-seedance-2-5-260628', 'video', { video: SEEDANCE_PRICING }, 30);
  await model(m.h3, ch.jdo, 'MiniMax-H3', 'video', { video: { unit: 'second', rates: { '768P': 500, '2K': 800 } } }, 29);
  await model(m.deepseek, ch.jdo, 'deepseek-v3.2', 'chat', { prompt: 2, completion: 8, creator: true }, 28);
  await model(m.m3Jdo, ch.jdo, 'MiniMax-M3', 'chat', { prompt: 1, completion: 8 }, 27);
  await model(m.h3ImageOld, ch.jdoImage, 'MiniMax-H3-Image', 'image', { image: 170 }, 20);
  await model(m.h3Image, ch.jdoImageTest, 'MiniMax-H3-Image', 'image', { image: 170 }, 10);
  const route = (skill: string, modelId: string, fallback: string | null = null) => pg`
    insert into c_llm_routes (skill, model_id, fallback_model_id, max_tokens) values (${skill}, ${modelId}, ${fallback}, 2048)`;
  await route('video.beat', m.seedance, m.hailuo);
  await route('shot.beat.frame', m.h3Image);
  await route('shot.beat.videoprompt', m.deepseek);
  await route('dialogue.voice', m.speech);
  await route('tts.dialogue', m.speech);
  await route('codex.entity.character.profile.expand', m.m3);
  await route('draft.write', m.noPrice);
  // 后台改过的提示词和参数(c_llm_skills):一条改了参数和模板,一条是拆分前的整段提示词,一条不在技能清单里
  await pg`insert into c_llm_skills (skill, max_tokens, temperature, user_template) values ('work.translate', 16000, 30, '译成英文:{{text}}')`;
  await pg`insert into c_llm_skills (skill, system_prompt) values ('codex.bio', '你是老版本的整段提示词。')`;
  await pg`insert into c_llm_skills (skill, format) values ('old.skill', 'json')`;

  await pg`insert into c_projects (id, owner_id, title, gen_defaults) values (${project}, ${user}, 'billing',
    ${j({ videoModelId: m.hailuo, resolution: '768P', promptModelId: m.noPrice })}::text::jsonb)`;
  const content = { id: 's1', intent: '', beats: [beat('b1', []), beat('b2', []), beat('b3', [])], effects: [] };
  const board = {
    nodes: [
      { id: 'node_b1_first', kind: 'imageAi', owner: { beatId: 'b1', when: 'start' }, modelId: m.h3Image },
      { id: 'node_b2_first', kind: 'imageAi', owner: { beatId: 'b2', when: 'start' }, modelId: m.h3ImageOld },
    ],
    beats: [
      { beatId: 'b1', first: { node: 'node_b1_first' }, gen: { modelId: m.seedance, resolution: '720p' } },
      { beatId: 'b2', first: { node: 'node_b2_first' }, gen: { modelId: m.noPrice, resolution: '1080p' } },
      { beatId: 'b3', gen: { modelId: m.h3 } },
    ],
  };
  await pg`insert into c_shots (id, project_id, slug, content, board) values (${randomUUID()}, ${project}, 's1', ${j(content)}::text::jsonb, ${j(board)}::text::jsonb)`;
  await pg`insert into c_shot_restore_points (id, project_id, shot_slug, revision, content, reason, board)
    values (${randomUUID()}, ${project}, 's1', 1, ${j(content)}::text::jsonb, 'manual', ${j(board)}::text::jsonb)`;

  // 调用记录:已结算的视频(带旧形状的上下文和预占)、停用渠道上的一次出图、还没冻结的排队任务
  const assets = { video: randomUUID(), image: randomUUID(), queued: randomUUID() };
  const asset = (id: string, kind: string, provenance: Record<string, unknown>) => pg`
    insert into c_assets (id, project_id, kind, status, provenance, storage_key) values (${id}, ${project}, ${kind}::asset_kind, 'ready', ${j(provenance)}::text::jsonb, ${`projects/${project}/${id}`})`;
  const videoProv = { prompt: '雾', skill: 'video.beat', durationSec: 6, modelId: m.seedance, resolution: '720p', shotId: 's1', beatId: 'b1' };
  await asset(assets.video, 'video', { ...videoProv, model: 'doubao-seedance-2-5-260628' });
  await asset(assets.image, 'image', { prompt: '巷口', skill: 'shot.beat.frame', modelId: m.h3ImageOld, shotId: 's1', nodeId: 'node_b2_first' });
  await asset(assets.queued, 'video', { prompt: '推', skill: 'video.beat', durationSec: 6, modelId: m.hailuo, shotId: 's1', beatId: 'b3' });
  const runs = { video: randomUUID(), image: randomUUID(), queued: randomUUID() };
  const oldContext = (type: string, model: string, extra: Record<string, unknown>) => ({
    providerType: type, baseUrl: `https://${type}.example.test`, model, pricePerImageMilli: null, pricePerCallMilli: null, priceVersion: 'old', ...extra,
  });
  const seedanceContext = oldContext('aicloud', 'doubao-seedance-2-5-260628', { videoPricing: SEEDANCE_PRICING });
  const run = (id: string, assetId: string, status: string, input: unknown, providerId: string | null, modelId: string | null, context: unknown) => pg`
    insert into c_generation_executions (id, asset_id, project_id, status, input, provider_id, model_id, context)
    values (${id}, ${assetId}, ${project}, ${status}::generation_execution_status, ${j(input)}::text::jsonb, ${providerId}, ${modelId}, ${context === null ? null : j(context)}::text::jsonb)`;
  await run(runs.video, assets.video, 'succeeded', videoProv, ch.jdo, m.seedance, seedanceContext);
  await run(runs.image, assets.image, 'failed', { prompt: '巷口', skill: 'shot.beat.frame', modelId: m.h3ImageOld }, ch.jdoImage, m.h3ImageOld,
    oldContext('aicloud', 'MiniMax-H3-Image', { pricePerImageMilli: 170 }));
  await run(runs.queued, assets.queued, 'queued', { prompt: '推', skill: 'video.beat', durationSec: 6, modelId: m.hailuo }, null, null, null);
  await pg`insert into c_budget_reservations (operation_id, user_id, project_id, kind, status, held_milli, actual_milli, window_ids, mode, pricing)
    values (${runs.video}, ${user}, ${project}, 'video', 'settled', 3000, 2920, '[]'::jsonb, 'shadow', ${j(seedanceContext)}::text::jsonb)`;

  // 发布过的一版:源快照里的画布板和资产溯源
  const snapshot = {
    formatVersion: 2, project: { title: 'billing', premise: '', stylePrompt: '', variables: [] }, codex: [],
    shots: [{ slug: 's1', title: null, doc: content, revision: 1, board }], storylines: [], files: [],
    assets: [{ id: assets.video, kind: 'video', source: 'ai', displayName: null, backend: 'local', provenance: videoProv }],
  };
  await pg`insert into c_project_versions (id, project_id, version, bundle, source_snapshot)
    values (${randomUUID()}, ${project}, 1, ${j({ meta: { title: 'billing' }, shots: {} })}::text::jsonb, ${j(snapshot)}::text::jsonb)`;
  return { user, reader, project, ch, m, assets, runs };
}

describe('计费改造的内容迁移:渠道与模型(ADR-082)、技能设置(ADR-083)、账本(ADR-084)、套餐与额度池(ADR-085)', () => {
  it('0050、0051 不动有数据的旧表;试转不写库;正式迁移搬配置、换掉作品和记录里的模型 id、删旧表;结构和全新库一致;可重跑', async () => {
    let migratedStructure: Awaited<ReturnType<typeof structureOf>> | undefined;
    await withDatabase(BEFORE_BILLING_IDX, async (pg) => {
      const { user, reader, project, ch, assets, runs } = await seedBeforeBilling(pg);
      await migrate(drizzle(pg), { migrationsFolder: MIGRATIONS });
      // 有数据的库:0050 到 0052 只建新表、加新列,旧服务照常读写旧表
      expect(await tableExists(pg, 'c_llm_providers')).toBe(true);
      expect(await tableExists(pg, 'c_budget_reservations')).toBe(true);
      expect(await tableExists(pg, 'c_ai_ledger')).toBe(true);
      expect(await tableExists(pg, 'c_llm_routes')).toBe(true);
      expect(await tableExists(pg, 'c_llm_skills')).toBe(true);
      expect(await tableExists(pg, 'c_ai_models')).toBe(true);
      expect(await tableExists(pg, 'c_ai_skill_settings')).toBe(true);
      expect(await tableExists(pg, 'c_llm_budgets')).toBe(true);
      expect(await tableExists(pg, 'c_budget_control')).toBe(true);
      expect(await tableExists(pg, 'c_ai_plans')).toBe(true);
      expect(await contentGate(pg)).toEqual({ state: 'pending', ids: ['2026-12-billing-layers'] });

      const lines: string[] = [];
      const dry = await dryRunContentMigrations(pg, (l) => lines.push(l));
      expect(dry).toEqual({ ok: true, ids: ['2026-12-billing-layers'], failures: [] });
      const log = lines.join('\n');
      expect(log).toContain('渠道:搬过去:3');
      expect(log).toContain('模型:搬过去:9');
      expect(log).toContain('不搬:JDO-Image / MiniMax-H3-Image(渠道已停用)');
      expect(log).toContain('不搬:MiniMax / MiniMax-Text-Draft(没配齐价格)');
      expect(log).toContain('模型 doubao-seedance-2-5-260628 ← JDO / doubao-seedance-2-5-260628(video,创作者可选,显示名「Seedance 2.5」)');
      expect(log).toContain('删掉路由 draft.write');
      expect(log).toContain('路由 video.beat 的备用模型不再保留');
      expect(log).toContain('路由 dialogue.voice 不在技能清单里,不再保留');
      expect(log).toContain('技能覆盖 old.skill 不在技能清单里,不再保留');
      expect(log).toContain('技能 work.translate:没有自己的路由,照旧服务启动时的规则用 codex.entity.character.profile.expand 的模型');
      expect(log).toContain('技能 codex.bio:拆分前的整段提示词转成了「背景设定」');
      expect(log).toContain('账本:来自预占:1');
      expect(log).toContain('旧账:1 行,已结算 2.92 元,未定的预占 0.00 元');
      expect(log).toContain('技能 video.beat:默认 doubao-seedance-2-5-260628,顺序 doubao-seedance-2-5-260628 → minimax-hailuo-2-3 → minimax-h3');
      expect(log).toContain('平台开关:强制模式,在途上限 80.00 元;手动发起每日上限 30.00 元(来自旧的平台每日上限)');
      expect(log).toContain('不再使用的旧限额:tier/free daily 5.00 元');
      expect(log).toContain(`不再使用的旧限额:user/${user} monthly 9.00 元(已停用)`);
      expect(log).toContain('加入「内测创作者」的创作者:1');
      expect(await pg`select key from c_ai_models where key not like 'codex-local-%'`).toHaveLength(0);
      expect(await pg`select skill from c_ai_skill_settings`).toHaveLength(0);
      expect(await pg`select id from content_migrations where id = '2026-12-billing-layers'`).toHaveLength(0);

      expect(await runContentMigrations(pg, { open: false })).toEqual({ ran: ['2026-12-billing-layers'] });
      expect(await contentGate(pg)).toEqual({ state: 'sealed', ids: ['2026-12-billing-layers'] });
      expect(await verifyAiModels(pg)).toEqual([]);
      expect(await tableExists(pg, 'c_llm_providers')).toBe(false);
      expect(await tableExists(pg, 'c_llm_models')).toBe(false);

      // 配置:启用的渠道原 id 搬过去,停用的不搬;同一个上游模型在两个渠道上的标识带渠道名
      // 0056 起库里自带「创作者本机」渠道和它的两个 0 价模型(ADR-092),这里只看计费改造搬过来的
      expect(await pg`select id, name, vendor, protocol, currency, enabled, api_key_enc from c_ai_channels where protocol <> 'creator-local' order by created_at`).toEqual([
        { id: ch.minimax, name: 'MiniMax', vendor: 'MiniMax', protocol: 'minimax', currency: 'CNY', enabled: true, api_key_enc: 'enc:MiniMax' },
        { id: ch.jdo, name: 'JDO', vendor: '京东云 AICloud', protocol: 'aicloud', currency: 'CNY', enabled: true, api_key_enc: 'enc:JDO' },
        { id: ch.jdoImageTest, name: 'JDO-Image-Test', vendor: '京东云 AICloud', protocol: 'aicloud', currency: 'CNY', enabled: true, api_key_enc: 'enc:JDO-Image-Test' },
      ]);
      const models = await pg<{ key: string; name: string; channel_id: string; upstream: string; scope: string; note: string | null; cost: string }[]>`
        select key, name, channel_id, upstream, scope, note, cost::text as cost from c_ai_models where key not like 'codex-local-%' order by sort`;
      expect(models.map((r) => [r.key, r.name, r.scope])).toEqual([
        ['minimax-m3-minimax', 'MiniMax-M3', 'creator'],
        ['minimax-hailuo-2-3', 'Hailuo 2.3', 'creator'],
        ['speech-2-6-hd', 'speech-2.6-hd', 'internal'],
        ['image-01', 'image-01', 'offline'],
        ['doubao-seedance-2-5-260628', 'Seedance 2.5', 'creator'],
        ['minimax-h3', 'MiniMax H3', 'creator'],
        ['deepseek-v3-2', 'deepseek-v3.2', 'creator'],
        ['minimax-m3-jdo', 'MiniMax-M3', 'internal'],
        ['minimax-h3-image', 'MiniMax-H3-Image', 'creator'],
      ]);
      const cost = new Map(models.map((r) => [r.key, JSON.parse(r.cost) as unknown]));
      // 毫元 → 微元;文本由每千 token 换成每百万 token
      expect(cost.get('minimax-m3-minimax')).toEqual([{ unit: 'input_mtok', price: 1_000_000 }, { unit: 'output_mtok', price: 8_000_000 }]);
      expect(cost.get('minimax-hailuo-2-3')).toEqual([{ unit: 'clip', tiers: { '6s': 2_000_000, '10s': 4_000_000 } }]);
      expect(cost.get('speech-2-6-hd')).toEqual([{ unit: 'kchar', price: 350_000 }]);
      expect(cost.get('doubao-seedance-2-5-260628')).toEqual([{ unit: 'video_mtok', tiers: { '480p': 49_000_000, '720p': 49_000_000, '1080p': 53_900_000 } }]);
      expect(cost.get('minimax-h3')).toEqual([{ unit: 'second', tiers: { '768P': 500_000, '2K': 800_000 } }]);
      expect(cost.get('minimax-h3-image')).toEqual([{ unit: 'image', price: 170_000 }]);
      expect(models.find((r) => r.key === 'minimax-m3-minimax')!.note).toBe('写得稳');
      expect(models.find((r) => r.key === 'minimax-h3-image')!.channel_id).toBe(ch.jdoImageTest);

      // 路由和提示词覆盖搬进技能设置(第二期),旧表删掉:路由的模型排第一、做默认;有创作者选择器的技能把开放给创作者的同模态模型接在后面;
      // 旧服务启动时补的路由照样补(翻译、向导等跟人物卡扩写);参数等于代码默认的存空;向导不带参数
      expect(await tableExists(pg, 'c_llm_routes')).toBe(false);
      expect(await tableExists(pg, 'c_llm_skills')).toBe(false);
      const skillModels = await pg<{ skill: string; models: string[] }[]>`
        select skill, array_agg(model_key order by position) as models from c_ai_skill_models group by skill order by skill`;
      const m3 = ['minimax-m3-minimax'];
      const prompt = ['deepseek-v3-2', 'minimax-m3-minimax'];
      expect(Object.fromEntries(skillModels.map((r) => [r.skill, r.models]))).toEqual({
        'chapter.recap': m3, 'codex.bio': m3, 'codex.entity.character.profile.expand': m3, 'ending.echoes': m3, 'ending.hint': m3,
        'shot.beat.frame': ['minimax-h3-image'], 'shot.beat.imageprompt': prompt, 'shot.beat.videoprompt': prompt,
        'storyline.backdrop': ['minimax-h3-image'], 'tts.dialogue': ['speech-2-6-hd'],
        'video.beat': ['doubao-seedance-2-5-260628', 'minimax-hailuo-2-3', 'minimax-h3'],
        'wizard.design': m3, 'wizard.polish': m3, 'wizard.story.endings': m3, 'wizard.story.shots': m3,
        'work.codexLabels': m3, 'work.theme': m3, 'work.translate': m3,
        // 设定图和写设定图提示词(ADR-098)也有创作者选择器
        'codex.entity.imageprompt': ['minimax-m3-minimax', 'deepseek-v3-2'], 'codex.entity.character.imageset.generate': ['minimax-h3-image'],
        'codex.entity.scene.imageset.generate': ['minimax-h3-image'], 'codex.entity.item.imageset.generate': ['minimax-h3-image'],
      });
      const settings = new Map((await pg<{ skill: string; default_model: string | null; creator_choice: boolean; max_tokens: number | null; temperature: number | null;
        user_template: string | null; system_background: string | null; system_output: string | null; example_pos: string | null }[]>`
        select skill, default_model, creator_choice, max_tokens, temperature, user_template, system_background, system_output, example_pos from c_ai_skill_settings`)
        .map((r) => [r.skill, r]));
      expect(settings.size).toBe(skillModels.length);
      expect(settings.get('video.beat')).toMatchObject({ default_model: 'doubao-seedance-2-5-260628', creator_choice: true, max_tokens: null });
      expect(settings.get('shot.beat.videoprompt')).toMatchObject({ default_model: 'deepseek-v3-2', max_tokens: 2048, temperature: null });
      expect(settings.get('shot.beat.imageprompt')).toMatchObject({ default_model: 'deepseek-v3-2', max_tokens: 2048 });
      expect(settings.get('codex.entity.character.profile.expand')).toMatchObject({ max_tokens: 2048 });
      expect(settings.get('wizard.polish')).toMatchObject({ default_model: 'minimax-m3-minimax', max_tokens: null, temperature: null });
      expect(settings.get('work.translate')).toMatchObject({ max_tokens: 16000, temperature: null, user_template: '译成英文:{{text}}' });
      expect(settings.get('codex.bio')).toMatchObject({ system_background: '你是老版本的整段提示词。', system_output: '', example_pos: '' });

      // 调用记录与预占:冻结的上下文换成新形状;停用渠道上的那次渠道、模型留空;排队的任务输入换成标识
      const execs = new Map((await pg<{ id: string; channel_id: string | null; model_key: string | null; context: string | null; input: string }[]>`
        select id, channel_id, model_key, context::text as context, input::text as input from c_generation_executions`)
        .map((r) => [r.id, { ...r, context: r.context === null ? null : JSON.parse(r.context) as Record<string, unknown>, input: JSON.parse(r.input) as Record<string, unknown> }]));
      const seedanceCost = cost.get('doubao-seedance-2-5-260628');
      expect(execs.get(runs.video)).toMatchObject({
        channel_id: ch.jdo, model_key: 'doubao-seedance-2-5-260628',
        context: { protocol: 'aicloud', baseUrl: 'https://aicloud.example.test', upstream: 'doubao-seedance-2-5-260628', modelKey: 'doubao-seedance-2-5-260628',
          channelId: ch.jdo, currency: 'CNY', cost: seedanceCost, costVersion: expect.any(String) },
        input: { modelKey: 'doubao-seedance-2-5-260628', resolution: '720p' },
      });
      expect(execs.get(runs.video)!.input).not.toHaveProperty('modelId');
      expect(execs.get(runs.image)).toMatchObject({ channel_id: null, model_key: null, context: { protocol: 'aicloud', cost: [{ unit: 'image', price: 170_000 }] } });
      expect(execs.get(runs.image)!.input).not.toHaveProperty('modelId');
      expect(execs.get(runs.image)!.input).not.toHaveProperty('modelKey');
      expect(execs.get(runs.queued)).toMatchObject({ channel_id: null, model_key: null, context: null, input: { modelKey: 'minimax-hailuo-2-3' } });
      // 预占搬进账本(第三期):状态、金额照搬,技能、模型、渠道取自调用记录,发起人取资产的创建人(没有就是付款人);旧账表删掉
      for (const t of ['c_budget_reservations', 'c_budget_windows', 'c_budget_adjustments', 'c_llm_usage']) expect(await tableExists(pg, t)).toBe(false);
      const ledger = await pg`select call_id, payer_id, initiator_id, project_id, skill, kind, model_key, channel_id, upstream, origin, status,
        estimated_milli, cost_milli, currency, cost_version, settled_at from c_ai_ledger`;
      expect(ledger).toHaveLength(1);
      expect(ledger[0]).toMatchObject({ call_id: runs.video, payer_id: user, initiator_id: user, project_id: project, skill: 'video.beat', kind: 'video',
        model_key: 'doubao-seedance-2-5-260628', channel_id: ch.jdo, upstream: 'doubao-seedance-2-5-260628', origin: 'manual', status: 'settled',
        estimated_milli: '3000', cost_milli: '2920', currency: 'CNY', cost_version: execs.get(runs.video)!.context!.costVersion });
      expect(ledger[0]!.settled_at).not.toBeNull();

      // 第四期:旧限额换成平台保险丝,现有创作者加入新用户默认套餐,旧账补点数(1 点 = 0.01 美元,汇率 7.000),模型出第一版售价,旧表删掉
      for (const t of ['c_llm_budgets', 'c_budget_control']) expect(await tableExists(pg, t)).toBe(false);
      expect((await pg`select typname from pg_type where typname in ('llm_budget_scope', 'llm_budget_period')`)).toHaveLength(0);
      const [control] = await pg`select mode::text as mode, inflight_limit_milli::text as inflight, manual_daily_limit_milli::text as manual,
        assistant_daily_limit_milli::text as assistant from c_ai_control where id = 'global'`;
      expect(control).toEqual({ mode: 'enforce', inflight: '80000', manual: '30000', assistant: '200000' });
      const userPlans = await pg<{ user_id: string; name: string }[]>`select up.user_id, p.name from c_ai_user_plans up join c_ai_plans p on p.id = up.plan_id`;
      expect(userPlans).toEqual([{ user_id: user, name: '内测创作者' }]);
      expect(userPlans.map((r) => r.user_id)).not.toContain(reader);
      expect(await pg`select summary, affected_users from c_ai_config_changes where target = 'user_plan'`).toEqual([
        { summary: '计费改造上线:现有 1 位创作者加入「内测创作者」', affected_users: 1 },
      ]);
      const [points] = await pg`select pool_id, list_mpt::text as list, held_mpt::text as held, charged_mpt::text as charged from c_ai_ledger`;
      // 2920 毫元 → ceil(2920 × 100000 / 7000) = 41715 毫点;预占 3000 毫元 → 42858 毫点
      expect(points).toEqual({ pool_id: null, list: '41715', held: '42858', charged: '41715' });
      expect(await pg`select key from c_ai_models where sale_version = ''`).toHaveLength(0);
      const [priced] = await pg<{ n: number }[]>`select count(distinct model_key)::int as n from c_ai_prices where model_key not like 'codex-local-%'`;
      expect(priced!.n).toBe(models.length);
      expect(await pg`select v1 from casbin_rule where ptype = 'p' and v1 = '/api/creator/tasks/quota'`).toHaveLength(0);

      // 生成任务的溯源:选的模型换成标识(重试按它重新入队),没搬的去掉
      const provenance = new Map((await pg<{ id: string; provenance: string }[]>`select id, provenance::text as provenance from c_assets`)
        .map((r) => [r.id, JSON.parse(r.provenance) as Record<string, unknown>]));
      expect(provenance.get(assets.video)).toMatchObject({ modelKey: 'doubao-seedance-2-5-260628', model: 'doubao-seedance-2-5-260628', beatId: 'b1' });
      expect(provenance.get(assets.queued)).toMatchObject({ modelKey: 'minimax-hailuo-2-3' });
      expect(provenance.get(assets.image)).not.toHaveProperty('modelId');
      expect(provenance.get(assets.image)).not.toHaveProperty('modelKey');

      // 作品:画布板、恢复点、源快照;拍上选的模型没搬时整条 gen 去掉,只剩拍 id 的条目一起去掉
      const expectedBoard = {
        nodes: [
          { id: 'node_b1_first', kind: 'imageAi', owner: { beatId: 'b1', when: 'start' }, modelKey: 'minimax-h3-image' },
          { id: 'node_b2_first', kind: 'imageAi', owner: { beatId: 'b2', when: 'start' } },
        ],
        beats: [
          { beatId: 'b1', first: { node: 'node_b1_first' }, gen: { modelKey: 'doubao-seedance-2-5-260628', resolution: '720p' } },
          { beatId: 'b2', first: { node: 'node_b2_first' } },
          { beatId: 'b3', gen: { modelKey: 'minimax-h3' } },
        ],
      };
      const [shot] = await pg<{ board: string; revision: number; content: string }[]>`select board::text as board, revision, content::text as content from c_shots where project_id = ${project}`;
      // 0058 把节点上出好的图直接用上(版本号加一),恢复点不动
      const usedBoard = { ...expectedBoard, nodes: expectedBoard.nodes.map((n) => (n.id === 'node_b2_first' ? { ...n, picked: { assetId: assets.image } } : n)) };
      expect(JSON.parse(shot!.board)).toEqual(usedBoard);
      expect(shot!.revision).toBe(3);
      expect(Shot.parse(JSON.parse(shot!.content)).id).toBe('s1');
      const [point] = await pg<{ board: string }[]>`select board::text as board from c_shot_restore_points where project_id = ${project}`;
      expect(JSON.parse(point!.board)).toEqual(expectedBoard);
      const [version] = await pg<{ source_snapshot: string }[]>`select source_snapshot::text as source_snapshot from c_project_versions where project_id = ${project}`;
      const snap = JSON.parse(version!.source_snapshot) as { shots: Array<{ board: unknown }>; assets: Array<{ provenance: Record<string, unknown> }> };
      expect(snap.shots[0]!.board).toEqual(expectedBoard);
      expect(snap.assets[0]!.provenance).toMatchObject({ modelKey: 'doubao-seedance-2-5-260628' });
      expect(snap.assets[0]!.provenance).not.toHaveProperty('modelId');
      const [work] = await pg<{ gen_defaults: string }[]>`select gen_defaults::text as gen_defaults from c_projects where id = ${project}`;
      expect(JSON.parse(work!.gen_defaults)).toEqual({ videoModelKey: 'minimax-hailuo-2-3', resolution: '768P' });

      // 搬过去的配置能直接用:排队任务按输入里的标识冻结;不点名的按技能的调用顺序;技能内部的模型只有作为技能默认时才能点名
      const frozen = await drizzle(pg).transaction((tx) => resolveGenerationContext(tx, 'video.beat', 'video', 'minimax-hailuo-2-3'));
      expect(frozen).toMatchObject({ channelId: ch.minimax, modelKey: 'minimax-hailuo-2-3', context: { protocol: 'minimax', upstream: 'MiniMax-Hailuo-2.3' } });
      expect(await drizzle(pg).transaction((tx) => resolveGenerationContext(tx, 'video.beat', 'video'))).toMatchObject({ modelKey: 'doubao-seedance-2-5-260628' });
      expect(await drizzle(pg).transaction((tx) => resolveGenerationContext(tx, 'tts.dialogue', 'audio'))).toMatchObject({ modelKey: 'speech-2-6-hd' });
      await expect(drizzle(pg).transaction((tx) => resolveGenerationContext(tx, 'video.beat', 'video', 'image-01'))).rejects.toThrow();

      expect(await openContentMigrations(pg)).toEqual(['2026-12-billing-layers']);
      expect(await contentGate(pg)).toEqual({ state: 'open' });
      expect(await runContentMigrations(pg, { open: true })).toEqual({ ran: [] });
      // 之后平常的 Deploy 再跑 SQL 迁移:什么都不变
      await migrate(drizzle(pg), { migrationsFolder: MIGRATIONS });
      migratedStructure = await structureOf(pg);
    });
    await withDatabase(undefined, async (pg) => {
      await migrate(drizzle(pg), { migrationsFolder: MIGRATIONS });
      // 全新的空库:0050、0051、0052 在 SQL 迁移里删掉空的旧表和旧列
      expect(await tableExists(pg, 'c_llm_providers')).toBe(false);
      expect(await tableExists(pg, 'c_budget_reservations')).toBe(false);
      expect(await tableExists(pg, 'c_llm_usage')).toBe(false);
      expect(await tableExists(pg, 'c_llm_routes')).toBe(false);
      expect(await tableExists(pg, 'c_llm_skills')).toBe(false);
      await runContentMigrations(pg, { open: true });
      expect(await verifyAiModels(pg)).toEqual([]);
      expect(await structureOf(pg)).toEqual(migratedStructure);
    });
  });
});
