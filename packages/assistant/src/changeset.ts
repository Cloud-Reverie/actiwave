/**
 * 工作副本与改动集(ADR-087,方案「改动集的六个步骤」):
 * - 工作副本 = 一轮开始时读到的作品 + 这个对话里还没处理的暂存改动;写类工具在它上面试跑,之后的读类工具读到的是改后的状态。
 * - 改动集是一串「改动」,一项改动就是卡片上的一行,应用、撤销、冲突都按它算;一项里通常只有一个操作,
 *   删一拍时连带清掉画布板上它的连线和设置,这些操作和删拍算同一项。
 * - 暂存时合并:同一处改了两次只留一项(旧值取第一次的,新值取最后一次的,改回原样就去掉这一项);
 *   改刚加的台词或拍,直接改进「新加」那一项;删掉刚加的台词、章节、变量、设定条目,和「新加」那一项一起去掉;
 *   改这一批里新建的分镜,并进「新建分镜」那一项;改这一批里新建的章节路线,并进「打开章节路线」那一项;刚接上又断开的线两项一起去掉。
 * - 操作用八套:分镜(canvas-model 的 ShotOp)、作品信息(canvas-model 的 ProjectOp)、剧情图(canvas-model 的 GraphOp,第二期)、章节路线(canvas-model 的 RouteOp,ADR-097)、
 *   设定条目(本包的 CodexOp)、新建分镜(本包的 ShotRowOp,第二期)、译文(本包的 L10nOp,第二期)、作品的生成默认(本包的 GenOp,第三期)。
 * - 剧情图的项做完后查这条线的结构(和剧情页保存时同一套校验),带出新问题就整项不做(别人在这期间改过图时会遇到)。
 * - 删除类的项(删设定条目、章节、变量,从剧情线上拿掉一镜,撤销新建分镜)做完后在整部作品上跑一遍校验:
 *   带出了新的错误(有地方还在用它)就整项不做,原因写明是哪里在用。所以试跑删除类的项时,工作副本要是整部作品。
 * 全部纯函数,不改入参。
 */
import { z } from "zod";
import { EntityId, validateGraph, validateProject, validateRoute, type ChapterRoute, type Project, type ShotBoard, type Storyline } from "@actiwave/dsl";
import {
  applyGraphOp,
  applyOp,
  applyProjectOp,
  applyRouteOp,
  GraphOp,
  invertGraphOp,
  invertOp,
  invertProjectOp,
  invertRouteOp,
  joinShotDoc,
  jsonEqual,
  keepMine,
  keepMineGraph,
  keepMineProject,
  keepMineRoute,
  ProjectOp,
  projectItemKey,
  RouteOp,
  ShotOp,
  splitShotDoc,
  type OpOutcome,
  type ProjectInfoDoc,
  type ShotDoc,
} from "@actiwave/canvas-model";
import { applyCodexOp, CodexOp, invertCodexOp, keepMineCodex } from "./codex-ops";
import { applyShotRowOp, invertShotRowOp, keepMineShotRow, ShotRowOp } from "./shot-rows";
import { applyL10nOp, invertL10nOp, keepMineL10n, L10nOp, type L10nState } from "./l10n";
import { applyGenOp, GenOp, invertGenOp, keepMineGen, type GenDefaults, type GenModels } from "./gen";

// ---------- 工作副本 ----------

/** 素材库里的一个音频文件 */
export interface MusicFile {
  id: string;
  name: string;
}

export interface WorkCopy {
  project: Project;
  /** 各分镜的画布板(按分镜 id);删拍时要连带清掉画布板上它的连线和设置 */
  boards: Readonly<Record<string, ShotBoard>>;
  /** 多语言(第二期):加了别的语言的作品才有;改译文的项在它上面试跑 */
  l10n?: L10nState;
  /** 作品的生成默认(第三期):改它的项在它上面试跑 */
  genDefaults?: GenDefaults;
  /** 创作者能选的模型(第三期):读作品时一起带上的平台信息,不是作品内容,不进改动;工具认模型名、卡片写模型名用 */
  models?: GenModels;
  /** 原文语言(ADR-095):按它给音色表;没有时按中文 */
  sourceLang?: string;
  /** 素材库里能当配乐的音频(ADR-095,上传的、已就绪):读作品时一起带上,不进改动;工具认文件名、卡片写文件名用 */
  music?: readonly MusicFile[];
}

export function projectInfoOf(project: Project): ProjectInfoDoc {
  return {
    title: project.meta.title,
    ...(project.meta.synopsis !== undefined ? { synopsis: project.meta.synopsis } : {}),
    premise: project.premise,
    stylePrompt: project.style.prompt,
    ...(project.meta.narratorVoice !== undefined ? { narratorVoice: project.meta.narratorVoice } : {}),
    ...(project.chapters ? { chapters: project.chapters } : {}),
    variables: project.variables,
  };
}

function withProjectInfo(project: Project, info: ProjectInfoDoc): Project {
  const { synopsis: _drop, narratorVoice: _voice, ...meta } = project.meta;
  const { chapters: _chapters, ...rest } = project;
  return {
    ...rest,
    meta: {
      ...meta, title: info.title,
      ...(info.synopsis !== undefined ? { synopsis: info.synopsis } : {}),
      ...(info.narratorVoice !== undefined ? { narratorVoice: info.narratorVoice } : {}),
    },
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

const ChangeId = z.string().min(1).max(20);

export const StagedChange = z.discriminatedUnion("res", [
  z.object({ id: ChangeId, res: z.literal("shot"), shot: EntityId, ops: z.array(ShotOp).min(1) }).strict(),
  z.object({ id: ChangeId, res: z.literal("project"), ops: z.array(ProjectOp).min(1) }).strict(),
  z.object({ id: ChangeId, res: z.literal("codex"), ops: z.array(CodexOp).min(1) }).strict(),
  z.object({ id: ChangeId, res: z.literal("graph"), line: EntityId, ops: z.array(GraphOp).min(1) }).strict(),
  z.object({ id: ChangeId, res: z.literal("route"), line: EntityId, ops: z.array(RouteOp).min(1) }).strict(),
  z.object({ id: ChangeId, res: z.literal("newshot"), shot: EntityId, ops: z.array(ShotRowOp).length(1) }).strict(),
  z.object({ id: ChangeId, res: z.literal("l10n"), ops: z.array(L10nOp).length(1) }).strict(),
  z.object({ id: ChangeId, res: z.literal("gen"), ops: z.array(GenOp).min(1).max(3) }).strict(),
]);
export type StagedChange = z.infer<typeof StagedChange>;

/** 处理函数拼出来的改动(还没编号) */
export type ChangeDraft =
  | { res: "shot"; shot: string; ops: ShotOp[] }
  | { res: "project"; ops: ProjectOp[] }
  | { res: "codex"; ops: CodexOp[] }
  | { res: "graph"; line: string; ops: GraphOp[] }
  | { res: "route"; line: string; ops: RouteOp[] }
  | { res: "newshot"; shot: string; ops: ShotRowOp[] }
  | { res: "l10n"; ops: L10nOp[] }
  | { res: "gen"; ops: GenOp[] };

type AnyChange = StagedChange | ChangeDraft;
export type AnyOp = ShotOp | ProjectOp | CodexOp | GraphOp | RouteOp | ShotRowOp | L10nOp | GenOp;

/** 删除类的项:做完要在整部作品上查有没有地方还在用被删的东西 */
export function isRemoval(change: AnyChange): boolean {
  switch (change.res) {
    case "codex": return change.ops.some((o) => o.op === "remove");
    case "project": return change.ops.some((o) => o.op === "delete");
    case "graph": return change.ops.some((o) => o.op === "node-remove");
    case "newshot": return change.ops[0]!.op === "remove";
    case "shot":
    case "route":
    case "l10n":
    case "gen": return false;
  }
}

function errorKeys(project: Project): Map<string, string> {
  return new Map(validateProject(project).map((i) => [`${i.at}\n${i.message}`, i.message]));
}

/** 台词里用这个条目当说话人的地方(说话人写的是名字或 id,不带 @,整部作品的校验查不到) */
export function speakerUses(project: Project, card: { id: string; name: string }): string[] {
  const out: string[] = [];
  for (const shot of project.shots) {
    const n = shot.beats.reduce((sum, b) => sum + b.dialogue.filter((l) => l.speaker === card.name || l.speaker === card.id).length, 0);
    if (n) out.push(`分镜「${shot.title ?? shot.id}」里 ${n} 句台词的说话人`);
  }
  return out;
}

/** 删除之后才有的错误(有地方还在用被删的东西),同样的话只说一次 */
export function brokenRefs(before: Project, after: Project): string[] {
  const old = errorKeys(before);
  return [...new Set([...errorKeys(after)].filter(([k]) => !old.has(k)).map(([, m]) => m))];
}

/** 剧情线(连同它的章节路线)改完之后才有的结构问题(条件里的变量、去过的章不在了、兜底连线排在前面、结局后面还接着东西……),同样的话只说一次 */
export function newGraphIssues(before: WorkCopy, after: WorkCopy, lineId: string): string[] {
  const issues = (work: WorkCopy) => {
    const line = work.project.storylines.find((l) => l.id === lineId);
    if (!line) return new Map<string, string>();
    const chapterIds = chapterIdsOf(work.project);
    const found = [
      ...validateGraph(line.graph, { variables: work.project.variables, shotIds: new Set(work.project.shots.map((s) => s.id)), chapterIds }),
      ...(line.route ? validateRoute(line.route, work.project.variables, chapterIds) : []),
    ];
    return new Map(found.map((i) => [`${i.at}\n${i.message}`, i.message]));
  };
  const old = issues(before);
  return [...new Set([...issues(after)].filter(([k]) => !old.has(k)).map(([, m]) => m))];
}

const chapterIdsOf = (project: Project) => new Set((project.chapters ?? []).map((c) => c.id));

/** 换掉一条线上的章节路线;null = 去掉 */
function withRoute(line: Storyline, route: ChapterRoute | null): Storyline {
  const { route: _route, ...rest } = line;
  return route ? { ...rest, route } : rest;
}

/** 在工作副本上执行一个操作 */
export function applyChangeOp(work: WorkCopy, change: AnyChange, op: AnyOp): { work: WorkCopy; outcome: OpOutcome } {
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
      return { work: { ...work, project: { ...project, shots }, boards: { ...work.boards, [change.shot]: board } }, outcome: r.outcome };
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
    case "graph": {
      const i = project.storylines.findIndex((l) => l.id === change.line);
      if (i < 0) return { work, outcome: { status: "rejected", rule: "target-missing", message: `剧情线「${change.line}」已经不在了` } };
      const line = project.storylines[i]!;
      const r = applyGraphOp(line.graph, op as GraphOp);
      if (r.outcome.status !== "applied" || r.graph === line.graph) return { work, outcome: r.outcome };
      const storylines = project.storylines.slice();
      storylines[i] = { ...line, graph: r.graph };
      return { work: { ...work, project: { ...project, storylines } }, outcome: r.outcome };
    }
    case "route": {
      const i = project.storylines.findIndex((l) => l.id === change.line);
      if (i < 0) return { work, outcome: { status: "rejected", rule: "target-missing", message: `剧情线「${change.line}」已经不在了` } };
      const line = project.storylines[i]!;
      const r = applyRouteOp(line.route ?? null, op as RouteOp);
      if (r.outcome.status !== "applied" || r.route === (line.route ?? null)) return { work, outcome: r.outcome };
      const storylines = project.storylines.slice();
      storylines[i] = withRoute(line, r.route);
      return { work: { ...work, project: { ...project, storylines } }, outcome: r.outcome };
    }
    case "newshot": return applyShotRowOp(work, op as ShotRowOp);
    case "l10n": {
      const r = applyL10nOp(project, work.l10n, op as L10nOp);
      if (r.outcome.status !== "applied" || r.l10n === work.l10n) return { work, outcome: r.outcome };
      return { work: { ...work, l10n: r.l10n }, outcome: r.outcome };
    }
    case "gen": {
      const r = applyGenOp(work.genDefaults, op as GenOp);
      if (r.outcome.status !== "applied" || r.gen === work.genDefaults) return { work, outcome: r.outcome };
      return { work: { ...work, genDefaults: r.gen }, outcome: r.outcome };
    }
  }
}

/** 一项改动的全部操作依次执行;任何一个没应用上就整项不算,返回第一个不成功的结局。删除类的项还要查有没有地方在用被删的东西 */
export function applyChange(work: WorkCopy, change: AnyChange): { work: WorkCopy; outcome: OpOutcome; at: number } {
  let current = work;
  for (let i = 0; i < change.ops.length; i++) {
    const r = applyChangeOp(current, change, change.ops[i]!);
    if (r.outcome.status !== "applied") return { work, outcome: r.outcome, at: i };
    current = r.work;
  }
  if (current !== work && (change.res === "graph" || change.res === "route")) {
    const issues = newGraphIssues(work, current, change.line);
    if (issues.length) {
      const more = issues.length > 3 ? ` 等 ${issues.length} 处` : "";
      return { work, outcome: { status: "rejected", rule: "shape", message: `${change.res === "route" ? "章节路线" : "剧情线"}改完会出错:${issues.slice(0, 3).join(";")}${more}` }, at: change.ops.length - 1 };
    }
  }
  if (current !== work && isRemoval(change)) {
    const broken = brokenRefs(work.project, current.project);
    if (change.res === "codex") {
      for (const op of change.ops) if (op.op === "remove") broken.push(...speakerUses(current.project, { id: op.entity, name: String(op.old.name ?? op.entity) }));
    }
    if (broken.length) {
      const more = broken.length > 3 ? ` 等 ${broken.length} 处` : "";
      return { work, outcome: { status: "rejected", rule: "shape", message: `还有地方在用它,删了会出错:${broken.slice(0, 3).join(";")}${more}` }, at: change.ops.length - 1 };
    }
  }
  return { work: current, outcome: { status: "applied" }, at: -1 };
}

/** 撤销一项改动:各个操作的逆操作,倒着排 */
export function invertChange<T extends AnyChange>(change: T): T {
  switch (change.res) {
    case "shot": return { ...change, ops: change.ops.map(invertOp).reverse() };
    case "project": return { ...change, ops: change.ops.map(invertProjectOp).reverse() };
    case "codex": return { ...change, ops: change.ops.map(invertCodexOp).reverse() };
    case "graph": return { ...change, ops: change.ops.map(invertGraphOp).reverse() };
    case "route": return { ...change, ops: change.ops.map(invertRouteOp).reverse() };
    case "newshot": return { ...change, ops: [invertShotRowOp(change.ops[0]!)] };
    case "l10n": return { ...change, ops: change.ops.map(invertL10nOp).reverse() };
    case "gen": return { ...change, ops: change.ops.map(invertGenOp).reverse() };
  }
}

/** 冲突时选「用这边的」:把一个操作的旧值换成现在的值(撤销新建分镜时按工作副本里现在的内容删) */
export function keepMineOp(res: StagedChange["res"], op: AnyOp, conflict: Extract<OpOutcome, { status: "conflict" }>, work?: WorkCopy): AnyOp {
  switch (res) {
    case "shot": return keepMine(op as ShotOp, conflict);
    case "project": return keepMineProject(op as ProjectOp, conflict);
    case "codex": return keepMineCodex(op as CodexOp, conflict);
    case "graph": return keepMineGraph(op as GraphOp, conflict);
    case "route": return keepMineRoute(op as RouteOp, conflict);
    case "newshot": return work ? keepMineShotRow(op as ShotRowOp, work) : op;
    case "l10n": return keepMineL10n(op as L10nOp, conflict);
    case "gen": return keepMineGen(op as GenOp, conflict);
  }
}

// ---------- 暂存与合并 ----------

const sameSet = (a: AnyChange, b: AnyChange): boolean => {
  if (a.res !== b.res || a.ops.length !== 1 || b.ops.length !== 1) return false;
  const x = a.ops[0]!;
  const y = b.ops[0]!;
  if (a.res === "l10n") {
    const p = x as L10nOp, q = y as L10nOp;
    return p.lang === q.lang && p.entry === q.entry;
  }
  if (a.res === "route" && b.res === "route") {
    if (a.line !== b.line) return false;
    const p = x as RouteOp, q = y as RouteOp;
    return (p.op === "route-set" && q.op === "route-set" && p.field === q.field)
      || (p.op === "stop-set" && q.op === "stop-set" && p.chapter === q.chapter && p.field === q.field);
  }
  if (x.op !== "set" || y.op !== "set" || a.res === "graph" || a.res === "route" || a.res === "newshot") return false;
  if (a.res === "shot" && b.res === "shot" && a.shot !== b.shot) return false;
  const tx = "target" in x ? x.target : (x as { entity: string }).entity;
  const ty = "target" in y ? y.target : (y as { entity: string }).entity;
  return jsonEqual(tx, ty) && (x as { field: string }).field === (y as { field: string }).field;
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

/** 章节路线的这个操作只和这一章有关(整条打开的不算) */
const touchesStop = (op: RouteOp, chapter: string): boolean =>
  op.op === "stop-set" ? op.chapter === chapter
    : op.op === "stop-add" || op.op === "stop-remove" ? op.stop.chapter === chapter
      : op.op === "link-add" || op.op === "link-remove" ? op.link.from === chapter || op.link.to === chapter
        : false;

/** 和这一批里的改动抵消:删的是刚加的章节、变量或设定条目(连同之后改它的项),或刚接上又断开的线;返回要一起去掉的项 */
function createdThenRemoved(staged: readonly StagedChange[], change: ChangeDraft): Set<number> | undefined {
  if (change.ops.length !== 1) return undefined;
  const op = change.ops[0]!;
  const out = new Set<number>();
  if (change.res === "project" && (op as ProjectOp).op === "delete") {
    const del = op as Extract<ProjectOp, { op: "delete" }>;
    const key = projectItemKey(del.list, del.old);
    staged.forEach((c, i) => {
      if (c.res !== "project" || c.ops.length !== 1) return;
      const x = c.ops[0]!;
      if (x.op === "insert" && x.list === del.list && projectItemKey(x.list, x.item) === key) out.add(i);
    });
    // 刚加的这一章在章节路线上的接线和设置一起去掉
    if (out.size && del.list === "chapters") staged.forEach((c, i) => { if (c.res === "route" && c.ops.some((x) => touchesStop(x, String(del.old.id)))) out.add(i); });
  }
  if (change.res === "codex" && (op as CodexOp).op === "remove") {
    const id = (op as Extract<CodexOp, { op: "remove" }>).entity;
    if (!staged.some((c) => c.res === "codex" && c.ops[0]!.op === "create" && c.ops[0]!.card.id === id)) return undefined;
    staged.forEach((c, i) => {
      if (c.res === "codex" && c.ops.some((x) => (x.op === "create" ? x.card.id : x.entity) === id)) out.add(i);
    });
  }
  // 刚接上又断开、刚断开又接回去的线:两项抵消
  if (change.res === "route" && ((op as RouteOp).op === "link-add" || (op as RouteOp).op === "link-remove")) {
    const now = op as Extract<RouteOp, { op: "link-add" | "link-remove" }>;
    const i = staged.findIndex((c) => {
      if (c.res !== "route" || c.line !== change.line || c.ops.length !== 1) return false;
      const x = c.ops[0]!;
      return (x.op === "link-add" || x.op === "link-remove") && x.op !== now.op && x.link.from === now.link.from && x.link.to === now.link.to;
    });
    if (i >= 0) out.add(i);
  }
  return out.size ? out : undefined;
}

/** 把一项新的改动并进已暂存的改动(见文件头的合并规则);nextId 给新的一项编号 */
export function mergeChange(staged: readonly StagedChange[], change: ChangeDraft, nextId: () => string): StagedChange[] {
  const cancel = createdThenRemoved(staged, change);
  if (cancel) return staged.filter((_, i) => !cancel.has(i));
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
    applied++;
    // 改的是这一批里新建的分镜:并进「新建分镜」那一项,存最后的样子
    const created = change.res === "shot" ? list.findIndex((c) => c.res === "newshot" && c.shot === change.shot && c.ops[0]!.op === "create") : -1;
    if (created >= 0) {
      const doc = shotDocOf(current, (change as { shot: string }).shot)!;
      const prev = list[created]! as Extract<StagedChange, { res: "newshot" }>;
      list = list.slice();
      list[created] = { ...prev, ops: [{ ...prev.ops[0]!, doc: doc as unknown as Record<string, unknown> }] };
      continue;
    }
    // 改的是这一批里刚打开的章节路线:并进「打开章节路线」那一项,存最后的样子
    const opened = change.res === "route" ? list.findIndex((c) => c.res === "route" && c.line === change.line && c.ops[c.ops.length - 1]!.op === "route-create") : -1;
    if (opened >= 0) {
      const route = current.project.storylines.find((l) => l.id === (change as { line: string }).line)?.route;
      const prev = list[opened]! as Extract<StagedChange, { res: "route" }>;
      list = list.slice();
      if (route) list[opened] = { ...prev, ops: [...prev.ops.slice(0, -1), { op: "route-create", route }] };
      else list.splice(opened, 1);
      continue;
    }
    list = mergeChange(list, change, nextId);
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
