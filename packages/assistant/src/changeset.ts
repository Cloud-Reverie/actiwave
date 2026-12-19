/**
 * 工作副本与改动集(ADR-087,方案「改动集的六个步骤」):
 * - 工作副本 = 一轮开始时读到的作品 + 这个对话里还没处理的暂存改动;写类工具在它上面试跑,之后的读类工具读到的是改后的状态。
 * - 改动集是一串「改动」,一项改动就是卡片上的一行,应用、撤销、冲突都按它算;一项里通常只有一个操作,
 *   删一拍时连带清掉画布板上它的连线和设置,这些操作和删拍算同一项。
 * - 暂存时合并:同一处改了两次只留一项(旧值取第一次的,新值取最后一次的,改回原样就去掉这一项);
 *   改刚加的台词或拍,直接改进「新加」那一项;删掉刚加的,两项一起去掉。
 * - 操作用三套:分镜(canvas-model 的 ShotOp)、作品信息(canvas-model 的 ProjectOp)、设定条目(本包的 CodexOp)。
 * 全部纯函数,不改入参。
 */
import { z } from "zod";
import { EntityId, type Project, type ShotBoard } from "@actiwave/dsl";
import {
  applyOp,
  applyProjectOp,
  invertOp,
  invertProjectOp,
  joinShotDoc,
  jsonEqual,
  keepMine,
  keepMineProject,
  ProjectOp,
  ShotOp,
  splitShotDoc,
  type OpOutcome,
  type ProjectInfoDoc,
  type ShotDoc,
} from "@actiwave/canvas-model";
import { applyCodexOp, CodexOp, invertCodexOp, keepMineCodex } from "./codex-ops";

// ---------- 工作副本 ----------

export interface WorkCopy {
  project: Project;
  /** 各分镜的画布板(按分镜 id);删拍时要连带清掉画布板上它的连线和设置 */
  boards: Readonly<Record<string, ShotBoard>>;
}

export function projectInfoOf(project: Project): ProjectInfoDoc {
  return {
    title: project.meta.title,
    ...(project.meta.synopsis !== undefined ? { synopsis: project.meta.synopsis } : {}),
    premise: project.premise,
    stylePrompt: project.style.prompt,
    ...(project.chapters ? { chapters: project.chapters } : {}),
    variables: project.variables,
  };
}

function withProjectInfo(project: Project, info: ProjectInfoDoc): Project {
  const { synopsis: _drop, ...meta } = project.meta;
  return {
    ...project,
    meta: { ...meta, title: info.title, ...(info.synopsis !== undefined ? { synopsis: info.synopsis } : {}) },
    premise: info.premise,
    style: { ...project.style, prompt: info.stylePrompt },
    ...(info.chapters ? { chapters: info.chapters } : {}),
    variables: info.variables,
  };
}

/** 一镜的完整内容(剧本 + 画布板) */
export function shotDocOf(work: WorkCopy, shotId: string): ShotDoc | undefined {
  const shot = work.project.shots.find((s) => s.id === shotId);
  return shot ? joinShotDoc(shot, work.boards[shotId]) : undefined;
}

// ---------- 改动 ----------

export const StagedChange = z.discriminatedUnion("res", [
  z.object({ id: z.string().min(1).max(20), res: z.literal("shot"), shot: EntityId, ops: z.array(ShotOp).min(1) }).strict(),
  z.object({ id: z.string().min(1).max(20), res: z.literal("project"), ops: z.array(ProjectOp).min(1) }).strict(),
  z.object({ id: z.string().min(1).max(20), res: z.literal("codex"), ops: z.array(CodexOp).min(1) }).strict(),
]);
export type StagedChange = z.infer<typeof StagedChange>;

/** 处理函数拼出来的改动(还没编号) */
export type ChangeDraft =
  | { res: "shot"; shot: string; ops: ShotOp[] }
  | { res: "project"; ops: ProjectOp[] }
  | { res: "codex"; ops: CodexOp[] };

type AnyChange = StagedChange | ChangeDraft;

/** 在工作副本上执行一个操作 */
export function applyChangeOp(work: WorkCopy, change: AnyChange, op: ShotOp | ProjectOp | CodexOp): { work: WorkCopy; outcome: OpOutcome } {
  const { project } = work;
  switch (change.res) {
    case "shot": {
      const i = project.shots.findIndex((s) => s.id === change.shot);
      if (i < 0) return { work, outcome: { status: "rejected", rule: "target-missing", message: `分镜「${change.shot}」已经不在了` } };
      const chapterIds = new Set((project.chapters ?? []).map((c) => c.id));
      const doc = joinShotDoc(project.shots[i]!, work.boards[change.shot]);
      const r = applyOp(doc, op as ShotOp, { chapterIds });
      if (r.outcome.status !== "applied" || r.shot === doc) return { work, outcome: r.outcome };
      const { shot, board } = splitShotDoc(r.shot);
      const shots = project.shots.slice();
      shots[i] = shot;
      return { work: { project: { ...project, shots }, boards: { ...work.boards, [change.shot]: board } }, outcome: r.outcome };
    }
    case "project": {
      const r = applyProjectOp(projectInfoOf(project), op as ProjectOp);
      if (r.outcome.status !== "applied") return { work, outcome: r.outcome };
      return { work: { ...work, project: withProjectInfo(project, r.doc) }, outcome: r.outcome };
    }
    case "codex": {
      const r = applyCodexOp(project.codex, op as CodexOp);
      if (r.outcome.status !== "applied" || r.codex === project.codex) return { work, outcome: r.outcome };
      return { work: { ...work, project: { ...project, codex: r.codex } }, outcome: r.outcome };
    }
  }
}

/** 一项改动的全部操作依次执行;任何一个没应用上就整项不算,返回第一个不成功的结局 */
export function applyChange(work: WorkCopy, change: AnyChange): { work: WorkCopy; outcome: OpOutcome; at: number } {
  let current = work;
  for (let i = 0; i < change.ops.length; i++) {
    const r = applyChangeOp(current, change, change.ops[i]!);
    if (r.outcome.status !== "applied") return { work, outcome: r.outcome, at: i };
    current = r.work;
  }
  return { work: current, outcome: { status: "applied" }, at: -1 };
}

/** 撤销一项改动:各个操作的逆操作,倒着排 */
export function invertChange<T extends AnyChange>(change: T): T {
  switch (change.res) {
    case "shot": return { ...change, ops: change.ops.map(invertOp).reverse() };
    case "project": return { ...change, ops: change.ops.map(invertProjectOp).reverse() };
    case "codex": return { ...change, ops: change.ops.map(invertCodexOp).reverse() };
  }
}

/** 冲突时选「用这边的」:把一个操作的旧值换成现在的值 */
export function keepMineOp(res: StagedChange["res"], op: ShotOp | ProjectOp | CodexOp, conflict: Extract<OpOutcome, { status: "conflict" }>): ShotOp | ProjectOp | CodexOp {
  switch (res) {
    case "shot": return keepMine(op as ShotOp, conflict);
    case "project": return keepMineProject(op as ProjectOp, conflict);
    case "codex": return keepMineCodex(op as CodexOp, conflict);
  }
}

// ---------- 暂存与合并 ----------

const sameSet = (a: AnyChange, b: AnyChange): boolean => {
  if (a.res !== b.res || a.ops.length !== 1 || b.ops.length !== 1) return false;
  const x = a.ops[0]!;
  const y = b.ops[0]!;
  if (x.op !== "set" || y.op !== "set") return false;
  if (a.res === "shot" && b.res === "shot" && a.shot !== b.shot) return false;
  const tx = "target" in x ? x.target : (x as { entity: string }).entity;
  const ty = "target" in y ? y.target : (y as { entity: string }).entity;
  return jsonEqual(tx, ty) && x.field === y.field;
};

/** 改的是刚加的那一句或那一拍:返回「新加」那一项的下标 */
function insertedTarget(staged: readonly StagedChange[], change: ChangeDraft): number {
  if (change.res !== "shot" || change.ops.length !== 1) return -1;
  const op = change.ops[0]!;
  if (op.op !== "set" || op.field.includes(".")) return -1;
  const t = op.target;
  if (t.kind !== "line" && t.kind !== "beat") return -1;
  return staged.findIndex((c) => {
    if (c.res !== "shot" || c.shot !== change.shot || c.ops.length !== 1) return false;
    const ins = c.ops[0]!;
    if (ins.op !== "insert" || ins.item.id !== (t.kind === "line" ? t.line : t.beat)) return false;
    return t.kind === "line" ? ins.list.kind === "lines" && ins.list.beat === t.beat : ins.list.kind === "beats";
  });
}

/** 删的是刚加的那一句:返回「新加」那一项的下标 */
function insertedDeleted(staged: readonly StagedChange[], change: ChangeDraft): number {
  if (change.res !== "shot" || change.ops.length !== 1) return -1;
  const op = change.ops[0]!;
  if (op.op !== "delete" || op.list.kind !== "lines") return -1;
  const list = op.list;
  return staged.findIndex((c) => c.res === "shot" && c.shot === change.shot && c.ops.length === 1
    && c.ops[0]!.op === "insert" && c.ops[0]!.list.kind === "lines" && (c.ops[0]!.list as { beat: string }).beat === list.beat && c.ops[0]!.item.id === op.id);
}

/** 这一项碰到了某一句台词(改它、挪它) */
function touchesLine(c: StagedChange, beat: string, line: string): boolean {
  if (c.res !== "shot") return false;
  return c.ops.some((op) => (op.op === "set" && op.target.kind === "line" && op.target.beat === beat && op.target.line === line)
    || (op.op === "move" && op.list.kind === "lines" && op.list.beat === beat && op.id === line));
}

/** 把一项新的改动并进已暂存的改动(见文件头的合并规则);nextId 给新的一项编号 */
export function mergeChange(staged: readonly StagedChange[], change: ChangeDraft, nextId: () => string): StagedChange[] {
  const same = staged.findIndex((c) => sameSet(c, change));
  if (same >= 0) {
    const prev = staged[same]!;
    const first = prev.ops[0]! as { old?: unknown };
    const last = change.ops[0]! as { value?: unknown };
    const out = staged.slice();
    if (jsonEqual(first.old, last.value)) {
      out.splice(same, 1);
      return out;
    }
    const merged = { ...(prev.ops[0] as object) } as { value?: unknown };
    if (last.value === undefined) delete merged.value;
    else merged.value = last.value;
    out[same] = { ...prev, ops: [merged] } as StagedChange;
    return out;
  }
  const ins = insertedTarget(staged, change);
  if (ins >= 0) {
    const prev = staged[ins]! as Extract<StagedChange, { res: "shot" }>;
    const insert = prev.ops[0]! as Extract<ShotOp, { op: "insert" }>;
    const set = change.ops[0]! as Extract<ShotOp, { op: "set" }>;
    const item = { ...insert.item };
    if (set.value === undefined) delete item[set.field];
    else item[set.field] = set.value;
    const out = staged.slice();
    out[ins] = { ...prev, ops: [{ ...insert, item }] };
    return out;
  }
  const del = insertedDeleted(staged, change);
  if (del >= 0) {
    const prev = staged[del]! as Extract<StagedChange, { res: "shot" }>;
    const insert = prev.ops[0]! as Extract<ShotOp, { op: "insert" }>;
    const beat = (insert.list as { beat: string }).beat;
    const line = insert.item.id as string;
    return staged.filter((c, i) => i !== del && !touchesLine(c, beat, line));
  }
  return [...staged, { ...change, id: nextId() } as StagedChange];
}

export interface StageFailure {
  change: ChangeDraft;
  outcome: Exclude<OpOutcome, { status: "applied" }>;
}

/**
 * 暂存一批改动:在工作副本上逐项试跑,跑通的并进改动集;没跑通的(形状不对、目标不在、和工作副本对不上)不暂存,原样报回给模型去改。
 * 值和现在一样的改动直接略过。
 */
export function stageChanges(work: WorkCopy, staged: readonly StagedChange[], drafts: readonly ChangeDraft[], nextId: () => string): {
  work: WorkCopy;
  staged: StagedChange[];
  failures: StageFailure[];
  applied: number;
} {
  let current = work;
  let list = staged.slice();
  const failures: StageFailure[] = [];
  let applied = 0;
  for (const change of drafts) {
    const r = applyChange(current, change);
    if (r.outcome.status !== "applied") {
      failures.push({ change, outcome: r.outcome });
      continue;
    }
    if (r.work === current) continue;
    current = r.work;
    list = mergeChange(list, change, nextId);
    applied++;
  }
  return { work: current, staged: list, failures, applied };
}

/** 从快照重放已暂存的改动,得到工作副本;对不上的项(快照之后有人改过同一处)留在改动集里,应用时按冲突处理 */
export function rebuildWork(base: WorkCopy, staged: readonly StagedChange[]): { work: WorkCopy; stale: string[] } {
  let current = base;
  const stale: string[] = [];
  for (const change of staged) {
    const r = applyChange(current, change);
    if (r.outcome.status !== "applied") stale.push(change.id);
    else current = r.work;
  }
  return { work: current, stale };
}

/** 新的改动编号:c1、c2…(接着已有的最大号) */
export function changeIdAllocator(staged: readonly { id: string }[]): () => string {
  let n = staged.reduce((m, c) => Math.max(m, Number(/^c(\d+)$/.exec(c.id)?.[1] ?? 0)), 0);
  return () => `c${++n}`;
}
