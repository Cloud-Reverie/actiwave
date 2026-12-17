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
 */
import type * as Postgres from "postgres";
import { Shot, withContentIds } from "@actiwave/dsl";
import { convertLegacyShot, isLegacyShot } from "./legacy-shot";

export type MigrationTx = Postgres.TransactionSql;

export interface StepReport {
  /** 规则名 → 命中的条数(只读试转和正式迁移都输出) */
  counts: Record<string, number>;
  /** 读不过、转不了的条目(有一条就整体失败) */
  failures: string[];
}

export const SNAPSHOT_FORMAT_VERSION = 2;

/** 一条分镜内容的转换:旧版结构先转;补 id;严格校验。返回新内容和这次用到的规则 */
export function convertShotDoc(
  raw: unknown,
  slug: string,
  nameOf: ReadonlyMap<string, string>,
): { ok: true; doc: Shot; rules: string[] } | { ok: false; reason: string } {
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
  const parsed = Shot.safeParse(next);
  if (!parsed.success) {
    const at = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(根)"}:${i.message}`).join(";");
    return { ok: false, reason: `读不过校验(${at})` };
  }
  if (parsed.data.id !== slug) return { ok: false, reason: `内容里的 id「${parsed.data.id}」不等于分镜 slug` };
  return { ok: true, doc: parsed.data, rules };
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

  // 1. 分镜
  const shots = await tx<{ id: string; project_id: string; slug: string; doc: string }[]>`
    select id, project_id, slug, ${tx(column)}::text as doc from c_shots order by created_at, id`;
  bump(counts, "分镜总数", shots.length);
  for (const row of shots) {
    const result = convertShotDoc(parseJson(row.doc), row.slug, namesOf(row.project_id));
    if (!result.ok) {
      failures.push(`分镜 ${row.project_id}/${row.slug}:${result.reason}`);
      continue;
    }
    for (const rule of result.rules) bump(counts, `分镜:${rule}`);
    if (!result.rules.length) continue;
    bump(counts, "分镜:写回");
    if (opts.write) {
      await tx`update c_shots set ${tx(column)} = ${jsonText(result.doc)}::text::jsonb, revision = revision + 1 where id = ${row.id}`;
    }
  }

  // 2. 已发布版本的源快照
  const versions = await tx<{ id: string; project_id: string; version: number; source_snapshot: string }[]>`
    select id, project_id, version, source_snapshot::text as source_snapshot from c_project_versions where source_snapshot is not null order by project_id, version`;
  bump(counts, "源快照总数", versions.length);
  for (const v of versions) {
    const snap = parseJson(v.source_snapshot) as { formatVersion?: unknown; shots?: Array<{ slug: string; doc: unknown }> } | null;
    if (!snap || !Array.isArray(snap.shots)) {
      failures.push(`源快照 ${v.project_id} 第 ${v.version} 版:没有分镜列表`);
      continue;
    }
    const nextShots: Array<Record<string, unknown>> = [];
    let ok = true;
    for (const s of snap.shots) {
      const result = convertShotDoc(s.doc, s.slug, namesOf(v.project_id));
      if (!result.ok) {
        failures.push(`源快照 ${v.project_id} 第 ${v.version} 版的分镜 ${s.slug}:${result.reason}`);
        ok = false;
        continue;
      }
      for (const rule of result.rules) bump(counts, `源快照分镜:${rule}`);
      nextShots.push({ ...s, doc: result.doc });
    }
    if (!ok) continue;
    if (snap.formatVersion === SNAPSHOT_FORMAT_VERSION) continue;
    bump(counts, "源快照:格式版本号改成 2 并写回");
    if (opts.write) {
      const next = { ...snap, formatVersion: SNAPSHOT_FORMAT_VERSION, shots: nextShots };
      await tx`update c_project_versions set source_snapshot = ${jsonText(next)}::text::jsonb where id = ${v.id}`;
    }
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

  if (failures.length || !opts.write) return { counts, failures };

  // 4. 存分镜内容的列改名:旧版本的读写语句都带着 doc,放到转过的库上只会被数据库拒绝
  if (column === "doc") {
    await tx`alter table c_shots rename column doc to content`;
    bump(counts, "c_shots.doc 改名为 content");
  }

  // 5. 全量严格校验(读改名后的列)
  failures.push(...(await verifyStoryboardRework(tx)));
  return { counts, failures };
}

/** 全量严格校验:分镜、源快照读得过,发布包里没有视频提示词(迁移收尾和测试共用) */
export async function verifyStoryboardRework(tx: Postgres.Sql | MigrationTx): Promise<string[]> {
  const failures: string[] = [];
  if ((await shotsContentColumn(tx)) !== "content") failures.push("c_shots 存内容的列还叫 doc");
  else {
    for (const row of await tx<{ project_id: string; slug: string; content: string }[]>`select project_id, slug, content::text as content from c_shots`) {
      const parsed = Shot.safeParse(parseJson(row.content));
      if (!parsed.success) failures.push(`校验:分镜 ${row.project_id}/${row.slug} 读不过`);
      else if (parsed.data.id !== row.slug) failures.push(`校验:分镜 ${row.project_id}/${row.slug} 的 id 不等于 slug`);
    }
  }
  for (const v of await tx<{ project_id: string; version: number; source_snapshot: string | null; bundle: string }[]>`
    select project_id, version, source_snapshot::text as source_snapshot, bundle::text as bundle from c_project_versions`) {
    const snap = parseJson(v.source_snapshot) as { formatVersion?: unknown; shots?: Array<{ slug: string; doc: unknown }> } | null;
    if (snap) {
      if (snap.formatVersion !== SNAPSHOT_FORMAT_VERSION) failures.push(`校验:源快照 ${v.project_id} 第 ${v.version} 版的格式版本号不是 ${SNAPSHOT_FORMAT_VERSION}`);
      for (const s of snap.shots ?? []) {
        if (!Shot.safeParse(s.doc).success) failures.push(`校验:源快照 ${v.project_id} 第 ${v.version} 版的分镜 ${s.slug} 读不过`);
      }
    }
    if (stripBundlePrompts(parseJson(v.bundle)).removed) failures.push(`校验:发布包 ${v.project_id} 第 ${v.version} 版还带着视频提示词`);
  }
  return failures;
}
