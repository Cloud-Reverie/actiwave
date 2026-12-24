/**
 * 小秘书区(头像菜单里的「小秘书」)要读的数据:跨作品的对话列表、改动记录、各作品的创作备忘、用量。
 * 都只读创作者自己的;不提供清空全部对话(Cynthia 2026-12-20)。
 */
import { Injectable, NotFoundException } from "@nestjs/common";
import { and, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { ASSISTANT_OUTSIDE } from "@actiwave/api";
import type { AssistantChangeList, AssistantChangeRow, AssistantMemoView, AssistantThreadItem, AssistantThreadList, AssistantUsageView } from "@actiwave/api";
import { memoLines, readActionRecord, readSettings, turnLimits } from "@actiwave/assistant";
import { cAiUserPlans, cAssistantChangesets, cAssistantControl, cAssistantMemos, cAssistantMessages, cAssistantRuns, cAssistantThreads, cProjects } from "@actiwave/db";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { db } from "../../infra/db/client";
import { ChangesetService } from "./changesets";
import { threadView } from "./views";

const GROUP_KIND = { shot: "分镜", codex: "设定", project: "作品信息", graph: "剧情图", route: "章节路线", l10n: "译文" } as const;

/** 一批改动收成一句:「分镜「雾夜现场」：台词、情节描述；作品信息：简介」,多于两组的说「等 N 组」 */
export function changeSummary(items: { group: { res: keyof typeof GROUP_KIND; title: string }; field: string }[]): string {
  const groups: { label: string; fields: string[] }[] = [];
  for (const item of items) {
    // 章节路线那一组的名字里已经写了「章节路线」
    const label = item.group.res === "project" ? GROUP_KIND.project : item.group.res === "route" ? item.group.title : `${GROUP_KIND[item.group.res]}「${item.group.title}」`;
    const g = groups.find((x) => x.label === label);
    if (!g) groups.push({ label, fields: [item.field] });
    else if (!g.fields.includes(item.field)) g.fields.push(item.field);
  }
  const shown = groups.slice(0, 2).map((g) => `${g.label}：${g.fields.slice(0, 3).join("、")}${g.fields.length > 3 ? "等" : ""}`);
  return `${shown.join("；")}${groups.length > 2 ? `；另有 ${groups.length - 2} 组` : ""}`;
}

/** 北京时间的一个月 → [开始, 结束) */
export function monthRange(month: string): { start: Date; end: Date } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return { start: new Date(Date.UTC(y, m - 1, 1, -8)), end: new Date(Date.UTC(y, m, 1, -8)) };
}

export function currentMonth(now = new Date()): string {
  const bj = new Date(now.getTime() + 8 * 3_600_000);
  return `${bj.getUTCFullYear()}-${String(bj.getUTCMonth() + 1).padStart(2, "0")}`;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

@Injectable()
export class AssistantHomeService {
  constructor(private readonly changesets: ChangesetService) {}

  private async settingsOf(userId: string) {
    const [control] = await db.select().from(cAssistantControl).where(eq(cAssistantControl.id, "global"));
    const [plan] = await db.select({ planId: cAiUserPlans.planId }).from(cAiUserPlans).where(eq(cAiUserPlans.userId, userId));
    return { settings: readSettings(control?.settings).settings, planId: plan?.planId ?? null };
  }

  // ---------- 对话 ----------

  async threads(user: AuthUser, query: { projectId?: string; status: "active" | "archived"; q?: string; limit: number }): Promise<AssistantThreadList> {
    const where: SQL[] = [eq(cAssistantThreads.userId, user.id)];
    if (query.projectId === ASSISTANT_OUTSIDE) where.push(isNull(cAssistantThreads.projectId));
    else if (query.projectId) where.push(eq(cAssistantThreads.projectId, query.projectId));
    if (query.q) {
      const like = `%${escapeLike(query.q)}%`;
      where.push(or(
        ilike(cAssistantThreads.title, like),
        sql`exists (select 1 from c_assistant_messages m where m.thread_id = c_assistant_threads.id and m.role = 'user' and m.text ilike ${like})`,
      )!);
    }
    const grouped = await db.select({ status: cAssistantThreads.status, n: count() }).from(cAssistantThreads).where(and(...where)).groupBy(cAssistantThreads.status);
    const counts = { active: 0, archived: 0 };
    for (const g of grouped) counts[g.status] = Number(g.n);

    const rows = await db.select({ thread: cAssistantThreads, projectTitle: cProjects.title }).from(cAssistantThreads)
      .leftJoin(cProjects, eq(cProjects.id, cAssistantThreads.projectId))
      .where(and(...where, eq(cAssistantThreads.status, query.status)))
      .orderBy(desc(cAssistantThreads.updatedAt)).limit(query.limit);
    const ids = rows.map((r) => r.thread.id);
    if (!ids.length) return { items: [], counts };

    const [turns, spend, pending, replies] = await Promise.all([
      db.select({ id: cAssistantMessages.threadId, n: count() }).from(cAssistantMessages)
        .where(and(inArray(cAssistantMessages.threadId, ids), eq(cAssistantMessages.role, "user"), isNotNull(cAssistantMessages.text)))
        .groupBy(cAssistantMessages.threadId),
      db.select({
        id: cAssistantRuns.threadId,
        chat: sql<string>`coalesce(sum(${cAssistantRuns.chatMpt}), 0)`,
        creation: sql<string>`coalesce(sum(${cAssistantRuns.creationMpt}), 0)`,
      }).from(cAssistantRuns).where(inArray(cAssistantRuns.threadId, ids)).groupBy(cAssistantRuns.threadId),
      db.select({ id: cAssistantChangesets.threadId, n: count() }).from(cAssistantChangesets)
        .where(and(inArray(cAssistantChangesets.threadId, ids), eq(cAssistantChangesets.status, "pending")))
        .groupBy(cAssistantChangesets.threadId),
      db.selectDistinctOn([cAssistantMessages.threadId], { id: cAssistantMessages.threadId, text: cAssistantMessages.text }).from(cAssistantMessages)
        .where(and(inArray(cAssistantMessages.threadId, ids), eq(cAssistantMessages.role, "assistant"), isNotNull(cAssistantMessages.text), sql`${cAssistantMessages.text} <> ''`))
        .orderBy(cAssistantMessages.threadId, desc(cAssistantMessages.seq)),
    ]);
    const byId = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));
    const t = byId(turns), s = byId(spend), p = byId(pending), r = byId(replies);
    const items: AssistantThreadItem[] = rows.map(({ thread, projectTitle }) => ({
      ...threadView(thread),
      project: thread.projectId && projectTitle !== null ? { id: thread.projectId, title: projectTitle } : null,
      turns: Number(t.get(thread.id)?.n ?? 0),
      chatMpt: Number(s.get(thread.id)?.chat ?? 0),
      creationMpt: Number(s.get(thread.id)?.creation ?? 0),
      lastReply: oneLine(r.get(thread.id)?.text ?? "", 80),
      pendingChanges: Number(p.get(thread.id)?.n ?? 0),
    }));
    return { items, counts };
  }

  // ---------- 改动记录 ----------

  async changes(user: AuthUser, query: { status?: "pending" | "applied" | "discarded" | "undone"; projectId?: string; page: number; pageSize: number }): Promise<AssistantChangeList> {
    const where: SQL[] = [eq(cAssistantChangesets.userId, user.id)];
    if (query.projectId) where.push(eq(cAssistantChangesets.projectId, query.projectId));
    const grouped = await db.select({ status: cAssistantChangesets.status, n: count() }).from(cAssistantChangesets).where(and(...where)).groupBy(cAssistantChangesets.status);
    const counts = { pending: 0, applied: 0, discarded: 0, undone: 0 };
    for (const g of grouped) counts[g.status] = Number(g.n);
    if (query.status) where.push(eq(cAssistantChangesets.status, query.status));
    const total = query.status ? counts[query.status] : Object.values(counts).reduce((a, b) => a + b, 0);

    const rows = await db.select({ row: cAssistantChangesets, threadTitle: cAssistantThreads.title, projectTitle: cProjects.title }).from(cAssistantChangesets)
      .innerJoin(cAssistantThreads, eq(cAssistantThreads.id, cAssistantChangesets.threadId))
      .innerJoin(cProjects, eq(cProjects.id, cAssistantChangesets.projectId))
      .where(and(...where))
      .orderBy(desc(cAssistantChangesets.createdAt))
      .limit(query.pageSize).offset((query.page - 1) * query.pageSize);

    const { settings } = await this.settingsOf(user.id);
    const projects = [...new Set(rows.filter((r) => r.row.status === "applied").map((r) => r.row.projectId))];
    const undoable = new Set<string>();
    for (const id of projects) for (const x of await this.changesets.undoableIds(id, settings)) undoable.add(x);

    const items: AssistantChangeRow[] = rows.map(({ row, threadTitle, projectTitle }) => {
      const view = this.changesets.view(row, undoable.has(row.id));
      const canUndo = view.undoable && row.appliedAt;
      return {
        id: row.id, threadId: row.threadId, threadTitle, project: { id: row.projectId, title: projectTitle }, status: row.status,
        summary: changeSummary(view.items), count: view.items.length, auto: view.auto,
        createdAt: view.createdAt, appliedAt: view.appliedAt, undoneAt: view.undoneAt,
        undoUntil: canUndo ? new Date(row.appliedAt!.getTime() + settings.undoRetentionDays * 86_400_000).toISOString() : null,
      };
    });
    return { items, total, page: query.page, pageSize: query.pageSize, counts, undo: { days: settings.undoRetentionDays, keep: settings.undoKeepPerWork } };
  }

  // ---------- 创作备忘 ----------

  private async ownedProject(user: AuthUser, projectId: string) {
    const [project] = await db.select({ id: cProjects.id, title: cProjects.title }).from(cProjects).where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id)));
    if (!project) throw new NotFoundException("作品不存在(或不属于你)");
    return project;
  }

  /** 我所有作品的备忘:写过的在前(最近改的在前),其余按作品最近更新;最多 100 部 */
  async memos(user: AuthUser): Promise<{ items: AssistantMemoView[] }> {
    const rows = await db.select({ id: cProjects.id, title: cProjects.title, memo: cAssistantMemos.memo, memoAt: cAssistantMemos.updatedAt }).from(cProjects)
      .leftJoin(cAssistantMemos, and(eq(cAssistantMemos.projectId, cProjects.id), eq(cAssistantMemos.userId, user.id)))
      .where(eq(cProjects.ownerId, user.id))
      .orderBy(sql`(${cAssistantMemos.memo} is null or ${cAssistantMemos.memo} = '')`, sql`${cAssistantMemos.updatedAt} desc nulls last`, desc(cProjects.updatedAt))
      .limit(100);
    return { items: rows.map((r) => ({ project: { id: r.id, title: r.title }, memo: r.memo ?? "", updatedAt: r.memoAt?.toISOString() ?? null })) };
  }

  async memo(user: AuthUser, projectId: string): Promise<AssistantMemoView> {
    const project = await this.ownedProject(user, projectId);
    const [row] = await db.select().from(cAssistantMemos).where(and(eq(cAssistantMemos.userId, user.id), eq(cAssistantMemos.projectId, projectId)));
    return { project, memo: row?.memo ?? "", updatedAt: row?.updatedAt.toISOString() ?? null };
  }

  /** 整份替换;下一句对话开头告诉模型备忘改了(各对话按自己看到的那一版比较) */
  async putMemo(user: AuthUser, projectId: string, memo: string): Promise<AssistantMemoView> {
    const project = await this.ownedProject(user, projectId);
    const text = memoLines(memo).join("\n");
    const [row] = await db.insert(cAssistantMemos).values({ userId: user.id, projectId, memo: text, updatedAt: new Date() })
      .onConflictDoUpdate({ target: [cAssistantMemos.userId, cAssistantMemos.projectId], set: { memo: text, updatedAt: new Date() } }).returning();
    return { project, memo: row!.memo, updatedAt: row!.updatedAt.toISOString() };
  }

  // ---------- 用量 ----------

  async usage(user: AuthUser, query: { month?: string; projectId?: string; page: number; pageSize: number }): Promise<AssistantUsageView> {
    const month = query.month ?? currentMonth();
    const { start, end } = monthRange(month);
    const where: SQL[] = [eq(cAssistantRuns.userId, user.id), gte(cAssistantRuns.createdAt, start), lt(cAssistantRuns.createdAt, end)];
    if (query.projectId) where.push(eq(cAssistantRuns.projectId, query.projectId));

    const [totals] = await db.select({
      runs: count(),
      // 子查询里的列写全名:drizzle 在单表查询里不带表名,会被子查询的别名表接走
      turns: sql<string>`count(*) filter (where c_assistant_runs.action is null and exists (select 1 from c_assistant_messages m where m.run_id = c_assistant_runs.id and m.role = 'user'))`,
      chat: sql<string>`coalesce(sum(${cAssistantRuns.chatMpt}), 0)`,
      creation: sql<string>`coalesce(sum(${cAssistantRuns.creationMpt}), 0)`,
      generationRuns: sql<string>`count(*) filter (where ${cAssistantRuns.creationMpt} > 0)`,
    }).from(cAssistantRuns).where(and(...where));

    // 这个月应用、现在仍在作品里的(后来撤销的不算)
    const appliedWhere: SQL[] = [eq(cAssistantChangesets.userId, user.id), eq(cAssistantChangesets.status, "applied"), gte(cAssistantChangesets.appliedAt, start), lt(cAssistantChangesets.appliedAt, end)];
    if (query.projectId) appliedWhere.push(eq(cAssistantChangesets.projectId, query.projectId));
    const applied = await db.select({ row: cAssistantChangesets }).from(cAssistantChangesets).where(and(...appliedWhere));
    let appliedItems = 0;
    for (const { row } of applied) {
      appliedItems += this.changesets.view(row, false).items.filter((i) => ["applied", "kept", "undo_conflict", "missing", "locked"].includes(i.state)).length;
    }

    const rows = await db.select({ run: cAssistantRuns, threadTitle: cAssistantThreads.title, projectTitle: cProjects.title }).from(cAssistantRuns)
      .innerJoin(cAssistantThreads, eq(cAssistantThreads.id, cAssistantRuns.threadId))
      .leftJoin(cProjects, eq(cProjects.id, cAssistantRuns.projectId))
      .where(and(...where))
      .orderBy(desc(cAssistantRuns.createdAt))
      .limit(query.pageSize).offset((query.page - 1) * query.pageSize);

    const { settings, planId } = await this.settingsOf(user.id);
    const limits = turnLimits(settings, planId);
    return {
      month,
      totals: {
        runs: Number(totals?.runs ?? 0), turns: Number(totals?.turns ?? 0), chatMpt: Number(totals?.chat ?? 0), creationMpt: Number(totals?.creation ?? 0),
        generationRuns: Number(totals?.generationRuns ?? 0), appliedChangesets: applied.length, appliedItems,
      },
      limits: { maxSteps: limits.maxSteps, turnCostLimitMilli: limits.turnCostLimitMilli },
      items: rows.map(({ run, threadTitle, projectTitle }) => ({
        id: run.id, threadId: run.threadId, threadTitle, project: run.projectId && projectTitle !== null ? { id: run.projectId, title: projectTitle } : null,
        status: run.status, stopReason: run.stopReason, action: readActionRecord(run.action)?.kind ?? null, steps: run.steps,
        durationMs: run.startedAt && run.finishedAt ? Math.max(0, run.finishedAt.getTime() - run.startedAt.getTime()) : null,
        chatMpt: Number(run.chatMpt), creationMpt: Number(run.creationMpt), createdAt: run.createdAt.toISOString(),
      })),
      total: Number(totals?.runs ?? 0),
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}

const oneLine = (text: string, max: number) => {
  const line = text.replace(/[#*_`>]+/g, "").replace(/\s+/g, " ").trim();
  return [...line].length > max ? `${[...line].slice(0, max).join("")}…` : line;
};
