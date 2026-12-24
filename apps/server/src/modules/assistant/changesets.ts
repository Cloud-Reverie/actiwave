/**
 * 改动集(ADR-087):暂存落库、改动卡片的数据、应用、放弃、撤销。
 * - 一个对话最多一批待应用的改动(status pending),由正在跑的那一轮写;这一轮结束后用户在卡片上应用或放弃。
 * - 应用:锁住作品,在最新内容上先把整批试跑一遍(纯函数,不写库)。有冲突或被拒绝的项时一项都不写,卡片标出这些项,
 *   用户可以「跳过这些、应用其余」或让小秘书按最新内容重做。都对得上才写:分镜走分镜操作服务(写之前留恢复点),
 *   作品信息和设定条目直接写;作品的生成默认(第三期)按作品设置页的同一套规则检查后写;整批在一个事务里,任何一处写不进去就整批回滚。
 * - 撤销:逐项倒着做逆操作;之后被改过的项标成「撤销有冲突」,等用户选还原(用应用前的值覆盖现在的)还是保留现在的;
 *   目标已经不在了的项跳过。保留期按后台设置(天数、每部作品最近几批)。
 * - 应用、放弃、撤销和发起一轮用同一把按用户的锁,小秘书还在改的时候不能应用或撤销。
 * - 数据结构升级(内容迁移)时用 content-migration/assistant-changesets.ts:已应用的批次不能再撤销,待应用的作废。
 */
import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { readGenDefaults, type AssistantApplyResult, type AssistantChange, type AssistantChangeset, type AssistantChangeState, type AssistantUndoResult } from "@actiwave/api";
import {
  applyChange,
  changeLine,
  changesetIssues,
  directApplicable,
  describeChanges,
  invertChange,
  keepMineOp,
  l10nWrites,
  projectInfoOf,
  readSettings,
  settingText,
  shotDocOf,
  StagedChange,
  valueText,
  type AssistantSettings,
  type ChangeView,
  type WorkCopy,
} from "@actiwave/assistant";
import { jsonEqual, splitShotDoc, type OpOutcome, type ShotOp } from "@actiwave/canvas-model";
import { EntityCard, Graph, ProjectSelection, type Project, type Shot, type ShotBoard, type Storyline, type VariableDecl } from "@actiwave/dsl";
import { cAssistantChangesets, cAssistantControl, cAssistantRuns, cProjects, type CAssistantChangesetRow } from "@actiwave/db";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { log } from "../../common/log";
import { db } from "../../infra/db/client";
import { readChapters } from "../projects/chapters";
import { readRoute } from "../projects/chapter-route";
import { ProjectsRepository } from "../projects/projects.repository";
import { assistantL10nRows, ProjectsService } from "../projects/projects.service";
import { applyShotOps, readShotDoc } from "../projects/shot-ops";
import { musicFiles } from "./assets";

/** 改动集里存的操作格式;以后改形状时加一,数据结构升级时旧的批次按 lockAssistantChangesets 处理 */
export const CHANGESET_FORMAT = 1;

const ACTIVE_RUN = ["queued", "running", "waiting"] as const;

/** 一项的结局(应用前检查、应用、撤销各写一次) */
interface ItemMark {
  state: AssistantChangeState;
  current?: string | null;
  reason?: string | null;
}

/** diff 列:卡片上的各项、新带出来的问题、应用前检查的结局、告诉过模型的状态、升级时作废的原因 */
interface DiffDoc {
  items: ChangeView[];
  issues: string[];
  marks?: Record<string, ItemMark>;
  told?: string;
  discarded?: { upgrade: string; reason: string };
  /** 按直接应用模式自动应用的(ADR-088) */
  auto?: boolean;
}

/** undo 列:应用和撤销时各项的结局;升级后不能撤销的原因 */
interface UndoDoc {
  items: Record<string, ItemMark>;
  locked?: { upgrade: string; reason: string };
}

const readDiff = (raw: unknown): DiffDoc => {
  const d = (raw ?? {}) as Partial<DiffDoc>;
  return { ...d, items: Array.isArray(d.items) ? d.items : [], issues: Array.isArray(d.issues) ? d.issues : [] };
};
const readUndo = (raw: unknown): UndoDoc => {
  const u = (raw ?? {}) as Partial<UndoDoc>;
  return { ...u, items: u.items && typeof u.items === "object" ? u.items : {} };
};

const StagedList = z.array(StagedChange);

/** 库里的操作 → 改动列表;形状对不上(格式过期)时报 409 */
export function stagedOf(row: Pick<CAssistantChangesetRow, "ops" | "formatVersion">): StagedChange[] {
  const parsed = row.formatVersion === CHANGESET_FORMAT ? StagedList.safeParse(row.ops) : null;
  if (!parsed?.success) throw new ConflictException("这批改动的格式已经过期,不能再应用或撤销");
  return parsed.data;
}

/** 冲突时「现在的值」给人看:台词写成「谁:说什么」 */
function currentText(v: unknown): string | null {
  if (v && typeof v === "object" && !Array.isArray(v) && "text" in v && "speaker" in v) {
    const l = v as { speaker: unknown; text: unknown };
    return `${String(l.speaker)}:${String(l.text)}`;
  }
  if (v && typeof v === "object" && !Array.isArray(v) && "description" in v) return valueText((v as { description: unknown }).description);
  return valueText(v);
}

/** 冲突的那一处现在是什么:时长、配乐、音色这类写成卡片上的样子 */
function conflictText(change: StagedChange, at: number, value: unknown, work: WorkCopy): string | null {
  const text = settingText(change, at, value, work);
  return text === undefined ? currentText(value) : text;
}

function markOf(change: StagedChange, r: { outcome: Exclude<OpOutcome, { status: "applied" }>; at: number }, work: WorkCopy, phase: "apply" | "undo"): ItemMark {
  const { outcome } = r;
  if (outcome.status === "conflict") {
    return { state: phase === "apply" ? "conflict" : "undo_conflict", current: conflictText(change, r.at, outcome.current, work) };
  }
  if (outcome.rule === "target-missing") return { state: phase === "apply" ? "rejected" : "missing", reason: outcome.message };
  return { state: phase === "apply" ? "rejected" : "missing", reason: outcome.message };
}

/** 作品行 + 设定 + 分镜 + 剧情线 → 试跑用的作品(和 WorkSnapshots 读出来的同样取值:简介空串当没有、章节按 schema 读) */
function projectOf(row: typeof cProjects.$inferSelect, codex: EntityCard[], shots: Shot[], storylines: Storyline[]): Project {
  const chapters = readChapters(row.chapters);
  const selection = row.selection ? ProjectSelection.safeParse(row.selection) : null;
  return {
    schemaVersion: 1,
    meta: { title: row.title, tags: [], ...(row.synopsis ? { synopsis: row.synopsis } : {}), ...(row.narratorVoice ? { narratorVoice: row.narratorVoice } : {}) },
    premise: row.premise,
    style: { prompt: row.stylePrompt },
    variables: (row.variables as VariableDecl[]) ?? [],
    codex,
    ...(selection?.success ? { selection: selection.data } : {}),
    storylines,
    shots,
    ...(chapters ? { chapters } : {}),
  } as Project;
}

/**
 * 锁住的最新内容:整部作品(删除前查引用、剧情图校验都要看全部)。调用方已经锁住作品行,
 * 分镜操作、剧情图保存也都先锁作品行,所以这里读到的到写入时都不会变;这批改动涉及的分镜另外锁行(拿版本号)。
 */
interface LiveWork {
  work: WorkCopy;
  codexRevisions: Map<string, number>;
  shotRevisions: Map<string, number>;
  storylineVersions: Map<string, number>;
  /** 章节路线有自己的版本号(ADR-097) */
  routeVersions: Map<string, number>;
}

async function loadLive(repo: ProjectsRepository, projectId: string, changes: readonly StagedChange[]): Promise<LiveWork> {
  const row = await repo.findById(projectId);
  if (!row) throw new NotFoundException("作品不存在(或不属于你)");
  const codexRows = await repo.listCodex(projectId);
  const codexRevisions = new Map(codexRows.map((r) => [r.slug, r.revision]));
  const codex = codexRows.flatMap((r) => {
    const parsed = EntityCard.safeParse(r.doc);
    return parsed.success ? [parsed.data] : [];
  });
  const lockedShots = new Map<string, { doc: unknown; board: unknown; revision: number }>();
  for (const slug of new Set(changes.flatMap((c) => (c.res === "shot" || c.res === "newshot" ? [c.shot] : [])))) {
    const raw = await repo.lockShotRow(projectId, slug);
    if (raw) lockedShots.set(slug, raw); // 分镜已经删了:试跑时这一项报「目标不在了」
  }
  const shots: Shot[] = [];
  const boards: Record<string, ShotBoard> = {};
  const shotRevisions = new Map<string, number>();
  for (const r of await repo.listShotRows(projectId)) {
    const raw = lockedShots.get(r.id) ?? r;
    const { shot, board } = splitShotDoc(readShotDoc(r.id, raw));
    shots.push(shot);
    boards[r.id] = board;
    shotRevisions.set(r.id, raw.revision);
  }
  const storylineVersions = new Map<string, number>();
  const routeVersions = new Map<string, number>();
  const chapters = readChapters(row.chapters);
  const shotById = new Map(shots.map((s) => [s.id, s]));
  const storylines = (await repo.listStorylineRows(projectId)).flatMap((l) => {
    const graph = Graph.safeParse(l.doc);
    if (!graph.success) return []; // 旧格式的线:改它的项报「目标不在了」
    storylineVersions.set(l.storylineSlug, l.version);
    routeVersions.set(l.storylineSlug, l.routeVersion);
    const route = readRoute(l.route, { chapters, graph: graph.data, shotOf: (id) => shotById.get(id) });
    return [{ id: l.storylineSlug, title: l.title, graph: graph.data, ...(route ? { route } : {}) }];
  });
  // 改译文的项:带上语言设置和译文(只按条目名找译文,不需要知道哪些拍放视频)
  const l10n = changes.some((c) => c.res === "l10n") ? await assistantL10nRows(repo, projectId, row) : undefined;
  // 改配乐的项:冲突时要写出现在是哪个文件
  const music = changes.some((c) => c.res === "shot" && c.ops.some((o) => o.op === "set" && o.field === "bgm")) ? await musicFiles(repo.conn, projectId) : undefined;
  const work: WorkCopy = { project: projectOf(row, codex, shots, storylines), boards, ...(l10n ? { l10n } : {}), genDefaults: readGenDefaults(row.genDefaults), ...(music ? { music } : {}) };
  return { work, codexRevisions, shotRevisions, storylineVersions, routeVersions };
}

/** 作品的生成默认写入前的检查(作品设置页的同一套规则);撤销时放回原来的值,不查 */
type GenCheck = (next: NonNullable<WorkCopy["genDefaults"]>) => Promise<NonNullable<WorkCopy["genDefaults"]>>;

/**
 * 把试跑通过的改动写进库(在调用方的事务里)。live 是写之前的内容,next 是这些改动都做完之后的内容。
 * - 分镜:同一镜的操作按先后合成一次,走分镜操作服务(先留恢复点);新建的分镜插一行,撤销新建删这一行。
 * - 剧情图:改到的线先把改之前的图存进历史(标明是小秘书改之前),再整图保存(版本号对得上才写)。
 * - 章节路线(ADR-097):整条写回,用它自己的版本号,不动剧情图。
 * - 作品信息:写改到的那几列;设定条目:按前后对比更新、新建或删除;译文:按前后对比写改了的行、删掉去掉的行。
 * - 作品的生成默认:应用时按 checkGen 检查(模型下线了、档没了就整批不写,报出原因);撤销时不传 checkGen,原样放回。
 */
async function writeChanges(repo: ProjectsRepository, userId: string, projectId: string, live: LiveWork, next: WorkCopy, changes: readonly StagedChange[], checkGen?: GenCheck): Promise<void> {
  const changed = () => new ConflictException("写入时作品又被改了,这批改动一项都没有写入,请再试一次");

  // 先写作品信息:分镜归章要查这一章在不在(同一批里新加的章)
  const projectTargets = new Set(changes.flatMap((c) => (c.res === "project" ? c.ops.map((o) => (o.op === "set" ? o.target.kind : o.list === "chapters" ? "chapter" : "variable")) : [])));
  if (projectTargets.size > 0) {
    const info = projectInfoOf(next.project);
    const fields: Parameters<ProjectsRepository["update"]>[1] = {};
    if (projectTargets.has("project")) Object.assign(fields, { title: info.title, synopsis: info.synopsis ?? null, premise: info.premise, stylePrompt: info.stylePrompt, narratorVoice: info.narratorVoice ?? null });
    if (projectTargets.has("chapter")) fields.chapters = info.chapters ?? null;
    if (projectTargets.has("variable")) fields.variables = info.variables;
    if (!(await repo.update(projectId, fields))) throw changed();
  }

  const rows = new Map<string, "create" | "remove">();
  for (const c of changes) if (c.res === "newshot") rows.set(c.shot, c.ops[0]!.op);
  for (const [slug, op] of rows) {
    const existed = live.work.project.shots.some((s) => s.id === slug);
    const doc = shotDocOf(next, slug);
    if (op === "create" && doc && !existed) {
      const { shot, board } = splitShotDoc(doc);
      await repo.createShot(projectId, { slug, title: shot.title ?? null, doc: shot, board });
    } else if (op === "remove" && !doc && existed) {
      if (!(await repo.deleteShot(projectId, slug, live.shotRevisions.get(slug) ?? -1))) throw changed();
    }
  }

  const shotOps = new Map<string, ShotOp[]>();
  for (const c of changes) if (c.res === "shot") shotOps.set(c.shot, [...(shotOps.get(c.shot) ?? []), ...c.ops]);
  for (const [slug, ops] of shotOps) {
    const r = await applyShotOps(repo, { projectId, slug, userId, ops, restorePoint: "assistant" });
    if (r.outcomes.some((o) => o.status !== "applied")) throw changed();
  }

  for (const line of new Set(changes.flatMap((c) => (c.res === "graph" ? [c.line] : [])))) {
    const before = live.work.project.storylines.find((l) => l.id === line);
    const after = next.project.storylines.find((l) => l.id === line);
    if (!before || !after) throw changed();
    if (jsonEqual(before.graph, after.graph)) continue;
    await repo.appendHistory(projectId, line, before.graph, { source: "manual", createdBy: userId, by: "assistant" });
    if (!(await repo.saveGraph(projectId, line, after.graph, live.storylineVersions.get(line) ?? -1))) throw changed();
  }

  const shotById = new Map(next.project.shots.map((s) => [s.id, s]));
  for (const line of new Set(changes.flatMap((c) => (c.res === "route" ? [c.line] : [])))) {
    const before = live.work.project.storylines.find((l) => l.id === line);
    const after = next.project.storylines.find((l) => l.id === line);
    if (!before || !after) throw changed();
    // 和路线页保存时一样:先去掉已经不成立的部分(同一批里删掉的章、挪走的开头)
    const route = readRoute(after.route, { chapters: next.project.chapters, graph: after.graph, shotOf: (id) => shotById.get(id) });
    if (jsonEqual(before.route ?? null, route)) continue;
    if (!(await repo.saveRoute(projectId, line, route, live.routeVersions.get(line) ?? -1))) throw changed();
  }

  if (changes.some((c) => c.res === "gen") && !jsonEqual(live.work.genDefaults ?? {}, next.genDefaults ?? {})) {
    const gen = next.genDefaults ?? {};
    const genDefaults = checkGen ? await checkGen(gen) : gen;
    if (!(await repo.update(projectId, { genDefaults }))) throw changed();
  }

  for (const lang of new Set(changes.flatMap((c) => (c.res === "l10n" ? c.ops.map((o) => o.lang) : [])))) {
    const { upserts, removes } = l10nWrites(live.work.l10n, next.l10n, lang);
    if (!upserts.length && !removes.length) continue;
    await repo.saveLocalizations(projectId, lang, upserts.map((r) => ({
      key: r.key, kind: "text" as const, value: r.value, source: r.source, speech: false, origin: r.origin ?? "ai", reviewed: r.reviewed ?? true,
    })), removes, userId);
  }

  const entities = new Set(changes.flatMap((c) => (c.res === "codex" ? c.ops.map((o) => (o.op === "create" ? o.card.id : o.entity)) : [])));
  for (const id of entities) {
    const before = live.work.project.codex.find((c) => c.id === id);
    const after = next.project.codex.find((c) => c.id === id);
    if (before && after) {
      if (jsonEqual(before, after)) continue;
      const ok = await repo.updateCodex(projectId, id, { name: after.name, doc: after }, live.codexRevisions.get(id) ?? -1);
      if (!ok) throw changed();
    } else if (after) {
      await repo.createCodex(projectId, { slug: id, type: after.type, name: after.name, doc: after });
    } else if (before) {
      if (!(await repo.deleteCodex(projectId, id))) throw changed();
    }
  }
}

/** 一批改动在给定内容上逐项试跑:各项的结局和跑完之后的内容(没跑通的项跳过、不影响后面的项) */
function tryAll(work: WorkCopy, changes: readonly StagedChange[]): { work: WorkCopy; marks: Map<string, ItemMark>; ok: StagedChange[] } {
  let current = work;
  const marks = new Map<string, ItemMark>();
  const ok: StagedChange[] = [];
  for (const change of changes) {
    const r = applyChange(current, change);
    if (r.outcome.status === "applied") {
      current = r.work;
      ok.push(change);
      marks.set(change.id, { state: "applied" });
    } else {
      marks.set(change.id, markOf(change, { outcome: r.outcome, at: r.at }, current, "apply"));
    }
  }
  return { work: current, marks, ok };
}

@Injectable()
export class ChangesetService {
  constructor(private readonly projects: ProjectsService) {}

  async settings(): Promise<AssistantSettings> {
    const [row] = await db.select().from(cAssistantControl).where(eq(cAssistantControl.id, "global"));
    return readSettings(row?.settings).settings;
  }

  // ---------- 卡片 ----------

  /** 这部作品里现在还能撤销的批次:保留期内、最近几批之内、没有被升级锁住、还有已应用的项 */
  async undoableIds(projectId: string, settings?: AssistantSettings): Promise<Set<string>> {
    const s = settings ?? (await this.settings());
    const cutoff = Date.now() - s.undoRetentionDays * 86_400_000;
    const rows = await db.select({ id: cAssistantChangesets.id, status: cAssistantChangesets.status, appliedAt: cAssistantChangesets.appliedAt, undo: cAssistantChangesets.undo })
      .from(cAssistantChangesets)
      .where(and(eq(cAssistantChangesets.projectId, projectId), isNotNull(cAssistantChangesets.appliedAt)))
      .orderBy(desc(cAssistantChangesets.appliedAt))
      .limit(s.undoKeepPerWork);
    return new Set(rows.filter((r) => {
      if (r.status !== "applied" || !r.appliedAt || r.appliedAt.getTime() < cutoff) return false;
      const undo = readUndo(r.undo);
      return !undo.locked && Object.values(undo.items).some((m) => m.state === "applied" || m.state === "undo_conflict");
    }).map((r) => r.id));
  }

  view(row: CAssistantChangesetRow, undoable: boolean): AssistantChangeset {
    const diff = readDiff(row.diff);
    const undo = readUndo(row.undo);
    const marks = row.status === "pending" ? diff.marks ?? {} : undo.items;
    const items: AssistantChange[] = diff.items.map((v) => {
      const m = marks[v.id];
      let state: AssistantChangeState = m?.state ?? (row.status === "applied" ? "applied" : row.status === "undone" ? "undone" : "pending");
      let reason = m?.reason ?? null;
      if (undo.locked && (state === "applied" || state === "undo_conflict")) {
        state = "locked";
        reason = undo.locked.reason;
      }
      if (row.status === "discarded" && diff.discarded) reason = diff.discarded.reason;
      return { ...v, state, current: m?.current ?? null, reason };
    });
    return {
      id: row.id, threadId: row.threadId, runId: row.runId, status: row.status, items, issues: diff.issues, undoable, auto: !!diff.auto,
      createdAt: row.createdAt.toISOString(), appliedAt: row.appliedAt?.toISOString() ?? null, undoneAt: row.undoneAt?.toISOString() ?? null,
    };
  }

  /** 一个对话的改动卡片(按创建先后,最近 20 批) */
  async forThread(threadId: string, projectId: string | null): Promise<AssistantChangeset[]> {
    const rows = (await db.select().from(cAssistantChangesets).where(eq(cAssistantChangesets.threadId, threadId))
      .orderBy(desc(cAssistantChangesets.createdAt)).limit(20)).reverse();
    if (!rows.length) return [];
    const undoable = projectId && rows.some((r) => r.status === "applied") ? await this.undoableIds(projectId) : new Set<string>();
    return rows.map((r) => this.view(r, undoable.has(r.id)));
  }

  /** 后台审计:记在某一轮名下的改动集(按创建先后) */
  async forRun(runId: string, projectId: string | null): Promise<AssistantChangeset[]> {
    const rows = await db.select().from(cAssistantChangesets).where(eq(cAssistantChangesets.runId, runId)).orderBy(asc(cAssistantChangesets.createdAt));
    if (!rows.length) return [];
    const undoable = projectId && rows.some((r) => r.status === "applied") ? await this.undoableIds(projectId) : new Set<string>();
    return rows.map((r) => this.view(r, undoable.has(r.id)));
  }

  async pendingOf(threadId: string): Promise<CAssistantChangesetRow | null> {
    const [row] = await db.select().from(cAssistantChangesets)
      .where(and(eq(cAssistantChangesets.threadId, threadId), eq(cAssistantChangesets.status, "pending")))
      .orderBy(desc(cAssistantChangesets.createdAt)).limit(1);
    return row ?? null;
  }

  /**
   * 写下这个对话的暂存改动(一轮里每次写类工具之后、发起一轮时去掉对不上的项之后)。
   * base 是作品现在的内容,work 是做完这些改动之后的。改动清空了就删掉这一批。
   */
  async savePending(input: { threadId: string; projectId: string; userId: string; runId: string; base: WorkCopy; work: WorkCopy; staged: StagedChange[] }): Promise<AssistantChangeset | null> {
    const existing = await this.pendingOf(input.threadId);
    if (!input.staged.length) {
      if (existing) await db.delete(cAssistantChangesets).where(eq(cAssistantChangesets.id, existing.id));
      return null;
    }
    const diff: DiffDoc = {
      items: describeChanges(input.base, input.work, input.staged),
      issues: changesetIssues(input.base.project, input.work.project),
    };
    const values = { ops: input.staged, diff, runId: input.runId, formatVersion: CHANGESET_FORMAT };
    const [row] = existing
      ? await db.update(cAssistantChangesets).set(values).where(eq(cAssistantChangesets.id, existing.id)).returning()
      : await db.insert(cAssistantChangesets).values({ ...values, threadId: input.threadId, projectId: input.projectId, userId: input.userId, status: "pending" }).returning();
    return this.view(row!, false);
  }

  /**
   * 发起新一轮之前要告诉模型的:上一批改动后来怎样了(应用、放弃、撤销),每个状态只说一次。
   * 说过的记在 diff.told 里。
   */
  async statusNotes(threadId: string): Promise<string[]> {
    const rows = await db.select().from(cAssistantChangesets)
      .where(and(eq(cAssistantChangesets.threadId, threadId), inArray(cAssistantChangesets.status, ["applied", "discarded", "undone"])))
      .orderBy(asc(cAssistantChangesets.createdAt));
    const notes: string[] = [];
    for (const row of rows) {
      const diff = readDiff(row.diff);
      if (diff.told === row.status) continue;
      const undo = readUndo(row.undo);
      const count = (state: AssistantChangeState) => Object.values(undo.items).filter((m) => m.state === state).length;
      const total = diff.items.length;
      if (row.status === "applied" && diff.auto) {
        notes.push(`你上一轮暂存的修改(${total} 处)全是文字修改,已经按用户开着的「直接应用」自动写进作品;用户可以在卡片上撤销。`);
      } else if (row.status === "applied") {
        const skipped = count("skipped");
        notes.push(`你之前暂存的一批修改(${total} 处)用户已经应用了${skipped ? `,其中 ${skipped} 处因为和最新内容对不上被跳过,没有写进作品` : ""}。`);
      } else if (row.status === "discarded") {
        notes.push(diff.discarded
          ? `你之前暂存的一批修改(${total} 处)因为系统升级作废了,没有写进作品;需要的话按最新内容重新改。`
          : `你之前暂存的一批修改(${total} 处)用户放弃了,没有写进作品。`);
      } else {
        const kept = count("kept") + count("missing");
        notes.push(`用户撤销了之前应用的一批修改(${total} 处),作品回到了修改之前的样子${kept ? `;其中 ${kept} 处保留了后来的内容` : ""}。`);
      }
      await db.update(cAssistantChangesets).set({ diff: { ...diff, told: row.status } }).where(eq(cAssistantChangesets.id, row.id));
    }
    return notes;
  }

  /**
   * 发起新一轮之前:待应用的改动在最新内容上重放,对不上的项(之后有人改过同一处)从这一批里去掉,
   * 返回去掉了哪些(给模型的说明)。base 是作品现在的内容。
   */
  async dropStale(row: CAssistantChangesetRow, base: WorkCopy): Promise<string[]> {
    const staged = stagedOf(row);
    let current = base;
    const kept: StagedChange[] = [];
    const dropped: string[] = [];
    const items = new Map(readDiff(row.diff).items.map((v) => [v.id, v]));
    for (const change of staged) {
      const r = applyChange(current, change);
      if (r.outcome.status === "applied") {
        current = r.work;
        kept.push(change);
      } else {
        const v = items.get(change.id);
        dropped.push(v ? changeLine(v) : change.id);
      }
    }
    if (dropped.length) {
      await this.savePending({ threadId: row.threadId, projectId: row.projectId, userId: row.userId, runId: row.runId, base, work: current, staged: kept });
    }
    return dropped;
  }

  // ---------- 应用、放弃、撤销 ----------

  private async owned(user: Pick<AuthUser, "id">, id: string): Promise<CAssistantChangesetRow> {
    const [row] = await db.select().from(cAssistantChangesets).where(and(eq(cAssistantChangesets.id, id), eq(cAssistantChangesets.userId, user.id)));
    if (!row) throw new NotFoundException("改动不存在(或不属于你)");
    return row;
  }

  /**
   * 在按用户的锁(和发起一轮同一把)和作品行锁之下做事:先拿用户锁再锁作品,
   * 和发起一轮(用户锁之后插运行记录,外键会碰作品行)的先后一致,不会互相等死。
   */
  private async locked<T>(user: Pick<AuthUser, "id">, row: CAssistantChangesetRow, work: (repo: ProjectsRepository, fresh: CAssistantChangesetRow) => Promise<T>): Promise<T> {
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`assistant:${user.id}`}))`);
      await tx.select({ id: cProjects.id }).from(cProjects).where(eq(cProjects.id, row.projectId)).for("update");
      const [fresh] = await tx.select().from(cAssistantChangesets).where(eq(cAssistantChangesets.id, row.id)).for("update");
      if (!fresh) throw new NotFoundException("改动不存在(或不属于你)");
      const [active] = await tx.select({ id: cAssistantRuns.id }).from(cAssistantRuns)
        .where(and(eq(cAssistantRuns.threadId, fresh.threadId), inArray(cAssistantRuns.status, [...ACTIVE_RUN]))).limit(1);
      if (active) throw new ConflictException("小秘书还在改,等这一轮结束再操作");
      return work(new ProjectsRepository(tx as unknown as typeof db, true), fresh);
    });
  }

  /**
   * 应用一批改动。auto = 直接应用模式在一轮结束时自动应用(ADR-088):有一项对不上就整批留着等用户,不跳过;应用了的记上 auto。
   */
  async apply(user: Pick<AuthUser, "id">, id: string, opts: { skipConflicts?: boolean; auto?: boolean }): Promise<AssistantApplyResult> {
    const row = await this.owned(user, id);
    return this.locked(user, row, async (repo, fresh) => {
      if (fresh.status !== "pending") throw new ConflictException("这批改动已经处理过了");
      const staged = stagedOf(fresh);
      const live = await loadLive(repo, fresh.projectId, staged);
      const tried = tryAll(live.work, staged);
      const blocked = staged.filter((c) => tried.marks.get(c.id)?.state !== "applied");
      const diff = readDiff(fresh.diff);
      if (opts.auto && blocked.length) return { applied: false, changeset: this.view(fresh, false) };
      if (tried.ok.length === 0 || (blocked.length && !opts.skipConflicts)) {
        const [saved] = await repo.conn.update(cAssistantChangesets)
          .set({ diff: { ...diff, marks: Object.fromEntries([...tried.marks].filter(([, m]) => m.state !== "applied")) } })
          .where(eq(cAssistantChangesets.id, fresh.id)).returning();
        return { applied: false, changeset: this.view(saved!, false) };
      }
      await writeChanges(repo, user.id, fresh.projectId, live, tried.work, tried.ok, (gen) => this.projects.checkedGenDefaults(gen));
      const items = Object.fromEntries([...tried.marks].map(([k, m]) => [k, m.state === "applied" ? m : { ...m, state: "skipped" as const }]));
      const { marks: _marks, ...rest } = diff;
      const [saved] = await repo.conn.update(cAssistantChangesets)
        .set({ status: "applied", appliedAt: new Date(), diff: opts.auto ? { ...rest, auto: true } : rest, undo: { items } satisfies UndoDoc })
        .where(eq(cAssistantChangesets.id, fresh.id)).returning();
      return { applied: true, changeset: this.view(saved!, true) };
    });
  }

  /**
   * 直接应用模式(ADR-088):一轮结束后,这一轮改到的那一批待应用改动全是文字修改就自动应用。
   * 有结构改动、对不上的项,或者别的情况没应用成的,整批留着等用户;返回应用后的卡片(没应用为 null)。
   */
  async autoApply(userId: string, threadId: string, runId: string): Promise<AssistantChangeset | null> {
    const pending = await this.pendingOf(threadId);
    // 只管这一轮改到的那一批:之前留下、这一轮没碰的照旧等用户
    if (!pending || pending.runId !== runId || !directApplicable(stagedOf(pending))) return null;
    try {
      const r = await this.apply({ id: userId }, pending.id, { auto: true });
      return r.applied ? r.changeset : null;
    } catch (err) {
      log.warn(`小秘书直接应用没成: ${err instanceof Error ? err.message : String(err)}`, { threadId, changesetId: pending.id });
      return null;
    }
  }

  async discard(user: AuthUser, id: string): Promise<AssistantChangeset> {
    const row = await this.owned(user, id);
    return this.locked(user, row, async (repo, fresh) => {
      if (fresh.status !== "pending") throw new ConflictException("这批改动已经处理过了");
      const { marks: _marks, ...diff } = readDiff(fresh.diff);
      const [saved] = await repo.conn.update(cAssistantChangesets).set({ status: "discarded", diff }).where(eq(cAssistantChangesets.id, fresh.id)).returning();
      return this.view(saved!, false);
    });
  }

  /**
   * 撤销:倒着逐项做逆操作。这一处之后又被改过的,按 decisions 处理:restore 用应用前的值覆盖现在的,keep 保留现在的;
   * 没给决定的标成「撤销有冲突」,其余照常撤销。全部处理完这一批才算撤销完。
   */
  async undo(user: AuthUser, id: string, decisions: Record<string, "restore" | "keep">): Promise<AssistantUndoResult> {
    const row = await this.owned(user, id);
    const settings = await this.settings();
    return this.locked(user, row, async (repo, fresh) => {
      if (fresh.status !== "applied") throw new ConflictException(fresh.status === "undone" ? "这批改动已经撤销过了" : "这批改动还没有应用");
      if (!(await this.undoableIds(fresh.projectId, settings)).has(fresh.id)) throw new ConflictException("这批改动已经过了撤销期限,或系统升级后不能再撤销");
      const staged = stagedOf(fresh);
      const undo = readUndo(fresh.undo);
      const live = await loadLive(repo, fresh.projectId, staged);
      let current = live.work;
      const written: StagedChange[] = [];
      const items = { ...undo.items };
      for (const change of [...staged].reverse()) {
        const mark = items[change.id];
        if (mark?.state !== "applied" && mark?.state !== "undo_conflict") continue;
        let inverse = invertChange(change);
        let r = applyChange(current, inverse);
        // 撤销有冲突:按用户的决定处理;还原 = 逐个把逆操作的旧值换成现在的值再做
        if (r.outcome.status === "conflict" && decisions[change.id] === "restore") {
          for (let guard = 0; guard <= inverse.ops.length && r.outcome.status === "conflict"; guard++) {
            const ops = inverse.ops.slice() as Array<(typeof inverse.ops)[number]>;
            ops[r.at] = keepMineOp(change.res, ops[r.at]!, r.outcome, current) as never;
            inverse = { ...inverse, ops } as StagedChange;
            r = applyChange(current, inverse);
          }
        }
        if (r.outcome.status === "applied") {
          current = r.work;
          written.push(inverse);
          items[change.id] = { state: "undone" };
        } else if (r.outcome.status === "conflict" && decisions[change.id] === "keep") {
          items[change.id] = { state: "kept", current: conflictText(inverse, r.at, r.outcome.current, current) };
        } else {
          items[change.id] = markOf(inverse, { outcome: r.outcome, at: r.at }, current, "undo");
        }
      }
      if (written.length) await writeChanges(repo, user.id, fresh.projectId, live, current, written);
      const done = !Object.values(items).some((m) => m.state === "undo_conflict");
      const [saved] = await repo.conn.update(cAssistantChangesets)
        .set({ undo: { ...undo, items } satisfies UndoDoc, ...(done ? { status: "undone" as const, undoneAt: new Date() } : {}) })
        .where(eq(cAssistantChangesets.id, fresh.id)).returning();
      return { done, changeset: this.view(saved!, !done) };
    });
  }
}
