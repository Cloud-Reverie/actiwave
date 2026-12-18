/**
 * 首批上线的内容迁移「2026-12-storyboard-rework」(分镜改版:前置步骤 + 第 0、1、2A、2B 期,ADR-079)。
 *
 * 只由部署脚本的切换步骤在旧服务停掉之后运行(开发与测试环境由 db:migrate --content 运行),在调用方开的一个事务里:
 * 转换并写回 → 把 c_shots 存内容的列 doc 改名为 content → 全量严格校验;完成记录由调用方在同一个事务里写。
 * 只读试转(write=false)用同一套函数在内存里转换并校验,不写库、不改名。
 *
 * 读旧数据时用这里写明的列名(doc 还在就读 doc),不经过表定义。首批上线之前,各期把自己的步骤加在这里(生产上还没跑过);
 * 现在的步骤(前置):
 *  1. 分镜:ADR-018 之前的旧版分镜转成分镜表行;补拍 id 和台词 id;内容里的 id 必须等于 slug(表上的检查约束)
 *  2. 已发布版本的源快照:同一个转换,快照格式版本号改成 2
 *  3. 已发布的发布包:删掉每拍的视频提示词(播放器不用,新发布的包也不再带)
 * 第 2A 期加上(first-frames.ts):
 *  1. 分镜:旧首帧搬到画布板(首帧口上的 AI 图片节点或文件图片节点),首帧图的溯源补上节点 id
 *  2. 源快照:只给快照里有首帧图的拍建节点并接线,没有图、写了首帧提示词的拍建还没出图的 AI 图片节点;每镜都带 board
 * 第 2B 期加上(prompts.ts):
 *  1. 分镜和源快照:拍上的旧提示词转成新形状(视频提示词写回拍上,首帧提示词交给上面的首帧那一步);
 *     每个转换后的源快照跑改编的检查(checkRemixSource:资产引用、每镜连画布板、整部作品校验),不过算失败
 *  2. 后台对 shot.beat.videoprompt 的自定义:出图那部分搬到新的 shot.beat.imageprompt(它的路由由服务启动时
 *     从 shot.beat.videoprompt 的路由复制,见 LlmService.onModuleInit)
 */
import type * as Postgres from "postgres";
import { Shot, ShotBoard, emptyBoard, withContentIds, type GenPrompt } from "@actiwave/dsl";
import { parseShotDoc } from "@actiwave/canvas-model";
import { convertLegacyShot, isLegacyShot } from "./legacy-shot";
import { buildFirstFrameBoard, type BeatFrameFacts } from "./first-frames";
import { splitBeatPrompts, splitPromptSkillOverride, type SkillOverrideRow } from "./prompts";
import { chooseFrame } from "../modules/assets/frame-wall";
import { checkRemixSource } from "../modules/publishing/remix-source";
import type { PublicationSource } from "@actiwave/db";

export type MigrationTx = Postgres.TransactionSql;

export interface StepReport {
  /** 规则名 → 命中的条数(只读试转和正式迁移都输出) */
  counts: Record<string, number>;
  /** 读不过、转不了的条目(有一条就整体失败) */
  failures: string[];
  /** 给人过目的明细(比如搬过去的模型和它们的标识),只读试转和正式迁移都输出 */
  notes?: string[];
}

export const SNAPSHOT_FORMAT_VERSION = 2;

/**
 * 一条分镜内容的转换:旧版结构先转;补 id;旧提示词转成新形状(首帧提示词交出来给首帧那一步);严格校验。
 * 返回新内容、交出来的首帧提示词和这次用到的规则。writtenAt = 旧提示词的写入时间(分镜的最后修改时间或快照的发布时间)
 */
export function convertShotDoc(
  raw: unknown,
  slug: string,
  nameOf: ReadonlyMap<string, string>,
  writtenAt: string,
): { ok: true; doc: Shot; framePrompts: Map<string, GenPrompt>; rules: string[] } | { ok: false; reason: string } {
  const rules: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "内容不是一个对象" };
  let next: unknown = raw;
  if (!Shot.safeParse(raw).success && isLegacyShot(raw)) {
    next = convertLegacyShot(raw, nameOf);
    rules.push("旧版分镜转成分镜表行(ADR-018 之前)");
  }
  const beats = (next as { beats?: unknown }).beats;
  if (Array.isArray(beats)) {
    if (beats.some((b) => b && typeof b === "object" && !(b as { id?: unknown }).id)) rules.push("补拍 id");
    if (beats.some((b) => b && typeof b === "object" && Array.isArray((b as { dialogue?: unknown }).dialogue)
      && ((b as { dialogue: unknown[] }).dialogue).some((l) => l && typeof l === "object" && !(l as { id?: unknown }).id))) rules.push("补台词 id");
  }
  next = withContentIds(next);
  const prompts = splitBeatPrompts(next, writtenAt);
  next = prompts.next;
  rules.push(...prompts.rules);
  const parsed = Shot.safeParse(next);
  if (!parsed.success) {
    const at = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(根)"}:${i.message}`).join(";");
    return { ok: false, reason: `读不过校验(${at})` };
  }
  if (parsed.data.id !== slug) return { ok: false, reason: `内容里的 id「${parsed.data.id}」不等于分镜 slug` };
  return { ok: true, doc: parsed.data, framePrompts: prompts.framePrompts, rules };
}

/** 发布包里删掉每拍的视频提示词;返回删掉了几处(不改入参) */
export function stripBundlePrompts(bundle: unknown): { bundle: unknown; removed: number } {
  if (!bundle || typeof bundle !== "object") return { bundle, removed: 0 };
  const shots = (bundle as { shots?: unknown }).shots;
  if (!shots || typeof shots !== "object") return { bundle, removed: 0 };
  let removed = 0;
  const nextShots: Record<string, unknown> = {};
  for (const [key, shot] of Object.entries(shots as Record<string, unknown>)) {
    const beats = shot && typeof shot === "object" ? (shot as { beats?: unknown }).beats : undefined;
    if (!Array.isArray(beats)) {
      nextShots[key] = shot;
      continue;
    }
    nextShots[key] = {
      ...(shot as object),
      beats: beats.map((b) => {
        if (!b || typeof b !== "object" || !("videoprompt" in b)) return b;
        removed++;
        const { videoprompt: _videoprompt, ...rest } = b as Record<string, unknown>;
        return rest;
      }),
    };
  }
  return { bundle: removed ? { ...(bundle as object), shots: nextShots } : bundle, removed };
}

const bump = (counts: Record<string, number>, rule: string, n = 1) => {
  counts[rule] = (counts[rule] ?? 0) + n;
};

/**
 * JSON 列一律按文本读写(读 ::text 再 JSON.parse,写 ::text::jsonb):drizzle 包过的 postgres 连接
 * (migrate.mjs、测试建库都会这样)把 json/jsonb 的解析和序列化换成了原样透传,直接读写会拿到字符串、
 * 写进去的对象也不会被序列化(P-131)。按文本走和连接有没有被 drizzle 包过无关;写入用 ::text::jsonb,避开 P-46 的二次编码。
 */
const parseJson = (text: string | null): unknown => (text === null ? null : JSON.parse(text));
const jsonText = (value: unknown): string => JSON.stringify(value);

/** c_shots 存内容的列现在叫什么(改名之前是 doc) */
export async function shotsContentColumn(tx: Postgres.Sql | MigrationTx): Promise<"doc" | "content"> {
  const rows = await tx<{ column_name: string }[]>`
    select column_name from information_schema.columns
    where table_schema = 'public' and table_name = 'c_shots' and column_name in ('doc', 'content')`;
  const names = rows.map((r) => r.column_name);
  if (names.includes("doc") && names.includes("content")) throw new Error("c_shots 同时有 doc 和 content 两列,结构不对,不动手");
  if (names.includes("doc")) return "doc";
  if (names.includes("content")) return "content";
  throw new Error("c_shots 上找不到存内容的列(doc 或 content)");
}

/**
 * 转换(write=true 时写回并改名)。迁移只在旧服务停掉之后跑,没有别的进程写库,不用按版本号条件写入;
 * 每写回一个分镜版本号加一(切换时还开着的旧页面存不进去,会被要求刷新)。updated_at 不动(它是这一镜的最后修改时间)。
 */
export async function migrateStoryboardRework(tx: MigrationTx, opts: { write: boolean }): Promise<StepReport> {
  const counts: Record<string, number> = {};
  const failures: string[] = [];
  const column = await shotsContentColumn(tx);

  const nameRows = await tx<{ project_id: string; slug: string; name: string }[]>`select project_id, slug, name from c_codex_entities`;
  const namesByProject = new Map<string, Map<string, string>>();
  for (const r of nameRows) {
    const m = namesByProject.get(r.project_id) ?? new Map<string, string>();
    m.set(r.slug, r.name);
    namesByProject.set(r.project_id, m);
  }
  const namesOf = (projectId: string) => namesByProject.get(projectId) ?? new Map<string, string>();

  // 首帧图和视频:按溯源归到拍上(新版本出的、已经有节点 id 的不算)
  const frameFacts = await loadFrameFacts(tx);

  // 1. 分镜
  const shots = await tx<{ id: string; project_id: string; slug: string; doc: string; board: string; updated_at: string }[]>`
    select id, project_id, slug, ${tx(column)}::text as doc, board::text as board, ${isoText(tx, "updated_at")} as updated_at from c_shots order by created_at, id`;
  bump(counts, "分镜总数", shots.length);
  for (const row of shots) {
    const result = convertShotDoc(parseJson(row.doc), row.slug, namesOf(row.project_id), row.updated_at);
    if (!result.ok) {
      failures.push(`分镜 ${row.project_id}/${row.slug}:${result.reason}`);
      continue;
    }
    for (const rule of result.rules) bump(counts, `分镜:${rule}`);
    const existing = ShotBoard.safeParse(parseJson(row.board) ?? emptyBoard());
    if (!existing.success) {
      failures.push(`分镜 ${row.project_id}/${row.slug}:画布板读不过`);
      continue;
    }
    const built = buildFirstFrameBoard(result.doc, existing.data, frameFacts.get(`${row.project_id}/${row.slug}`) ?? new Map(), result.framePrompts);
    for (const rule of built.rules) bump(counts, `分镜:${rule}`);
    if (!result.rules.length && !built.rules.length) continue;
    bump(counts, "分镜:写回");
    if (opts.write) {
      await tx`update c_shots set ${tx(column)} = ${jsonText(result.doc)}::text::jsonb, board = ${jsonText(built.board)}::text::jsonb, revision = revision + 1 where id = ${row.id}`;
      for (const [assetId, nodeId] of built.nodeOf) {
        await tx`update c_assets set provenance = provenance || jsonb_build_object('nodeId', ${nodeId}::text) where id = ${assetId}`;
      }
    }
  }

  // 2. 已发布版本的源快照
  const versions = await tx<{ id: string; project_id: string; version: number; source_snapshot: string; published_at: string }[]>`
    select id, project_id, version, source_snapshot::text as source_snapshot, ${isoText(tx, "published_at")} as published_at from c_project_versions where source_snapshot is not null order by project_id, version`;
  bump(counts, "源快照总数", versions.length);
  for (const v of versions) {
    const snap = parseJson(v.source_snapshot) as { formatVersion?: unknown; shots?: Array<{ slug: string; doc: unknown; board?: unknown }>; assets?: unknown } | null;
    if (!snap || !Array.isArray(snap.shots)) {
      failures.push(`源快照 ${v.project_id} 第 ${v.version} 版:没有分镜列表`);
      continue;
    }
    const snapFacts = snapshotFrameFacts(snap.assets);
    const nextShots: Array<Record<string, unknown>> = [];
    let ok = true;
    // 转换是幂等的:已经是新形状、每镜都带画布板、格式版本号对的快照不写回
    let changed = snap.formatVersion !== SNAPSHOT_FORMAT_VERSION;
    for (const s of snap.shots) {
      const result = convertShotDoc(s.doc, s.slug, namesOf(v.project_id), v.published_at);
      if (!result.ok) {
        failures.push(`源快照 ${v.project_id} 第 ${v.version} 版的分镜 ${s.slug}:${result.reason}`);
        ok = false;
        continue;
      }
      for (const rule of result.rules) bump(counts, `源快照分镜:${rule}`);
      // 快照里只有发布包里出现过的首帧图:只给有图的拍建节点并接线;没有上传图的线索
      const built = s.board !== undefined
        ? { board: s.board, rules: [] as string[] }
        : buildFirstFrameBoard(result.doc, emptyBoard(), snapFacts.get(s.slug) ?? new Map(), result.framePrompts);
      for (const rule of built.rules) bump(counts, `源快照分镜:${rule}`);
      if (result.rules.length || s.board === undefined) changed = true;
      nextShots.push({ ...s, doc: result.doc, board: built.board });
    }
    if (!ok) continue;
    const next = { ...snap, formatVersion: SNAPSHOT_FORMAT_VERSION, shots: nextShots };
    // 转换后的快照要改编得了(只读试转和正式迁移都查,读不过的必须为零)
    const remix = remixCheckOf(next);
    if (remix) {
      failures.push(`源快照 ${v.project_id} 第 ${v.version} 版:转换后改编检查不过(${remix})`);
      continue;
    }
    bump(counts, "源快照:转换后改编检查通过");
    if (!changed) continue;
    bump(counts, "源快照:格式版本号改成 2、每镜带画布板并写回");
    if (opts.write) await tx`update c_project_versions set source_snapshot = ${jsonText(next)}::text::jsonb where id = ${v.id}`;
  }

  // 3. 已发布的发布包
  const bundles = await tx<{ id: string; bundle: string }[]>`select id, bundle::text as bundle from c_project_versions order by id`;
  bump(counts, "发布包总数", bundles.length);
  for (const b of bundles) {
    const stripped = stripBundlePrompts(parseJson(b.bundle));
    if (!stripped.removed) continue;
    bump(counts, "发布包:删掉拍上的视频提示词", stripped.removed);
    bump(counts, "发布包:写回");
    if (opts.write) await tx`update c_project_versions set bundle = ${jsonText(stripped.bundle)}::text::jsonb where id = ${b.id}`;
  }

  // 4. 后台对 shot.beat.videoprompt 的自定义:出图那部分搬到新 skill
  //    (c_llm_skills 在计费改造第二期并进 c_ai_skill_settings;全新的库建好时就没有这张表,没有就跳过)
  const [table] = await tx<{ present: boolean }[]>`select to_regclass('public.c_llm_skills') is not null as present`;
  const skillRows = !table?.present ? [] : await tx<Array<Omit<SkillOverrideRow, "json_field_descs"> & { json_field_descs: string | null }>>`
    select skill, system_prompt, system_output, user_template, format, json_field_descs::text as json_field_descs, example_pos, example_neg
    from c_llm_skills where skill in ('shot.beat.videoprompt', 'shot.beat.imageprompt')`;
  const videoRow = skillRows.find((r) => r.skill === "shot.beat.videoprompt");
  if (videoRow) {
    const split = splitPromptSkillOverride(
      { ...videoRow, json_field_descs: parseJson(videoRow.json_field_descs) as Record<string, string> | null },
      skillRows.some((r) => r.skill === "shot.beat.imageprompt"),
    );
    for (const rule of split?.rules ?? []) bump(counts, `skill 自定义:${rule}`);
    if (split && opts.write) {
      const v = split.video;
      await tx`update c_llm_skills set system_prompt = ${v.system_prompt}, system_output = ${v.system_output}, user_template = ${v.user_template},
        format = ${v.format}, json_field_descs = ${v.json_field_descs === null ? null : jsonText(v.json_field_descs)}::text::jsonb,
        example_pos = ${v.example_pos}, example_neg = ${v.example_neg}, updated_at = now() where skill = 'shot.beat.videoprompt'`;
      if (split.image) await tx`insert into c_llm_skills (skill, system_output) values (${split.image.skill}, ${split.image.system_output})`;
    }
  }

  if (failures.length || !opts.write) return { counts, failures };

  // 5. 存分镜内容的列改名:旧版本的读写语句都带着 doc,放到转过的库上只会被数据库拒绝
  if (column === "doc") {
    await tx`alter table c_shots rename column doc to content`;
    bump(counts, "c_shots.doc 改名为 content");
  }

  // 6. 全量严格校验(读改名后的列)
  failures.push(...(await verifyStoryboardRework(tx)));
  return { counts, failures };
}

/** 源快照能不能改编(改编用的同一个检查;资产 id 不换):不过返回原因 */
function remixCheckOf(snapshot: object): string | undefined {
  const source = snapshot as PublicationSource;
  const assets = new Map((Array.isArray(source.assets) ? source.assets : []).map((a) => [a.id, a.id]));
  try {
    const r = checkRemixSource(source, assets);
    return r.ok ? undefined : r.reason;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** 全量严格校验:分镜、源快照读得过并且改编得了,发布包里没有视频提示词(迁移收尾和测试共用) */
export async function verifyStoryboardRework(tx: Postgres.Sql | MigrationTx): Promise<string[]> {
  const failures: string[] = [];
  if ((await shotsContentColumn(tx)) !== "content") failures.push("c_shots 存内容的列还叫 doc");
  else {
    for (const row of await tx<{ project_id: string; slug: string; content: string; board: string }[]>`select project_id, slug, content::text as content, board::text as board from c_shots`) {
      const parsed = parseShotDoc({ ...(parseJson(row.content) as object), board: parseJson(row.board) });
      if (!parsed.success) failures.push(`校验:分镜 ${row.project_id}/${row.slug} 读不过(${parsed.path})`);
      else if (parsed.data.id !== row.slug) failures.push(`校验:分镜 ${row.project_id}/${row.slug} 的 id 不等于 slug`);
    }
  }
  for (const v of await tx<{ project_id: string; version: number; source_snapshot: string | null; bundle: string }[]>`
    select project_id, version, source_snapshot::text as source_snapshot, bundle::text as bundle from c_project_versions`) {
    const snap = parseJson(v.source_snapshot) as { formatVersion?: unknown; shots?: Array<{ slug: string; doc: unknown; board?: unknown }> } | null;
    if (snap) {
      if (snap.formatVersion !== SNAPSHOT_FORMAT_VERSION) failures.push(`校验:源快照 ${v.project_id} 第 ${v.version} 版的格式版本号不是 ${SNAPSHOT_FORMAT_VERSION}`);
      let readable = true;
      for (const s of snap.shots ?? []) {
        if (s.board === undefined) failures.push(`校验:源快照 ${v.project_id} 第 ${v.version} 版的分镜 ${s.slug} 没有画布板`);
        else if (!parseShotDoc({ ...(s.doc as object), board: s.board }).success) failures.push(`校验:源快照 ${v.project_id} 第 ${v.version} 版的分镜 ${s.slug} 读不过`);
        else continue;
        readable = false;
      }
      const remix = readable ? remixCheckOf(snap) : undefined;
      if (remix) failures.push(`校验:源快照 ${v.project_id} 第 ${v.version} 版改编检查不过(${remix})`);
    }
    if (stripBundlePrompts(parseJson(v.bundle)).removed) failures.push(`校验:发布包 ${v.project_id} 第 ${v.version} 版还带着视频提示词`);
  }
  return failures;
}

/**
 * 分镜里各拍的首帧事实(按「项目/分镜 slug」→ 拍 id):按溯源归到拍上的首帧图(各轮候选,含还在生成的;
 * 新版本出的、已经带节点 id 的不算)、当前首帧(旧首帧墙的规则),以及最新一条已采纳视频用的首帧
 * 不是这一拍 AI 出的图时(上传或素材库的图;这张图要还在、是图片、不是新版本某个节点出的图)
 */
async function loadFrameFacts(tx: Postgres.Sql | MigrationTx): Promise<Map<string, Map<string, BeatFrameFacts>>> {
  const rows = await tx<{ id: string; project_id: string; kind: string; status: string; adopted: boolean; provenance: string; meta: string | null; created_at: string }[]>`
    select id, project_id, kind::text as kind, status::text as status, adopted, provenance::text as provenance, meta::text as meta, ${isoText(tx, "created_at")} as created_at
    from c_assets where kind in ('image', 'video') and provenance ? 'shotId' and provenance ? 'beatId' order by created_at desc, id`;
  type Row = { id: string; kind: string; status: string; adopted: boolean; provenance: Record<string, unknown>; meta: unknown; createdAt: Date };
  const byBeat = new Map<string, { project: string; shot: string; beat: string; images: Row[]; video?: Row }>();
  for (const r of rows) {
    const p = (parseJson(r.provenance) ?? {}) as Record<string, unknown>;
    if (typeof p.shotId !== "string" || typeof p.beatId !== "string" || p.nodeId !== undefined) continue;
    const key = `${r.project_id}/${p.shotId}/${p.beatId}`;
    const slot = byBeat.get(key) ?? { project: r.project_id, shot: p.shotId, beat: p.beatId, images: [] };
    const row: Row = { id: r.id, kind: r.kind, status: r.status, adopted: r.adopted, provenance: p, meta: parseJson(r.meta), createdAt: new Date(r.created_at) };
    if (r.kind === "image") slot.images.push(row);
    else if (!slot.video && r.adopted) slot.video = row;
    byBeat.set(key, slot);
  }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const firstIds = [...new Set([...byBeat.values()].flatMap((s) => {
    const first = s.video?.provenance.firstFrameAssetId;
    return typeof first === "string" && uuid.test(first) ? [first] : [];
  }))];
  const images = firstIds.length
    ? new Map((await tx<{ id: string; project_id: string }[]>`select id, project_id from c_assets where kind = 'image' and id = any(${firstIds}::uuid[]) and not coalesce(provenance ? 'nodeId', false)`).map((r) => [r.id, r.project_id]))
    : new Map<string, string>();
  const out = new Map<string, Map<string, BeatFrameFacts>>();
  for (const s of byBeat.values()) {
    const first = s.video?.provenance.firstFrameAssetId;
    const uploaded = typeof first === "string" && images.get(first) === s.project && !s.images.some((i) => i.id === first) ? first : undefined;
    if (!s.images.length && !uploaded) continue;
    const current = chooseFrame(s.images)?.id;
    const facts: BeatFrameFacts = { frames: s.images.map((i) => i.id), ...(current ? { current } : {}), ...(uploaded ? { uploaded } : {}) };
    const key = `${s.project}/${s.shot}`;
    const m = out.get(key) ?? new Map<string, BeatFrameFacts>();
    m.set(s.beat, facts);
    out.set(key, m);
  }
  return out;
}

/** 源快照里的首帧图(按分镜 slug → 拍 id):发布时收进来的、溯源记着分镜和拍的图片 */
function snapshotFrameFacts(assets: unknown): Map<string, Map<string, BeatFrameFacts>> {
  const out = new Map<string, Map<string, BeatFrameFacts>>();
  for (const a of Array.isArray(assets) ? assets : []) {
    const p = (a as { provenance?: { shotId?: unknown; beatId?: unknown } } | null)?.provenance;
    const id = (a as { id?: unknown }).id;
    if ((a as { kind?: unknown }).kind !== "image" || typeof id !== "string" || typeof p?.shotId !== "string" || typeof p.beatId !== "string") continue;
    const m = out.get(p.shotId) ?? new Map<string, BeatFrameFacts>();
    // 同一拍只会有一张(发布时的当前首帧);万一有多张,取第一张
    if (!m.has(p.beatId)) m.set(p.beatId, { frames: [id], current: id });
    out.set(p.shotId, m);
  }
  return out;
}

/**
 * 时间列按 ISO 文本读(毫秒、UTC):drizzle 的迁移器把连接上时间类型的解析换成原样透传(见 pre-launch-db.ts 的说明),
 * 按文本读,经不经 drizzle 都一样
 */
function isoText(tx: Postgres.Sql | MigrationTx, column: string) {
  return tx.unsafe(`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);
}
