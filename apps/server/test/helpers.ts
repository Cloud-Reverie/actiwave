import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { Beat, withContentIds } from "@actiwave/dsl";
import { jsonEqual } from "@actiwave/canvas-model";
import { assertTestDatabase } from "./database-safety";

/** 每个测试文件开始前清空业务数据(用户级联 user_roles 与内容域 c_*);角色保留 */
export async function truncateUsers(): Promise<void> {
  assertTestDatabase(process.env.DATABASE_URL);
  const client = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  await client`TRUNCATE TABLE users, c_projects, c_ai_ledger, c_ai_usage_daily, c_ai_fuse_trips CASCADE`;
  await client.end();
}

let counter = 0;

/** 唯一用户名,避免测试间冲突 */
export function uniqueUsername(prefix = "tester"): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}_${counter}`;
}

/** 旧回归夹具模拟「刚读取后编辑」的客户端;并发/缺版本协议测试直接使用 app.inject。 */
export async function freshEditRequest(app: { inject: (input: any) => Promise<any> }, input: any): Promise<any> {
  const method = String(input.method).toUpperCase(), path = String(input.url).split('?')[0];
  if (method === 'POST' && path.endsWith('/publish')) return { ...input, payload: { idempotencyKey: randomUUID(), ...input.payload } };
  if (method === 'POST' && path.startsWith('/api/works/') && path.endsWith('/remix')) return { ...input, payload: { sourceVersion: 1, ...input.payload } };
  if (!path.startsWith('/api/creator/projects/') || !['PATCH', 'PUT'].includes(method) || path.endsWith('/graph') || path.endsWith('/layout')) return input;
  const project = path.match(/^\/api\/creator\/projects\/[^/]+/)![0];
  let revision = 1;
  const codex = path.match(/\/codex\/([^/]+)/);
  const shot = path.match(/\/shots\/([^/]+)/);
  if (codex) { const r = await app.inject({ method: 'GET', url: `${project}/codex`, headers: input.headers }); revision = r.json().entities?.find((e: any) => e.slug === codex[1])?.revision ?? 1; }
  else { const r = await app.inject({ method: 'GET', url: shot ? `${project}/shots/${shot[1]}` : project, headers: input.headers }); revision = r.json().revision ?? 1; }
  if (path.endsWith('/selection')) return { ...input, payload: { selection: input.payload, baseRevision: revision } };
  if (path.includes('/storylines/')) return input;
  return { ...input, payload: { baseRevision: revision, ...input.payload } };
}

type Inject = { inject: (input: any) => Promise<any> };
type Obj = Record<string, any>;
type ShotWrite = { url: string; headers: Record<string, string>; payload: Obj };

const SHOT_FIELDS = ["title", "intent", "summary", "chapter", "effects", "echoes", "bgm"] as const;
const ENDING_FIELDS = ["tone", "hint", "hintShot", "recap"] as const;

/**
 * 测试造数据:把分镜改成 payload 写的样子。第 2B 期删了整镜保存接口,写分镜只走操作接口(ADR-080),
 * 这里把「这些字段改成这样」换成一批带旧值的操作,和网页编辑时发的是同一种:
 * - title / intent / summary / chapter / effects / echoes / bgm 各一个 set;ending 按子字段 set;null、空串、空回响 = 去掉;
 * - beats 按 id 对齐:新的加(没 id 的拍和台词补 id),还在的逐字段 set,顺序不对的 move,不在了的最后删;台词同样按 id 对齐;
 * - choices 整个换:旧卡先删(在拍的改动之前,锚点才不挡删拍),新卡在拍改完之后加。
 * url 是分镜地址(/api/creator/projects/{id}/shots/{slug})。
 */
export async function shotOpsFor(app: Inject, input: ShotWrite): Promise<{ batchId: string; ops: Obj[] }> {
  const got = await app.inject({ method: "GET", url: input.url, headers: input.headers });
  if (got.statusCode !== 200) throw new Error(`读分镜失败 ${got.statusCode}:${got.body}`);
  const shot = got.json().shot as Obj;
  const p = input.payload;
  const ops: Obj[] = [];
  const set = (target: Obj, field: string, old: unknown, value: unknown) => {
    if (!jsonEqual(old, value)) ops.push({ op: "set", target, field, old, value });
  };
  for (const field of SHOT_FIELDS) {
    if (!(field in p)) continue;
    const v = p[field];
    const absent = v === null || ((field === "summary" || field === "chapter") && v === "") || (field === "echoes" && Array.isArray(v) && v.length === 0);
    set({ kind: "shot" }, field, shot[field], absent ? undefined : v);
  }
  if ("ending" in p) {
    for (const sub of ENDING_FIELDS) {
      const v = p.ending?.[sub];
      set({ kind: "shot" }, `ending.${sub}`, shot.ending?.[sub], v === "" ? undefined : v);
    }
  }
  if ("choices" in p) {
    for (const c of [...(shot.choices ?? [])].reverse()) ops.push({ op: "delete", list: { kind: "choices" }, id: c.id, old: c, after: null });
  }
  if ("beats" in p) {
    // 补齐缺省值再比(库里存的是补齐后的样子);形状不对的原样发出去,让服务端按 shape 拒
    const next = (withContentIds({ beats: p.beats }).beats as Obj[]).map((b) => { const r = Beat.safeParse(b); return (r.success ? r.data : b) as Obj; });
    syncList(ops, { kind: "beats" }, shot.beats, next, (b) => ({ kind: "beat", beat: b.id }), (old, now) =>
      syncList(ops, { kind: "lines", beat: now.id }, old.dialogue ?? [], now.dialogue ?? [], (l) => ({ kind: "line", beat: now.id, line: l.id })),
    "dialogue");
  }
  if ("choices" in p) {
    let after: string | null = null;
    for (const c of p.choices ?? []) {
      ops.push({ op: "insert", list: { kind: "choices" }, item: c, after });
      after = c.id;
    }
  }
  return { batchId: randomUUID(), ops };
}

/**
 * 按 id 把列表 cur 对齐成 next:先加新的、调顺序、逐字段 set(列表字段 childKey 交给 children),最后删不要的
 * (先删会让「至少一拍」的整镜校验拒掉中间状态)
 */
function syncList(ops: Obj[], list: Obj, cur: Obj[], next: Obj[], target: (item: Obj) => Obj, children?: (old: Obj, now: Obj) => void, childKey?: string): void {
  const live = cur.map((i) => i.id as string);
  const prevOf = (id: string) => { const at = live.indexOf(id); return at > 0 ? live[at - 1]! : null; };
  const place = (id: string, after: string | null) => live.splice(after === null ? 0 : live.indexOf(after) + 1, 0, id);
  const byId = new Map(cur.map((i) => [i.id as string, i]));
  let after: string | null = null;
  for (const item of next) {
    const old = byId.get(item.id);
    if (!old) {
      ops.push({ op: "insert", list, item, after });
      place(item.id, after);
    } else {
      const oldAfter = prevOf(item.id);
      if (oldAfter !== after) {
        ops.push({ op: "move", list, id: item.id, after, oldAfter });
        live.splice(live.indexOf(item.id), 1);
        place(item.id, after);
      }
      for (const field of new Set([...Object.keys(old), ...Object.keys(item)])) {
        if (field === "id" || field === childKey || jsonEqual(old[field], item[field])) continue;
        ops.push({ op: "set", target: target(item), field, old: old[field], value: item[field] });
      }
      children?.(old, item);
    }
    after = item.id;
  }
  const keep = new Set(next.map((i) => i.id));
  for (const item of cur) {
    if (keep.has(item.id)) continue;
    ops.push({ op: "delete", list, id: item.id, old: item, after: prevOf(item.id) });
    live.splice(live.indexOf(item.id), 1);
  }
}

/**
 * 测试造数据:按 shotOpsFor 换成操作发出去,返回操作接口的回包。
 * 默认每个操作都得应用上,不然直接抛错(造数据就该成功);要看被拒的情形传 { strict: false },自己读 outcomes。
 * 没有要改的(已经是这个样子)时不发请求,返回读分镜的回包。
 */
export async function saveShot(app: Inject, input: ShotWrite, opts: { strict?: boolean } = {}): Promise<any> {
  const body = await shotOpsFor(app, input);
  if (body.ops.length === 0) return app.inject({ method: "GET", url: input.url, headers: input.headers });
  const res = await app.inject({ method: "POST", url: `${input.url}/ops`, headers: input.headers, payload: body });
  if (res.statusCode === 200 && opts.strict !== false) {
    const outcomes = res.json().outcomes as Obj[];
    const bad = outcomes.flatMap((o, i) => (o.status === "applied" ? [] : [{ outcome: o, op: body.ops[i] }]));
    if (bad.length > 0) throw new Error(`造数据的操作没有全部应用:${JSON.stringify(bad)}`);
  }
  return res;
}

/** 操作回包里没应用的结局(被拒 / 冲突) */
export function opsProblems(res: { json: () => any }): Obj[] {
  return (res.json().outcomes as Obj[]).filter((o) => o.status !== "applied");
}
