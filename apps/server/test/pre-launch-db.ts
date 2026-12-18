/**
 * 首批上线之前生产库的样子(ADR-079):按迁移日志迁到 0042,写进旧形状的分镜、首帧图、源快照和发布包。
 * 内容迁移的集成测试和上线切换脚本的测试共用。
 */
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';

export const MIGRATIONS = join(import.meta.dirname, '../../../packages/db/drizzle');
export const JOURNAL = join(MIGRATIONS, 'meta/_journal.json');
/** 首批上线之前生产库的结构:0042 及以前(0043 建完成记录表,0044 是有条件的改名) */
export const PRE_LAUNCH_IDX = 42;

/** 按迁移日志把库迁到 uptoIdx(含) */
export async function migrateUpTo(pg: postgres.Sql, uptoIdx: number): Promise<void> {
  const folder = await mkdtemp(join(tmpdir(), 'aw-pre-launch-'));
  try {
    const journal = JSON.parse(await readFile(JOURNAL, 'utf8'));
    journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= uptoIdx);
    await mkdir(join(folder, 'meta'));
    await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify(journal));
    for (const entry of journal.entries) await copyFile(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
    await migrate(drizzle(pg), { migrationsFolder: folder });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * JSON 列按文本读写:drizzle 的迁移器会把传给它的连接的 json 解析/序列化换成原样透传(migrate.mjs 和测试建库都是这样),
 * 内容迁移按文本走,测试也一样,顺带覆盖「连接被 drizzle 包过」的情况。
 */
export const j = (value: unknown) => JSON.stringify(value);

export const beat = (id: string | undefined, lines: Array<{ id?: string; speaker: string; text: string }>, extra: Record<string, unknown> = {}) => ({
  ...(id ? { id } : {}),
  durationMs: 3000, description: '雾里', shotSize: '中景', cameraMove: '固定', lighting: '', dialogue: lines, sfx: '', ...extra,
});

/** 旧首帧分镜里各拍和首帧图的 id(内容迁移的测试按它们核对画布板) */
export interface PreLaunchFrames { a1: string; a2: string; a3: string; upload: string; video: string }

/**
 * 上线前形状的数据:旧版分镜、缺 id 的分镜、完整的分镜;有旧首帧的分镜(AI 出的两轮首帧、用上传图做首帧的视频、
 * 只写了首帧提示词的拍);一个带 1 版源快照(含首帧图)和视频提示词的发布版本
 */
export async function seedPreLaunch(pg: postgres.Sql, opts: { broken?: boolean } = {}): Promise<{ project: string; frames: PreLaunchFrames }> {
  const user = randomUUID(), project = randomUUID();
  await pg`insert into users (id, username, password_hash, nickname) values (${user}, ${user}, 'not-for-login', 'launch')`;
  await pg`insert into c_projects (id, owner_id, title) values (${project}, ${user}, 'launch')`;
  await pg`insert into c_codex_entities (id, project_id, type, slug, name, doc) values (${randomUUID()}, ${project}, 'character', 'shen_yan', '沈砚', ${j({ id: 'shen_yan', type: 'character', name: '沈砚' })}::text::jsonb)`;
  const legacy = { id: 's_legacy', title: '旧版', characters: ['shen_yan'], beats: [{ kind: 'shot', prompt: '巷口', durationMs: 4000 }, { kind: 'line', character: 'shen_yan', text: '案子不说谎' }] };
  const noIds = { id: 's_noids', intent: '', beats: [beat(undefined, [{ speaker: '旁白', text: '一' }], { videoprompt: { shotPrompt: '雾', motionPrompt: '推', origin: 'ai', edited: true } }), beat('b2', [{ id: 'l1', speaker: '旁白', text: '二' }, { speaker: '沈砚', text: '三' }])], effects: [] };
  const ok = { id: 's_ok', intent: '', beats: [beat('b1', [{ id: 'l1', speaker: '旁白', text: '好' }])], effects: [] };
  const vp = (shotPrompt: string, origin: 'template' | 'ai', edited: boolean) => ({ videoprompt: { shotPrompt, motionPrompt: '推', origin, edited } });
  const withFrames = {
    id: 's_frames', intent: '', effects: [],
    beats: [beat('f1', [], vp('巷口起雾', 'ai', false)), beat('f2', [], vp('模板', 'template', false)), beat('f3', [], vp('只有提示词', 'ai', true)), beat('f4', [])],
  };
  const shots: Array<[string, unknown]> = [['s_legacy', legacy], ['s_noids', noIds], ['s_ok', ok], ['s_frames', withFrames]];
  // 字段类型不对:补 id 也读不过严格校验
  if (opts.broken) shots.push(['s_broken', { id: 's_broken', intent: '', beats: [beat('b1', [], { durationMs: '很长' })], effects: [] }]);
  for (const [slug, doc] of shots) await pg`insert into c_shots (id, project_id, slug, doc) values (${randomUUID()}, ${project}, ${slug}, ${j(doc)}::text::jsonb)`;
  // f1:两张图一轮(没采纳的不算当前首帧)、后来挑中的一张、一张还在生成;f2:最新的已采纳视频用上传的图做首帧
  const frames: PreLaunchFrames = { a1: randomUUID(), a2: randomUUID(), a3: randomUUID(), upload: randomUUID(), video: randomUUID() };
  const asset = (id: string, kind: string, status: string, adopted: boolean, provenance: unknown, minutesAgo: number, extra: { meta?: unknown; source?: string } = {}) => pg`
    insert into c_assets (id, project_id, kind, status, adopted, provenance, meta, source, storage_key, created_at)
    values (${id}, ${project}, ${kind}, ${status}, ${adopted}, ${provenance === null ? null : j(provenance)}::text::jsonb, ${extra.meta === undefined ? null : j(extra.meta)}::text::jsonb, ${extra.source ?? 'ai'}, ${`projects/${project}/${id}`}, now() - make_interval(mins => ${minutesAgo}))`;
  const f1 = { shotId: 's_frames', beatId: 'f1' };
  await asset(frames.a1, 'image', 'ready', false, { ...f1, candidateCount: 2 }, 30);
  await asset(frames.a2, 'image', 'ready', true, { ...f1, candidateCount: 2 }, 30, { meta: { pickedAt: new Date(Date.now() - 20 * 60_000).toISOString() } });
  await asset(frames.a3, 'image', 'pending', false, f1, 1);
  await asset(frames.upload, 'image', 'ready', true, null, 60, { source: 'upload' });
  await asset(frames.video, 'video', 'ready', true, { shotId: 's_frames', beatId: 'f2', firstFrameAssetId: frames.upload }, 10);
  // 配音也带着分镜和拍:不算首帧
  await asset(randomUUID(), 'audio', 'ready', true, { shotId: 's_frames', beatId: 'f4', lineId: 'x' }, 5);
  // 转换后要改编得了:作品字段、一条走到结局的剧情线都齐(副本试跑对每个快照跑改编的检查)
  const snapshot = {
    formatVersion: 1, project: { title: 'launch', premise: '', stylePrompt: '', variables: [] },
    codex: [{ slug: 'shen', type: 'character', name: '沈砚', doc: { id: 'shen', type: 'character', name: '沈砚', profile: '', visual: { prompt: '', slots: [] } } }],
    shots: [{ slug: 's_noids', title: null, doc: noIds, revision: 1 }, { slug: 's_frames', title: null, doc: withFrames, revision: 1 }],
    storylines: [{ slug: 'main', title: '主线', doc: {
      nodes: [{ id: 'n_start', kind: 'start' }, { id: 'n_a', kind: 'shot', shot: 's_noids' }, { id: 'n_end', kind: 'ending', shot: 's_frames' }],
      edges: [{ from: 'n_start', to: 'n_a' }, { from: 'n_a', to: 'n_end' }],
    } }],
    files: [],
    assets: [{ id: frames.a2, kind: 'image', source: 'ai', displayName: null, backend: 'local', provenance: f1 }],
  };
  const bundle = { meta: { title: 'launch' }, shots: { s_noids: { id: 's_noids', beats: [{ id: 'b1', videoprompt: { text: '雾' }, dialogue: [] }] } } };
  await pg`insert into c_project_versions (id, project_id, version, bundle, source_snapshot) values (${randomUUID()}, ${project}, 1, ${j(bundle)}::text::jsonb, ${j(snapshot)}::text::jsonb)`;
  // 改编不了的快照:引用了快照资产清单里没有的图
  if (opts.broken) {
    const stray = { ...snapshot, shots: [{ slug: 's_ok', title: null, doc: { ...(ok as object), beats: [beat('k1', [], { video: { assetId: randomUUID() } })] }, revision: 1 }],
      storylines: [{ slug: 'main', title: '主线', doc: { nodes: [{ id: 'n_start', kind: 'start' }, { id: 'n_end', kind: 'ending', shot: 's_ok' }], edges: [{ from: 'n_start', to: 'n_end' }] } }] };
    await pg`insert into c_project_versions (id, project_id, version, bundle, source_snapshot) values (${randomUUID()}, ${project}, 2, ${j(bundle)}::text::jsonb, ${j(stray)}::text::jsonb)`;
  }
  // 后台对旧 skill 的自定义:一个 skill 用 JSON 同时出两段(第 2B 期拆成两个 skill)
  await pg`insert into c_llm_skills (skill, format, json_field_descs) values ('shot.beat.videoprompt', 'json', ${j({ shotPrompt: '我的出图要求', motionPrompt: '我的视频要求' })}::text::jsonb)
    on conflict (skill) do update set format = excluded.format, json_field_descs = excluded.json_field_descs`;
  return { project, frames };
}

