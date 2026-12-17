/**
 * 分镜的操作与重放(ADR-080):自动保存存的不是整份内容,而是一个个带旧值的小操作。
 * - 操作靠固定的 id 找到要改的东西(拍、台词、选择卡、选项都有 id);调顺序记「排在谁后面」;不按「第几个」定位。
 * - 重放时旧值对得上才应用;两边改的是不同的拍或不同的字段就自动合并;同一个字段两边都改了才算冲突,范围就是这一个字段。
 * - 回响、变量效果、待机画面这类短列表整个算一个字段。
 * - 撤销重做用逆操作;编辑器、服务端的操作服务、AI 小秘书用同一份代码。
 * - 画布板(第 2A 期)和剧本一起改:节点按 id 认;一拍的画面输入与生成设置按拍 id 认(beatBoard),
 *   第一次改时建出这一条,改到没有内容时去掉;连线就是这些字段。草稿节点的位置(at)后写赢,不参与冲突判断。
 * 全部纯函数,不改入参。传进来的内容要是校验过(补齐了缺省值)的样子,返回的也是;没有画布板的按空画布板算。
 */
import { z } from "zod";
import { Beat, BoardNode, ChoiceCard, ChoiceOption, DialogueLine, type Shot } from "@actiwave/dsl";
import { cloneJson, jsonEqual, type Json } from "./json";
import { fieldSpec, type TargetKind } from "./fields";
import { parseShotDoc, type ShotDoc } from "./doc";

const Id = z.string().min(1).max(200);

export const OpTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("shot") }).strict(),
  z.object({ kind: z.literal("beat"), beat: Id }).strict(),
  z.object({ kind: z.literal("line"), beat: Id, line: Id }).strict(),
  z.object({ kind: z.literal("choice"), choice: Id }).strict(),
  z.object({ kind: z.literal("option"), choice: Id, option: Id }).strict(),
  z.object({ kind: z.literal("node"), node: Id }).strict(),
  z.object({ kind: z.literal("beatBoard"), beat: Id }).strict(),
]);
export type OpTarget = z.infer<typeof OpTarget>;

/** 有顺序、按 id 认的列表:拍、一拍里的台词、选择卡、一张卡里的选项、画布板上的节点 */
export const ListRef = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("beats") }).strict(),
  z.object({ kind: z.literal("lines"), beat: Id }).strict(),
  z.object({ kind: z.literal("choices") }).strict(),
  z.object({ kind: z.literal("options"), choice: Id }).strict(),
  z.object({ kind: z.literal("nodes") }).strict(),
]);
export type ListRef = z.infer<typeof ListRef>;

const Item = z.record(z.string(), z.unknown());

/**
 * old / value 缺省 = 没有这个字段(和 null 不同)。after = 排在哪一项后面,null = 排第一。
 * delete 带上被删的整项(old),逆操作据此加回;move 带上原来排在谁后面(oldAfter)。
 */
export const ShotOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("set"), target: OpTarget, field: z.string().min(1).max(64), old: z.unknown().optional(), value: z.unknown().optional() }).strict(),
  z.object({ op: z.literal("insert"), list: ListRef, item: Item, after: Id.nullable() }).strict(),
  z.object({ op: z.literal("delete"), list: ListRef, id: Id, old: Item, after: Id.nullable() }).strict(),
  z.object({ op: z.literal("move"), list: ListRef, id: Id, after: Id.nullable(), oldAfter: Id.nullable() }).strict(),
]);
export type ShotOp = z.infer<typeof ShotOp>;

/** 当场拒绝的规则:形状不对、字段没登记、目标不在了、id 重复、端口容量、章节不存在、素材不可用(服务端查) */
export const REJECT_RULES = ["shape", "field", "target-missing", "duplicate-id", "port-capacity", "chapter-missing", "asset"] as const;
export type RejectRule = (typeof REJECT_RULES)[number];

export type OpOutcome =
  | { status: "applied" }
  /** 同一个字段两边都改了:current 是现在的值(缺省 = 现在没有这个字段;move 时是现在排在谁后面) */
  | { status: "conflict"; current?: Json | null }
  | { status: "rejected"; rule: RejectRule; message: string };

/** 一个操作的结局(接口回包用) */
export const OpOutcomeSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("applied") }).strict(),
  z.object({ status: z.literal("conflict"), current: z.unknown().optional() }).strict(),
  z.object({ status: z.literal("rejected"), rule: z.enum(REJECT_RULES), message: z.string() }).strict(),
]);

export interface ReplayContext {
  /** 作品现有的章节 id;给了才检查「所属章节存在」 */
  chapterIds?: ReadonlySet<string>;
}

type Obj = Record<string, unknown>;

function asArray(v: unknown): Obj[] | undefined {
  return Array.isArray(v) ? (v as Obj[]) : undefined;
}

function findById(list: Obj[] | undefined, id: string): Obj | undefined {
  return list?.find((x) => x.id === id);
}

function boardOf(shot: Obj): Obj | undefined {
  const b = shot.board;
  return b && typeof b === "object" && !Array.isArray(b) ? (b as Obj) : undefined;
}

/** 没有画布板时建一份空的(第一次往画布板上写时) */
function ensureBoard(shot: Obj): Obj {
  const b = boardOf(shot) ?? {};
  if (!Array.isArray(b.nodes)) b.nodes = [];
  if (!Array.isArray(b.beats)) b.beats = [];
  shot.board = b;
  return b;
}

function listOf(shot: Obj, ref: ListRef): Obj[] | undefined {
  switch (ref.kind) {
    case "beats": return asArray(shot.beats);
    case "choices": return asArray(shot.choices);
    case "lines": return asArray(findById(asArray(shot.beats), ref.beat)?.dialogue);
    case "options": return asArray(findById(asArray(shot.choices), ref.choice)?.options);
    case "nodes": return asArray(boardOf(shot)?.nodes);
  }
}

/** choices 缺省时按空列表处理(插入第一张卡时建出来) */
function ensureList(shot: Obj, ref: ListRef): Obj[] | undefined {
  if (ref.kind === "nodes") ensureBoard(shot);
  if (ref.kind === "choices" && shot.choices === undefined) shot.choices = [];
  if (ref.kind === "lines") {
    const beat = findById(asArray(shot.beats), ref.beat);
    if (beat && beat.dialogue === undefined) beat.dialogue = [];
  }
  return listOf(shot, ref);
}

function targetOf(shot: Obj, t: OpTarget): Obj | undefined {
  switch (t.kind) {
    case "shot": return shot;
    case "beat": return findById(asArray(shot.beats), t.beat);
    case "line": return findById(asArray(findById(asArray(shot.beats), t.beat)?.dialogue), t.line);
    case "choice": return findById(asArray(shot.choices), t.choice);
    case "option": return findById(asArray(findById(asArray(shot.choices), t.choice)?.options), t.option);
    case "node": return findById(asArray(boardOf(shot)?.nodes), t.node);
    case "beatBoard": {
      // 这一拍还没有画布板条目时读成只有 beatId 的一条(拍得在)
      if (!findById(asArray(shot.beats), t.beat)) return undefined;
      return asArray(boardOf(shot)?.beats)?.find((x) => x.beatId === t.beat) ?? { beatId: t.beat };
    }
  }
}

/** 写之前:一拍的画布板条目不在就建出来 */
function ensureTarget(shot: Obj, t: OpTarget): Obj | undefined {
  if (t.kind !== "beatBoard") return targetOf(shot, t);
  if (!findById(asArray(shot.beats), t.beat)) return undefined;
  const beats = ensureBoard(shot).beats as Obj[];
  let entry = beats.find((x) => x.beatId === t.beat);
  if (!entry) {
    entry = { beatId: t.beat };
    beats.push(entry);
  }
  return entry;
}

/** 写完之后:一拍的画布板条目没有内容了就去掉 */
function pruneTarget(shot: Obj, t: OpTarget): void {
  if (t.kind !== "beatBoard") return;
  const beats = asArray(boardOf(shot)?.beats);
  const i = beats?.findIndex((x) => x.beatId === t.beat) ?? -1;
  if (beats && i >= 0 && Object.keys(beats[i]!).length === 1) beats.splice(i, 1);
}

/** 读出操作指向的对象、列表和字段(拼操作时取旧值用) */
export function readTarget(shot: Shot | ShotDoc, t: OpTarget): Record<string, unknown> | undefined {
  return targetOf(shot as unknown as Obj, t);
}
export function readList(shot: Shot | ShotDoc, ref: ListRef): ReadonlyArray<Record<string, unknown>> | undefined {
  return listOf(shot as unknown as Obj, ref);
}
export function readFieldOf(obj: Record<string, unknown>, field: string): unknown {
  return readField(obj, field);
}

function readField(obj: Obj, field: string): unknown {
  const [head, sub] = field.split(".", 2) as [string, string | undefined];
  if (sub === undefined) return obj[head];
  const parent = obj[head];
  return parent && typeof parent === "object" ? (parent as Obj)[sub] : undefined;
}

function writeField(obj: Obj, field: string, value: unknown): void {
  const [head, sub] = field.split(".", 2) as [string, string | undefined];
  if (sub === undefined) {
    if (value === undefined) delete obj[head];
    else obj[head] = cloneJson(value);
    return;
  }
  const parent = (obj[head] && typeof obj[head] === "object" ? obj[head] : {}) as Obj;
  if (value === undefined) delete parent[sub];
  else parent[sub] = cloneJson(value);
  // 小对象的最后一个字段删掉时,整个对象也去掉(没有结局信息 = 没有 ending 这个键)
  if (Object.keys(parent).length === 0) delete obj[head];
  else obj[head] = parent;
}

function predecessor(list: Obj[], id: string): string | null {
  const i = list.findIndex((x) => x.id === id);
  return i > 0 ? (list[i - 1]!.id as string) : null;
}

/** 放到 after 后面;after 为 null 放最前;after 已经不在了就放到最后 */
function placeAfter(list: Obj[], item: Obj, after: string | null): void {
  if (after === null) { list.unshift(item); return; }
  const i = list.findIndex((x) => x.id === after);
  if (i < 0) list.push(item);
  else list.splice(i + 1, 0, item);
}

const TARGET_LABEL: Record<TargetKind, string> = {
  shot: "分镜", beat: "这一拍", line: "这一句", choice: "这张选择卡", option: "这个选项", node: "这个节点", beatBoard: "这一拍",
};
const LIST_LABEL: Record<ListRef["kind"], string> = { beats: "拍", lines: "台词", choices: "选择卡", options: "选项", nodes: "节点" };

const ITEM_SCHEMA = { beats: Beat, lines: DialogueLine, choices: ChoiceCard, options: ChoiceOption, nodes: BoardNode } as const;

/** 列表项按它自己的 schema 补齐缺省值后的样子(库里存的就是这个样子);形状不对时原样返回,交给整镜校验报错 */
function normalizedItem(ref: ListRef, item: Obj): Obj {
  const parsed = ITEM_SCHEMA[ref.kind].safeParse(item);
  return parsed.success ? (parsed.data as Obj) : item;
}

function rejected(rule: RejectRule, message: string): OpOutcome {
  return { status: "rejected", rule, message };
}

function currentOf(v: unknown): { current?: Json | null } {
  return v === undefined ? {} : { current: cloneJson(v) as Json };
}

/** 在 draft 上就地执行一个操作(draft 已经是复制出来的);返回 null 表示改了,否则返回结局(包括「已经是这样」的 applied) */
function mutate(draft: Obj, op: ShotOp): OpOutcome | null {
  switch (op.op) {
    case "set": {
      if (!fieldSpec(op.target.kind, op.field)) return rejected("field", `「${op.field}」不是能改的字段`);
      const found = targetOf(draft, op.target);
      if (!found) return rejected("target-missing", `${TARGET_LABEL[op.target.kind]}已经不在了`);
      const current = readField(found, op.field);
      if (jsonEqual(current, op.value)) return { status: "applied" };
      // 视图态(草稿节点的位置)后写赢
      const lastWins = fieldSpec(op.target.kind, op.field)?.zone === "view";
      if (!lastWins && !jsonEqual(current, op.old)) return { status: "conflict", ...currentOf(current) };
      writeField(ensureTarget(draft, op.target)!, op.field, op.value);
      pruneTarget(draft, op.target);
      return null;
    }
    case "insert": {
      const list = ensureList(draft, op.list);
      if (!list) return rejected("target-missing", `要加${LIST_LABEL[op.list.kind]}的地方已经不在了`);
      const id = op.item.id;
      if (typeof id !== "string" || id.length === 0) return rejected("shape", `新加的${LIST_LABEL[op.list.kind]}没有 id`);
      const existing = findById(list, id);
      if (existing) return jsonEqual(existing, normalizedItem(op.list, op.item)) ? { status: "applied" } : rejected("duplicate-id", `${LIST_LABEL[op.list.kind]} id「${id}」已经有了`);
      placeAfter(list, cloneJson(op.item), op.after);
      return null;
    }
    case "delete": {
      const list = listOf(draft, op.list);
      const existing = list ? findById(list, op.id) : undefined;
      if (!list || !existing) return { status: "applied" }; // 别处已经删了,目的已经达到
      if (!jsonEqual(existing, normalizedItem(op.list, op.old))) return { status: "conflict", current: cloneJson(existing) as Json };
      list.splice(list.indexOf(existing), 1);
      return null;
    }
    case "move": {
      const list = listOf(draft, op.list);
      const existing = list ? findById(list, op.id) : undefined;
      if (!list || !existing) return rejected("target-missing", `要调顺序的${LIST_LABEL[op.list.kind]}已经不在了`);
      const now = predecessor(list, op.id);
      if (now === op.after) return { status: "applied" };
      if (now !== op.oldAfter) return { status: "conflict", current: now };
      list.splice(list.indexOf(existing), 1);
      placeAfter(list, existing, op.after);
      return null;
    }
  }
}

/** 选择卡按「一拍只能接一个交互」检查:op 动到锚点时,同一拍上不能已有别的卡 */
function anchorClash(draft: Obj, op: ShotOp): string | undefined {
  let choiceId: string | undefined;
  if (op.op === "set" && op.target.kind === "choice" && op.field === "anchorBeat") choiceId = op.target.choice;
  if (op.op === "insert" && op.list.kind === "choices") choiceId = op.item.id as string;
  if (!choiceId) return undefined;
  const choices = asArray(draft.choices) ?? [];
  const mine = findById(choices, choiceId);
  if (!mine) return undefined;
  const clash = choices.find((c) => c !== mine && c.anchorBeat === mine.anchorBeat);
  return clash ? `这一拍已经接了选择卡「${String(clash.id)}」(一拍只能接一个交互)` : undefined;
}

function chapterMissing(draft: Obj, op: ShotOp, ctx: ReplayContext): string | undefined {
  if (!ctx.chapterIds || op.op !== "set" || op.target.kind !== "shot" || op.field !== "chapter") return undefined;
  const chapter = draft.chapter;
  return typeof chapter === "string" && !ctx.chapterIds.has(chapter) ? `章节「${chapter}」不存在` : undefined;
}

/**
 * 整镜严格校验(剧本按 Shot,画布板按 ShotBoard,再查画布板对剧本的引用);通过时返回补齐缺省值后的样子
 * (库里和页面上都存这个样子,比较旧值才不会因为缺省值误报冲突)
 */
function checkShape(draft: Obj): { shot: ShotDoc } | { problem: string } {
  const parsed = parseShotDoc(draft);
  if (parsed.success) return { shot: parsed.data };
  return { problem: `${parsed.path}:${parsed.message}` };
}

/** 执行一个操作:返回新的内容(没改动时是同一个对象)和这个操作的结局;传进来没有画布板的按空画布板算 */
export function applyOp(shot: ShotDoc | Shot, op: ShotOp, ctx: ReplayContext = {}): { shot: ShotDoc; outcome: OpOutcome } {
  const doc = withBoard(shot);
  const draft = cloneJson(doc) as unknown as Obj;
  const result = mutate(draft, op);
  if (result) return { shot: doc, outcome: result };
  const problem = anchorClash(draft, op);
  if (problem) return { shot: doc, outcome: rejected("port-capacity", problem) };
  const missing = chapterMissing(draft, op, ctx);
  if (missing) return { shot: doc, outcome: rejected("chapter-missing", missing) };
  const shape = checkShape(draft);
  if ("problem" in shape) return { shot: doc, outcome: rejected("shape", shape.problem) };
  return { shot: shape.shot, outcome: { status: "applied" } };
}

/** 没有画布板的按空画布板补上(同一个对象已经有就原样返回) */
function withBoard(shot: ShotDoc | Shot): ShotDoc {
  const b = (shot as Partial<ShotDoc>).board;
  return b && Array.isArray(b.nodes) && Array.isArray(b.beats) ? (shot as ShotDoc) : { ...shot, board: { nodes: [], beats: [] } };
}

/** 在最新内容上按顺序重放一串操作:冲突和被拒绝的跳过,其余照常应用 */
export function replayOps(shot: ShotDoc | Shot, ops: readonly ShotOp[], ctx: ReplayContext = {}): { shot: ShotDoc; outcomes: OpOutcome[]; changed: boolean } {
  const start = withBoard(shot);
  let current = start;
  const outcomes: OpOutcome[] = [];
  for (const op of ops) {
    const r = applyOp(current, op, ctx);
    outcomes.push(r.outcome);
    current = r.shot;
  }
  return { shot: current, outcomes, changed: current !== start };
}

/** 逆操作:撤销就是发出它 */
export function invertOp(op: ShotOp): ShotOp {
  switch (op.op) {
    case "set": {
      const inv: ShotOp = { op: "set", target: op.target, field: op.field };
      if (op.value !== undefined) inv.old = op.value;
      if (op.old !== undefined) inv.value = op.old;
      return inv;
    }
    case "insert": return { op: "delete", list: op.list, id: op.item.id as string, old: op.item, after: op.after };
    case "delete": return { op: "insert", list: op.list, item: op.old, after: op.after };
    case "move": return { op: "move", list: op.list, id: op.id, after: op.oldAfter, oldAfter: op.after };
  }
}

/** 冲突时选「保留我的」:把操作的旧值换成现在的值,再发一次 */
export function keepMine(op: ShotOp, conflict: Extract<OpOutcome, { status: "conflict" }>): ShotOp {
  switch (op.op) {
    case "set": {
      const next: ShotOp = { op: "set", target: op.target, field: op.field };
      if (conflict.current !== undefined) next.old = conflict.current;
      if (op.value !== undefined) next.value = op.value;
      return next;
    }
    case "delete": return conflict.current && typeof conflict.current === "object" && !Array.isArray(conflict.current)
      ? { ...op, old: conflict.current as Record<string, unknown> } : op;
    case "move": return { ...op, oldAfter: typeof conflict.current === "string" ? conflict.current : null };
    case "insert": return op;
  }
}

/** 操作动到的对象(冲突提示、恢复点、小秘书的改动集用):目标 + 字段;列表操作的字段记成 "@order" 或 "@items" */
export function opScope(op: ShotOp): { target: OpTarget; field: string } {
  if (op.op === "set") return { target: op.target, field: op.field };
  // 节点列表的增删:按节点认(两边加的是不同的节点就各自成立)
  if (op.list.kind === "nodes") return { target: { kind: "node", node: op.op === "insert" ? (op.item.id as string) : op.id }, field: op.op === "move" ? "@order:nodes" : "@items:nodes" };
  const target: OpTarget =
    op.list.kind === "lines" ? { kind: "beat", beat: op.list.beat }
      : op.list.kind === "options" ? { kind: "choice", choice: op.list.choice }
        : { kind: "shot" };
  return { target, field: op.op === "move" ? `@order:${op.list.kind}` : `@items:${op.list.kind}` };
}

/** 素材引用:JSON 里带 assetId 的对象 */
function collectAssetIds(v: unknown, out: Set<string>): void {
  if (Array.isArray(v)) { for (const x of v) collectAssetIds(x, out); return; }
  if (v && typeof v === "object") {
    const o = v as Obj;
    if (typeof o.assetId === "string") out.add(o.assetId);
    for (const x of Object.values(o)) collectAssetIds(x, out);
  }
}

/** 这次操作新接上的素材(旧值里没有、新值里有):服务端只对这些查「属于本作品并且可用」 */
export function newAssetIds(op: ShotOp): string[] {
  const before = new Set<string>();
  const after = new Set<string>();
  if (op.op === "set") { collectAssetIds(op.old, before); collectAssetIds(op.value, after); }
  else if (op.op === "insert") collectAssetIds(op.item, after);
  return [...after].filter((id) => !before.has(id));
}
