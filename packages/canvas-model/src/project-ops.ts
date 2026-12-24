/**
 * 作品信息的操作与重放(ADR-087,和分镜的操作同一套写法,见 ops.ts):作品标题、简介、世界设定、画风、旁白音色、章节名与题记、章节结算、变量说明。
 * - 带旧值:重放时现在的值和旧值对得上才应用,对不上就是冲突,带上现在的值;同一个字段两边都改了才算冲突。
 * - 章节按 id 认,变量按 (实体, 变量名) 认,不按「第几个」定位。
 * - 逆操作就是旧值和新值对调;小秘书的撤销和应用走同一个重放。
 * - 全部纯函数,不改入参。落库由服务端按这里算出的结果整份写回作品行(沿用作品行的版本号)。
 * - 增删(ADR-088):章节和变量是有顺序的列表,加记「排在谁后面」,删带上整项;章节按 id 认,变量按「实体.变量名」认。
 *   有没有地方还在用要删的章节或变量(分镜归属、条件、效果),这里看不到,由调用方在整部作品上查。
 */
import { z } from "zod";
import { Chapter, ChapterRecap, MAX_CHAPTERS, VariableDecl } from "@actiwave/dsl";
import { cloneJson, jsonEqual, type Json } from "./json";
import type { OpOutcome, RejectRule } from "./ops";

const Id = z.string().min(1).max(200);

export const ProjectTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("project") }).strict(),
  z.object({ kind: z.literal("chapter"), chapter: Id }).strict(),
  z.object({ kind: z.literal("variable"), key: Id, entity: Id.optional() }).strict(),
]);
export type ProjectTarget = z.infer<typeof ProjectTarget>;

/** 有顺序、能增删的列表:章节、变量 */
export const PROJECT_LISTS = ["chapters", "variables"] as const;
export type ProjectList = (typeof PROJECT_LISTS)[number];

const Item = z.record(z.string(), z.unknown());
/** 排在哪一项后面(章节 id、变量的「实体.变量名」);null = 排第一 */
const After = z.string().min(1).max(200).nullable();

/** set 的 old / value 缺省 = 没有这个字段(简介、题记、变量说明可以没有);delete 带上被删的整项,逆操作据此加回 */
export const ProjectOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("set"), target: ProjectTarget, field: z.string().min(1).max(64), old: z.unknown().optional(), value: z.unknown().optional() }).strict(),
  z.object({ op: z.literal("insert"), list: z.enum(PROJECT_LISTS), item: Item, after: After }).strict(),
  z.object({ op: z.literal("delete"), list: z.enum(PROJECT_LISTS), old: Item, after: After }).strict(),
]);
export type ProjectOp = z.infer<typeof ProjectOp>;

/** 列表项的认法:章节按 id,变量按「实体.变量名」(全局变量就是变量名) */
export function projectItemKey(list: ProjectList, item: Record<string, unknown>): string {
  if (list === "chapters") return String(item.id ?? "");
  return item.entity ? `${String(item.entity)}.${String(item.key ?? "")}` : String(item.key ?? "");
}

/** 一项排在谁后面(拼删除操作时取 after 用) */
export function projectItemAfter(doc: ProjectInfoDoc, list: ProjectList, key: string): string | null {
  const items = (doc[list] ?? []) as unknown as Record<string, unknown>[];
  const i = items.findIndex((x) => projectItemKey(list, x) === key);
  return i > 0 ? projectItemKey(list, items[i - 1]!) : null;
}

const ITEM_SCHEMA = { chapters: Chapter, variables: VariableDecl } as const;
const LIST_LABEL: Record<ProjectList, string> = { chapters: "章节", variables: "变量" };

/** 作品信息里能经操作改的部分(作品行上的这几列) */
export interface ProjectInfoDoc {
  title: string;
  synopsis?: string;
  premise: string;
  stylePrompt: string;
  /** 旁白音色 id(ADR-058);没设就没有这个字段 */
  narratorVoice?: string;
  chapters?: Chapter[];
  variables: VariableDecl[];
}

export interface ProjectFieldSpec {
  field: string;
  label: string;
  /** 新值的形状:缺省(undefined)表示去掉这个字段,只有 optional 的字段允许;章节结算是对象,其余是文字 */
  value: z.ZodType<unknown>;
  optional: boolean;
}

export const PROJECT_FIELDS: Record<ProjectTarget["kind"], readonly ProjectFieldSpec[]> = {
  project: [
    { field: "title", label: "作品标题", value: z.string().trim().min(1, "作品标题不能为空").max(100, "作品标题最多 100 字"), optional: false },
    { field: "synopsis", label: "作品简介", value: z.string().max(2000, "作品简介最多 2000 字"), optional: true },
    { field: "premise", label: "世界设定", value: z.string().max(20_000, "世界设定最多 20000 字"), optional: false },
    { field: "stylePrompt", label: "画风", value: z.string().max(2000, "画风最多 2000 字"), optional: false },
    { field: "narratorVoice", label: "旁白音色", value: z.string().min(1).max(200, "旁白音色不对"), optional: true },
  ],
  chapter: [
    { field: "title", label: "章节名", value: z.string().trim().min(1, "章节名不能为空").max(40, "章节名最多 40 字"), optional: false },
    { field: "epigraph", label: "章节题记", value: z.string().max(120, "章节题记最多 120 字"), optional: true },
    // 章节结算(ADR-064 D8)整份替换:小秘书的 skill_draft 起草后暂存(ADR-088)
    { field: "recap", label: "章节结算", value: ChapterRecap, optional: true },
  ],
  variable: [
    { field: "description", label: "变量说明", value: z.string().max(500, "变量说明最多 500 字"), optional: true },
  ],
};

export function projectFieldSpec(kind: ProjectTarget["kind"], field: string): ProjectFieldSpec | undefined {
  return PROJECT_FIELDS[kind].find((f) => f.field === field);
}

type Obj = Record<string, unknown>;

function sameVar(v: VariableDecl, t: Extract<ProjectTarget, { kind: "variable" }>): boolean {
  return v.key === t.key && (v.entity ?? undefined) === (t.entity ?? undefined);
}

function targetOf(doc: ProjectInfoDoc, t: ProjectTarget): Obj | undefined {
  switch (t.kind) {
    case "project": return doc as unknown as Obj;
    case "chapter": return doc.chapters?.find((c) => c.id === t.chapter) as Obj | undefined;
    case "variable": return doc.variables.find((v) => sameVar(v, t)) as Obj | undefined;
  }
}

const TARGET_LABEL: Record<ProjectTarget["kind"], string> = { project: "作品", chapter: "这一章", variable: "这个变量" };

function rejected(rule: RejectRule, message: string): OpOutcome {
  return { status: "rejected", rule, message };
}

/** 读出操作指向的字段现在的值(拼操作时取旧值用;目标不在了返回 undefined) */
export function readProjectField(doc: ProjectInfoDoc, t: ProjectTarget, field: string): unknown {
  return targetOf(doc, t)?.[field];
}

function applyListOp(doc: ProjectInfoDoc, op: Exclude<ProjectOp, { op: "set" }>): { doc: ProjectInfoDoc; outcome: OpOutcome } {
  const label = LIST_LABEL[op.list];
  const items = (doc[op.list] ?? []) as unknown as Obj[];
  const item = op.op === "insert" ? op.item : op.old;
  const key = projectItemKey(op.list, item);
  const existing = items.find((x) => projectItemKey(op.list, x) === key);
  if (op.op === "delete") {
    if (!existing) return { doc, outcome: { status: "applied" } }; // 别处已经删了,目的已经达到
    const old = ITEM_SCHEMA[op.list].safeParse(op.old);
    if (!jsonEqual(existing, old.success ? old.data : op.old)) return { doc, outcome: { status: "conflict", current: cloneJson(existing) as Json } };
    const next = cloneJson(doc);
    const list = next[op.list] as unknown as Obj[];
    list.splice(list.findIndex((x) => projectItemKey(op.list, x) === key), 1);
    if (op.list === "chapters" && list.length === 0) delete next.chapters;
    return { doc: next, outcome: { status: "applied" } };
  }
  const parsed = ITEM_SCHEMA[op.list].safeParse(op.item);
  if (!parsed.success) return { doc, outcome: rejected("shape", `新加的${label}不对:${parsed.error.issues[0]?.message ?? "形状不对"}`) };
  if (existing) return { doc, outcome: jsonEqual(existing, parsed.data) ? { status: "applied" } : rejected("duplicate-id", `${label}「${key}」已经有了`) };
  if (op.list === "chapters" && items.length >= MAX_CHAPTERS) return { doc, outcome: rejected("shape", `章节最多 ${MAX_CHAPTERS} 个`) };
  const next = cloneJson(doc);
  const list = (next[op.list] ?? []) as unknown as Obj[];
  const at = op.after === null ? 0 : list.findIndex((x) => projectItemKey(op.list, x) === op.after) + 1;
  list.splice(op.after !== null && at === 0 ? list.length : at, 0, cloneJson(parsed.data) as Obj);
  (next as unknown as Obj)[op.list] = list;
  return { doc: next, outcome: { status: "applied" } };
}

/** 执行一个操作:返回新的内容(没改动时是同一个对象)和这个操作的结局 */
export function applyProjectOp(doc: ProjectInfoDoc, op: ProjectOp): { doc: ProjectInfoDoc; outcome: OpOutcome } {
  if (op.op !== "set") return applyListOp(doc, op);
  const spec = projectFieldSpec(op.target.kind, op.field);
  if (!spec) return { doc, outcome: rejected("field", `「${op.field}」不是能改的字段`) };
  const found = targetOf(doc, op.target);
  if (!found) return { doc, outcome: rejected("target-missing", `${TARGET_LABEL[op.target.kind]}已经不在了`) };
  const current = found[op.field];
  if (jsonEqual(current, op.value)) return { doc, outcome: { status: "applied" } };
  if (!jsonEqual(current, op.old)) return { doc, outcome: { status: "conflict", ...(current === undefined ? {} : { current: cloneJson(current) as Json }) } };
  if (op.value === undefined) {
    if (!spec.optional) return { doc, outcome: rejected("shape", `${spec.label}不能去掉`) };
  } else {
    const parsed = spec.value.safeParse(op.value);
    if (!parsed.success) return { doc, outcome: rejected("shape", parsed.error.issues[0]?.message ?? `${spec.label}的值不对`) };
  }
  const next = cloneJson(doc);
  const target = targetOf(next, op.target)!;
  if (op.value === undefined) delete target[op.field];
  else target[op.field] = op.value;
  return { doc: next, outcome: { status: "applied" } };
}

/** 在最新内容上按顺序重放一串操作:冲突和被拒绝的跳过,其余照常应用 */
export function replayProjectOps(doc: ProjectInfoDoc, ops: readonly ProjectOp[]): { doc: ProjectInfoDoc; outcomes: OpOutcome[]; changed: boolean } {
  let current = doc;
  const outcomes: OpOutcome[] = [];
  for (const op of ops) {
    const r = applyProjectOp(current, op);
    outcomes.push(r.outcome);
    current = r.doc;
  }
  return { doc: current, outcomes, changed: current !== doc };
}

/** 逆操作:加和删对调,旧值和新值对调 */
export function invertProjectOp(op: ProjectOp): ProjectOp {
  if (op.op === "insert") return { op: "delete", list: op.list, old: op.item, after: op.after };
  if (op.op === "delete") return { op: "insert", list: op.list, item: op.old, after: op.after };
  const inv: ProjectOp = { op: "set", target: op.target, field: op.field };
  if (op.value !== undefined) inv.old = op.value;
  if (op.old !== undefined) inv.value = op.old;
  return inv;
}

/** 冲突时选「用我的」:旧值换成现在的值再发一次 */
export function keepMineProject(op: ProjectOp, conflict: Extract<OpOutcome, { status: "conflict" }>): ProjectOp {
  if (op.op === "delete") return conflict.current && typeof conflict.current === "object" && !Array.isArray(conflict.current) ? { ...op, old: conflict.current as Obj } : op;
  if (op.op === "insert") return op;
  const next: ProjectOp = { op: "set", target: op.target, field: op.field };
  if (conflict.current !== undefined) next.old = conflict.current;
  if (op.value !== undefined) next.value = op.value;
  return next;
}
