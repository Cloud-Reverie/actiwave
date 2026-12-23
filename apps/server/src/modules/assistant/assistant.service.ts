/**
 * 小秘书的对话、运行、偏好与设置(ADR-086)。
 * - 发起一轮只建运行记录、把用户的话落库,交给执行器;请求立即返回,循环不绑在连接上。
 * - 同一个对话严格串行;同一个用户同时在跑的轮数有上限(后台设置,默认 1)。
 * - 循环在哪里跑看执行器(ADR-090):worker 形态下这里只排队、读事件表,worker 领走后每 10 秒更新心跳;
 *   领走了却超过 60 秒没心跳的(worker 崩了)标为 interrupted,用户回来可以接着跑。部署时 worker 让出的轮次重新排队,不算打断。
 *   进程内形态下,进程重启或部署打断的轮次同样靠心跳判定。
 * - 总开关默认关;关着时新对话和新一轮都不受理(正在跑的照常跑完)。
 */
import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, max, ne, notInArray, or, sql } from "drizzle-orm";
import type { AssistantActionConfirm, AssistantActionState, AssistantAdminSettings, AssistantEvent, AssistantRun, AssistantStatus, AssistantThread, AssistantThreadDetail } from "@actiwave/api";
import {
  AssistantSettingsPatchSchema, buildWorkContext, composeUserMessage, cueLines, memoBlock, memoChangedNote, readSettings, SYSTEM_PROMPT_VERSION, turnLimits, viewHistory, workOverview,
  type AssistantSettings, type MediaAnswers, type UiCue,
} from "@actiwave/assistant";
import { cAiUserPlans, cAssistantCompactions, cAssistantControl, cAssistantMemos, cAssistantMessages, cAssistantPrefs, cAssistantRuns, cAssistantThreads, cProjects, users, type CAssistantRunRow, type CAssistantThreadRow } from "@actiwave/db";
import type { z } from "zod";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { db } from "../../infra/db/client";
import { log } from "../../common/log";
import { LlmService } from "../llm/llm.service";
import { ChangesetService } from "./changesets";
import { ActionService, actionStateOf } from "./actions";
import { AssistantExecutor } from "./executor";
import { appendEvents } from "./event-log";
import { KERNEL_PROTOCOLS } from "./models";
import { ASSISTANT_SKILL } from "./metering";
import { CodexLinkService } from "../codex-link/codex-link.service";
import { displayMessages, runView, threadView } from "./views";
import { WorkSnapshots } from "./work";
import { AssistantPersonasService, type UserVoice } from "./personas";

const ACTIVE = ["queued", "running", "waiting"] as const;
/** 可以接着跑的结局:被打断、出错、停止,以及到了步数或费用上限、模型还没回答完的 */
const RESUMABLE = ["interrupted", "failed", "cancelled"];
const RESUMABLE_STOPS = ["max_steps", "cost_limit"];
/** 动作轮(确认卡的执行、取消)不能「接着跑」:它不调模型,要再做就让小秘书再提一次 */
const resumable = (run: { status: string; stopReason: string | null; action: unknown }) =>
  run.action == null && (RESUMABLE.includes(run.status) || (run.status === "completed" && RESUMABLE_STOPS.includes(run.stopReason ?? "")));
/** 心跳超过这么久没更新的轮次视为被打断 */
const STALE_MS = 60_000;

/** worker 形态:排队这么久还没人领(worker 一直不在)的标为 interrupted */
const QUEUED_TOO_LONG_MS = 30 * 60_000;
/** worker 形态:库里这一轮已经结束、事件表里却迟迟没有结局时,等这么久再从库里补一条 */
const END_GRACE_MS = 5_000;

const titleOf = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return [...line].length > 20 ? `${[...line].slice(0, 20).join("")}…` : line;
};

@Injectable()
export class AssistantService implements OnModuleInit, OnModuleDestroy {
  private timers: ReturnType<typeof setInterval>[] = [];

  constructor(
    private readonly executor: AssistantExecutor,
    private readonly llm: LlmService,
    private readonly works: WorkSnapshots,
    private readonly changesets: ChangesetService,
    private readonly actions: ActionService,
    private readonly personas: AssistantPersonasService,
    private readonly codexLink: CodexLinkService,
  ) {}

  onModuleInit() {
    void this.sweep();
    this.timers = [setInterval(() => void this.sweep(), 60_000)];
    if (this.executor.mode === "inline") {
      this.timers.push(
        setInterval(() => void this.heartbeat(), 10_000),
        // 小秘书发起的配音生成好之后写回台词(ADR-089);worker 形态下由 worker 做
        setInterval(() => void this.actions.media.followVoices().catch((err) => log.warn(`小秘书配音写回失败: ${String(err)}`)), 10_000),
      );
    }
    for (const t of this.timers) t.unref();
  }

  onModuleDestroy() {
    for (const t of this.timers) clearInterval(t);
  }

  /** 这个进程里排队和在跑的轮次:更新心跳 */
  private async heartbeat() {
    const ids = this.executor.liveRunIds();
    if (!ids.length) return;
    await db.update(cAssistantRuns).set({ heartbeatAt: new Date() }).where(and(inArray(cAssistantRuns.id, ids), inArray(cAssistantRuns.status, [...ACTIVE])))
      .catch((err) => log.warn(`小秘书心跳更新失败: ${String(err)}`));
  }

  /**
   * 心跳超时的轮次标为被打断。进程内形态:排队和在跑的都看心跳(排队也在进程内存里)。
   * worker 形态:只看被领走的;没人领的在库里排着,worker 起来就会领,排了 30 分钟还没人领才算打断。
   */
  async sweep() {
    const cutoff = new Date(Date.now() - STALE_MS).toISOString();
    const beat = sql`coalesce(${cAssistantRuns.heartbeatAt}, ${cAssistantRuns.createdAt})`;
    const interrupt = (error: string, where: ReturnType<typeof and>) => db.update(cAssistantRuns)
      .set({ status: "interrupted", stopReason: "interrupted", error, finishedAt: new Date() })
      .where(where)
      .catch((err) => log.warn(`小秘书打断检查失败: ${String(err)}`));
    if (this.executor.mode === "inline") {
      const live = this.executor.liveRunIds();
      await interrupt("服务重启打断了这一轮,可以接着跑", and(
        inArray(cAssistantRuns.status, ["queued", "running"]),
        sql`${beat} < ${cutoff}::timestamptz`,
        ...(live.length ? [notInArray(cAssistantRuns.id, live)] : []),
      ));
      return;
    }
    await interrupt("服务重启打断了这一轮,可以接着跑", and(
      or(eq(cAssistantRuns.status, "running"), and(eq(cAssistantRuns.status, "queued"), isNotNull(cAssistantRuns.worker))),
      sql`${beat} < ${cutoff}::timestamptz`,
    ));
    await interrupt("排队太久还没轮到,可以接着跑", and(
      eq(cAssistantRuns.status, "queued"),
      isNull(cAssistantRuns.worker),
      sql`${beat} < ${new Date(Date.now() - QUEUED_TOO_LONG_MS).toISOString()}::timestamptz`,
    ));
  }

  // ---------- 设置 ----------

  async settings(): Promise<{ settings: AssistantSettings; invalid: string[]; row: typeof cAssistantControl.$inferSelect | null }> {
    const [row] = await db.select().from(cAssistantControl).where(eq(cAssistantControl.id, "global"));
    return { ...readSettings(row?.settings), row: row ?? null };
  }

  /** 技能「小秘书对话」现在能不能用 */
  async modelState(): Promise<{ ready: boolean; name: string | null; problem: string | null }> {
    try {
      const [first] = await this.llm.kernelCandidates(ASSISTANT_SKILL, KERNEL_PROTOCOLS);
      return { ready: true, name: first?.name ?? null, problem: null };
    } catch (err) {
      return { ready: false, name: null, problem: err instanceof Error ? err.message : String(err) };
    }
  }

  async adminSettings(): Promise<AssistantAdminSettings> {
    const { settings, invalid, row } = await this.settings();
    let updatedBy: { id: string; name: string } | null = null;
    if (row?.updatedBy) {
      const [u] = await db.select({ id: users.id, name: users.nickname }).from(users).where(eq(users.id, row.updatedBy));
      updatedBy = u ?? null;
    }
    return { settings, defaults: readSettings({}).settings, invalid, updatedAt: row?.updatedAt.toISOString() ?? null, updatedBy, model: await this.modelState() };
  }

  /** 只改给出的项;库里原有的、认不出的项丢掉 */
  async patchSettings(user: AuthUser, patch: z.output<typeof AssistantSettingsPatchSchema>): Promise<AssistantAdminSettings> {
    const { settings } = await this.settings();
    const next = { ...settings, ...patch };
    await db.insert(cAssistantControl).values({ id: "global", settings: next, updatedBy: user.id, updatedAt: new Date() })
      .onConflictDoUpdate({ target: cAssistantControl.id, set: { settings: next, updatedBy: user.id, updatedAt: new Date() } });
    return this.adminSettings();
  }

  // ---------- 状态与偏好 ----------

  async status(user: AuthUser): Promise<AssistantStatus> {
    const { settings } = await this.settings();
    const voice = await this.personas.voiceOf(user.id);
    let reason: string | null = null;
    if (!settings.enabled) reason = "小秘书还没开放";
    else {
      const model = await this.modelState();
      if (!model.ready) reason = `小秘书暂时用不了:${model.problem}`;
    }
    const codex = await this.codexLink.assistantOption(user.id, ASSISTANT_SKILL);
    return { enabled: reason === null, reason, persona: voice.view, traits: voice.traits, mode: voice.mode, turnLimitMpt: voice.turnLimitMpt, codex };
  }

  async patchPrefs(user: AuthUser, patch: { persona?: string; traits?: string[]; mode?: "preview" | "direct"; turnLimitMpt?: number | null }): Promise<AssistantStatus> {
    if (patch.persona) await this.personas.checkPersonaRef(user.id, patch.persona);
    const current = await this.personas.voiceOf(user.id);
    const next = {
      persona: patch.persona ?? current.personaId, traits: patch.traits ?? current.traits, mode: patch.mode ?? current.mode,
      turnLimitMpt: patch.turnLimitMpt !== undefined ? patch.turnLimitMpt : current.turnLimitMpt,
    };
    await db.insert(cAssistantPrefs).values({ userId: user.id, ...next, updatedAt: new Date() })
      .onConflictDoUpdate({ target: cAssistantPrefs.userId, set: { ...next, updatedAt: new Date() } });
    return this.status(user);
  }

  /** 发起时抄进运行记录的人设和侧重 */
  private voiceColumns(voice: UserVoice) {
    return { persona: voice.personaId, customPersona: voice.custom, traits: voice.traits };
  }

  /** 这位用户在这部作品上的创作备忘 */
  private async memoOf(userId: string, projectId: string): Promise<string> {
    const [row] = await db.select({ memo: cAssistantMemos.memo }).from(cAssistantMemos).where(and(eq(cAssistantMemos.userId, userId), eq(cAssistantMemos.projectId, projectId)));
    return row?.memo ?? "";
  }

  private async requireEnabled(): Promise<AssistantSettings> {
    const { settings } = await this.settings();
    if (!settings.enabled) throw new ServiceUnavailableException("小秘书还没开放");
    return settings;
  }

  // ---------- 对话 ----------

  private async ownedThread(user: AuthUser, id: string): Promise<CAssistantThreadRow> {
    const [row] = await db.select().from(cAssistantThreads).where(and(eq(cAssistantThreads.id, id), eq(cAssistantThreads.userId, user.id)));
    if (!row) throw new NotFoundException("对话不存在(或不属于你)");
    return row;
  }

  /** projectId 为 null:不在作品里的对话,只回答平台怎么用(ADR-094) */
  async createThread(user: AuthUser, projectId: string | null): Promise<AssistantThread> {
    await this.requireEnabled();
    if (projectId) {
      const [project] = await db.select({ id: cProjects.id }).from(cProjects).where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id)));
      if (!project) throw new NotFoundException("作品不存在(或不属于你)");
    }
    // 备忘按作品存一份(0055),新对话不用抄;第一句开头带上那时的备忘
    const [row] = await db.insert(cAssistantThreads).values({ userId: user.id, projectId }).returning();
    return threadView(row!);
  }

  async thread(user: AuthUser, id: string): Promise<AssistantThreadDetail> {
    const thread = await this.ownedThread(user, id);
    const rows = await db.select().from(cAssistantMessages).where(eq(cAssistantMessages.threadId, id)).orderBy(asc(cAssistantMessages.seq));
    const [last] = await db.select().from(cAssistantRuns).where(eq(cAssistantRuns.threadId, id)).orderBy(desc(cAssistantRuns.createdAt)).limit(1);
    const changesets = await this.changesets.forThread(id, thread.projectId);
    const actions = await this.actions.states(id);
    const compactions = await db.select({ id: cAssistantCompactions.id, seq: cAssistantCompactions.seq }).from(cAssistantCompactions)
      .where(and(eq(cAssistantCompactions.threadId, id), isNotNull(cAssistantCompactions.summarySeq))).orderBy(asc(cAssistantCompactions.createdAt));
    return { thread: threadView(thread), messages: displayMessages(rows), lastRun: last ? runView(last) : null, changesets, actions, compactions };
  }

  /** 改标题、归档(还在回答的先停)或取消归档 */
  async patchThread(user: AuthUser, id: string, patch: { title?: string; status?: "active" | "archived"; modelRoute?: "local" | "platform" | null }): Promise<AssistantThread> {
    await this.ownedThread(user, id);
    if (patch.status === "archived") {
      const [active] = await db.select({ n: count() }).from(cAssistantRuns).where(and(eq(cAssistantRuns.threadId, id), inArray(cAssistantRuns.status, [...ACTIVE])));
      if (active && active.n > 0) throw new ConflictException("这个对话还在回答,先停止再归档");
    }
    const [row] = await db.update(cAssistantThreads).set({ ...patch, updatedAt: new Date() }).where(eq(cAssistantThreads.id, id)).returning();
    return threadView(row!);
  }

  // ---------- 一轮 ----------

  /**
   * 发起一轮。有 text:组装发给模型的用户消息(对话第一句带上作品上下文,每句带界面线索)并落库;
   * 没有 text:从上次被打断、出错或停止的地方接着跑(历史最后一条要是用户消息或工具结果)。
   */
  async createRun(user: AuthUser, threadId: string, body: { text?: string; cue?: UiCue }): Promise<AssistantRun> {
    const settings = await this.requireEnabled();
    const thread = await this.ownedThread(user, threadId);
    if (thread.status === "archived") throw new ConflictException("这个对话已归档,新开一个吧");
    const projectId = thread.projectId;

    let content: string | null = null;
    let context: { mode: string; tokens: number } | null = null;
    let memoSeen: string | null = null;
    const voice = await this.personas.voiceOf(user.id);
    if (body.text && !projectId) {
      // 不在作品里:没有作品上下文、备忘和改动,只带当前页面
      content = composeUserMessage({ cue: cueLines(body.cue, null), text: body.text });
    } else if (body.text && projectId) {
      const [{ n }] = await db.select({ n: count() }).from(cAssistantMessages).where(eq(cAssistantMessages.threadId, threadId)) as [{ n: number }];
      let workContext: string | undefined;
      const pending = n === 0 ? null : await this.changesets.pendingOf(threadId);
      // 界面线索只带标识:名字、第几拍按最新的作品查(除了页面名没带别的就不用读)
      const { page: _page, ...located } = body.cue ?? {};
      const work = n === 0 || pending || Object.keys(located).length ? await this.works.load(user.id, projectId) : null;
      if (n === 0) {
        const built = buildWorkContext({ script: work!.script, overview: () => workOverview({}, { project: work!.project }).text, maxTokens: settings.fullWorkContextTokens });
        workContext = built.text;
        context = { mode: built.mode, tokens: built.tokens };
      }
      const updates = n === 0 ? [] : await this.changeUpdates(threadId, pending, work);
      // 备忘:第一句带上整份;之后备忘改过(用户在界面上改、别的对话记了新的,和这个对话的模型最近看到的不同)就在状态更新里说一次
      const memo = await this.memoOf(user.id, projectId);
      if (n > 0 && memo !== thread.memoSeen) updates.push(memoChangedNote(memo));
      if (n === 0 || memo !== thread.memoSeen) memoSeen = memo;
      content = composeUserMessage({ workContext, memo: n === 0 ? memoBlock(memo) : undefined, updates, cue: cueLines(body.cue, work), direct: voice.mode === "direct", text: body.text });
    }
    const [plan] = await db.select({ planId: cAiUserPlans.planId }).from(cAiUserPlans).where(eq(cAiUserPlans.userId, user.id));
    // 对话轮才用创作者自设的点数上限(代替平台的费用软上限);确认卡的动作轮按平台的,不按它停
    const limits = turnLimits(settings, plan?.planId ?? null, voice.turnLimitMpt);

    const run = await db.transaction(async (tx) => {
      // 同一个用户的发起一个一个来:并发上限和「对话里已有一轮」的判断不会被同时到达的请求绕过
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`assistant:${user.id}`}))`);
      const active = await tx.select({ threadId: cAssistantRuns.threadId }).from(cAssistantRuns)
        .where(and(eq(cAssistantRuns.userId, user.id), inArray(cAssistantRuns.status, [...ACTIVE])));
      if (active.some((r) => r.threadId === threadId)) throw new ConflictException("这个对话还在回答上一句");
      if (active.length >= settings.userConcurrency) throw new ConflictException("你另一个对话还在进行,等它结束或先停止它");
      if (!content) {
        const [last] = await tx.select({ status: cAssistantRuns.status, stopReason: cAssistantRuns.stopReason, action: cAssistantRuns.action }).from(cAssistantRuns).where(eq(cAssistantRuns.threadId, threadId)).orderBy(desc(cAssistantRuns.createdAt)).limit(1);
        const rows = await tx.select().from(cAssistantMessages).where(eq(cAssistantMessages.threadId, threadId)).orderBy(asc(cAssistantMessages.seq));
        const tail = viewHistory(rows, null).at(-1);
        if (!last || !resumable(last) || !tail || tail.role === "assistant") throw new ConflictException("没有可以接着跑的内容,直接说一句吧");
      }
      const [created] = await tx.insert(cAssistantRuns).values({
        threadId, userId: user.id, projectId, status: "queued", ...this.voiceColumns(voice), promptVersion: SYSTEM_PROMPT_VERSION,
        limits, heartbeatAt: new Date(),
      }).returning();
      if (content) {
        const [seq] = await tx.select({ seq: max(cAssistantMessages.seq) }).from(cAssistantMessages).where(eq(cAssistantMessages.threadId, threadId));
        await tx.insert(cAssistantMessages).values({
          threadId, seq: (seq?.seq ?? 0) + 1, role: "user", runId: created!.id, text: body.text!,
          content: { role: "user", content, timestamp: Date.now() },
        });
      }
      await tx.update(cAssistantThreads).set({
        ...(thread.title || !body.text ? {} : { title: titleOf(body.text) }),
        ...(context ? { contextMode: context.mode, contextTokens: context.tokens } : {}),
        ...(memoSeen !== null ? { memoSeen } : {}),
        updatedAt: new Date(),
      }).where(eq(cAssistantThreads.id, threadId));
      return created!;
    });
    this.executor.start(run.id, settings.platformConcurrency);
    return runView(run);
  }

  /**
   * 发起新一轮前给模型的状态说明(ADR-087):上一批改动后来怎样了;还没应用的改动里和最新内容对不上的项
   * (这之后用户或别处改过同一处)从这一批里去掉,并说明去掉了哪些。
   */
  private async changeUpdates(threadId: string, pending: Awaited<ReturnType<ChangesetService["pendingOf"]>>, work: Awaited<ReturnType<WorkSnapshots["load"]>> | null): Promise<string[]> {
    const notes = [...await this.changesets.statusNotes(threadId), ...await this.actions.statusNotes(threadId)];
    if (pending && work) {
      try {
        const dropped = await this.changesets.dropStale(pending, { project: work.project, boards: work.boards });
        if (dropped.length) {
          notes.push(`你暂存的修改里有 ${dropped.length} 处和作品的最新内容对不上(之后有人改过同一处),已经从改动卡片上去掉:\n${dropped.map((l) => `- ${l}`).join("\n")}\n需要的话按最新内容重新改。`);
        }
      } catch (err) {
        log.warn(`小秘书检查暂存改动失败: ${err instanceof Error ? err.message : String(err)}`, { threadId });
      }
    }
    return notes;
  }

  // ---------- 确认卡(ADR-088) ----------

  /**
   * 确认一张卡:在和发起一轮同一把用户锁下,检查卡还能确认、这个对话没有在进行的一轮、没超过同时进行的上限,
   * 建一条动作轮交给执行器。动作轮不调模型,不带用户消息。
   */
  async confirmAction(user: AuthUser, threadId: string, callId: string, body: AssistantActionConfirm = {}): Promise<AssistantRun> {
    const settings = await this.requireEnabled();
    const thread = await this.ownedThread(user, threadId);
    if (thread.status === "archived") throw new ConflictException("这个对话已归档,新开一个吧");
    if (!thread.projectId) throw new ConflictException("这个对话没有关联作品");
    // 媒体生成卡(ADR-089):先看这几镜有没有没应用的改动、按最新内容重算一遍(要读整张卡涉及的分镜,不放在锁里)
    let answers: MediaAnswers | undefined;
    const first = await this.actions.pendingProposal(db, threadId, callId);
    // 「改用平台模型」只对交给我的 Codex 的卡有意义(ADR-092 第四期)
    const route = body.route === "platform" && first.proposal.local ? "platform" as const : undefined;
    if (first.proposal.kind === "media_generate") {
      answers = await this.actions.checkMedia({ userId: user.id, projectId: thread.projectId, threadId }, first.proposal, body.answers, first.row.runId ?? callId, route);
    }
    const [plan] = await db.select({ planId: cAiUserPlans.planId }).from(cAiUserPlans).where(eq(cAiUserPlans.userId, user.id));
    const limits = turnLimits(settings, plan?.planId ?? null);
    const voice = await this.personas.voiceOf(user.id);
    const run = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`assistant:${user.id}`}))`);
      const active = await tx.select({ threadId: cAssistantRuns.threadId }).from(cAssistantRuns)
        .where(and(eq(cAssistantRuns.userId, user.id), inArray(cAssistantRuns.status, [...ACTIVE])));
      if (active.some((r) => r.threadId === threadId)) throw new ConflictException("这个对话还在回答上一句");
      if (active.length >= settings.userConcurrency) throw new ConflictException("你另一个对话还在进行,等它结束或先停止它");
      const { proposal } = await this.actions.pendingProposal(tx, threadId, callId);
      const [created] = await tx.insert(cAssistantRuns).values({
        threadId, userId: user.id, projectId: thread.projectId, status: "queued", ...this.voiceColumns(voice), promptVersion: SYSTEM_PROMPT_VERSION,
        limits, heartbeatAt: new Date(), action: this.actions.recordOf(proposal, callId, "confirmed", answers, route),
      }).returning();
      await tx.update(cAssistantThreads).set({ updatedAt: new Date() }).where(eq(cAssistantThreads.id, threadId));
      return created!;
    });
    this.executor.start(run.id, settings.platformConcurrency);
    return runView(run);
  }

  /** 取消一张卡:记一条不执行的动作轮(已停止),下一轮开头告诉模型用户没确认 */
  async declineAction(user: AuthUser, threadId: string, callId: string): Promise<AssistantActionState> {
    const settings = await this.requireEnabled();
    const thread = await this.ownedThread(user, threadId);
    const [plan] = await db.select({ planId: cAiUserPlans.planId }).from(cAiUserPlans).where(eq(cAiUserPlans.userId, user.id));
    const limits = turnLimits(settings, plan?.planId ?? null);
    const voice = await this.personas.voiceOf(user.id);
    const row = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`assistant:${user.id}`}))`);
      const { proposal } = await this.actions.pendingProposal(tx, threadId, callId);
      const now = new Date();
      const [created] = await tx.insert(cAssistantRuns).values({
        threadId, userId: user.id, projectId: thread.projectId, status: "cancelled", stopReason: "declined", ...this.voiceColumns(voice),
        promptVersion: SYSTEM_PROMPT_VERSION, limits, action: this.actions.recordOf(proposal, callId, "declined"), finishedAt: now,
      }).returning();
      return created!;
    });
    return actionStateOf(row)!;
  }

  async ownedRun(user: AuthUser, id: string): Promise<CAssistantRunRow> {
    const [row] = await db.select().from(cAssistantRuns).where(and(eq(cAssistantRuns.id, id), eq(cAssistantRuns.userId, user.id)));
    if (!row) throw new NotFoundException("这一轮不存在(或不属于你)");
    return row;
  }

  async runRow(id: string): Promise<CAssistantRunRow | null> {
    const [row] = await db.select().from(cAssistantRuns).where(eq(cAssistantRuns.id, id));
    return row ?? null;
  }

  async run(user: AuthUser, id: string): Promise<AssistantRun> {
    return runView(await this.ownedRun(user, id));
  }

  /** 停止:记下停止标记(别的进程在跑时靠它),通知这里的执行器;这里没有它、又已经没有心跳的直接标为停止 */
  async cancel(user: AuthUser, id: string): Promise<AssistantRun> {
    const run = await this.ownedRun(user, id);
    if (!(ACTIVE as readonly string[]).includes(run.status)) return runView(run);
    await db.update(cAssistantRuns).set({ cancelRequested: true }).where(eq(cAssistantRuns.id, id));
    if (this.executor.mode === "worker") {
      // 还没人领的直接结束(补一条结局给事件流);领走了的由 worker 收到通知后打断
      const [row] = await db.update(cAssistantRuns).set({ status: "cancelled", stopReason: "cancelled", finishedAt: new Date() })
        .where(and(eq(cAssistantRuns.id, id), eq(cAssistantRuns.status, "queued"), isNull(cAssistantRuns.worker))).returning();
      if (row) {
        await appendEvents(id, [{ type: "status", status: "cancelled" }, { type: "end", run: runView(row) }]);
        return runView(row);
      }
      this.executor.cancel(id);
    } else if (this.executor.liveRunIds().includes(id)) this.executor.cancel(id);
    else {
      const stale = (run.heartbeatAt ?? run.createdAt).getTime() < Date.now() - STALE_MS;
      if (stale) {
        const [row] = await db.update(cAssistantRuns).set({ status: "cancelled", stopReason: "cancelled", finishedAt: new Date() })
          .where(and(eq(cAssistantRuns.id, id), inArray(cAssistantRuns.status, [...ACTIVE]))).returning();
        if (row) return runView(row);
      }
    }
    return runView(await this.ownedRun(user, id));
  }

  /**
   * 一轮的事件流。这个进程里有这一轮的缓冲:补发 after 之后的,再实时推,直到 end。
   * 没有缓冲(早已结束、进程重启过):每 2 秒看一次库,状态变了推 status,结束推 end(正文从对话详情里读)。
   * 本地执行意外中止没发 end 时,同样从库里补一条 end。
   */
  async streamEvents(user: AuthUser, id: string, after: number, write: (event: AssistantEvent) => void, signal: AbortSignal): Promise<void> {
    const run = await this.ownedRun(user, id);
    let last = after;
    let ended = false;
    let wake: (() => void) | null = null;
    const send = (event: AssistantEvent) => {
      if (ended || event.seq <= last) return;
      last = event.seq;
      write(event);
      if (event.type === "end") {
        ended = true;
        wake?.();
      }
    };
    const sub = await this.executor.subscribe(id, after, send);
    const queue = this.executor.mode === "worker";
    try {
      for (const event of sub?.replay ?? []) send(event);
      let status = run.status;
      const onAbort = () => wake?.();
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        while (!ended && !signal.aborted) {
          if (queue) {
            // worker 形态:事件都从事件表来;库里已经结束、事件表里过了一会儿还没有结局(worker 崩了、事件早删了)才从库里补
            const row = await this.runRow(id);
            if (!row) break;
            const active = (ACTIVE as readonly string[]).includes(row.status);
            const finishedAt = row.finishedAt?.getTime() ?? 0;
            if (!active && (Date.now() - finishedAt >= END_GRACE_MS || !sub?.replay.length && last === after)) {
              send({ seq: last + 1, type: "end", run: runView(row) });
            }
            if (ended) break;
          } else if (!this.executor.liveRunIds().includes(id)) {
            // 进程内形态:本地在跑的由执行器推;它不在这里(别处在跑、早已结束、结束了却没发 end)才看库
            const row = await this.runRow(id);
            if (!row) break;
            const active = (ACTIVE as readonly string[]).includes(row.status);
            if (row.status !== status && active) send({ seq: last + 1, type: "status", status: row.status });
            status = row.status;
            if (!active) send({ seq: last + 1, type: "end", run: runView(row) });
            if (ended) break;
          }
          await new Promise<void>((resolve) => {
            wake = resolve;
            setTimeout(resolve, 2_000).unref();
          });
          wake = null;
        }
      } finally {
        signal.removeEventListener("abort", onAbort);
      }
    } finally {
      sub?.unsubscribe();
    }
  }
}
