/**
 * 跑一轮(ADR-086):在内核的钩子上挂计费、每步落库、限额与事件。
 * - 每次模型调用前按 QuotaService 预占(技能 assistant.chat,来源 assistant,来源编号 = 这一轮的 id),结束时按用量结算;
 *   渠道确定没收下请求时释放预占,从已落库的那一步改用技能模型顺序里的下一个续跑;
 * - 每条消息(用户、助手、工具结果)都落库,助手消息在它要的工具执行之前落库;
 * - 步数上限、每轮费用软上限、空转次数取运行记录上的限额快照;
 * - 停止:执行器的信号,加上库里的停止标记(第四期执行器在别的进程时靠它)。
 * - 写类工具(ADR-087)在这一轮的工作副本上试跑:工作副本 = 作品现在的内容 + 这个对话里还没处理的暂存改动;
 *   每次暂存都把整批改动写回库里那一批待应用的改动,并推一条 changeset 事件(卡片实时更新);读类工具读到的是工作副本。
 * - ask_user 让这一轮停下来等用户回答(结束原因 ask_user);需确认的工具(l10n_translate)出一张确认卡,这一轮同样到此结束(结束原因 confirm)。
 * - 动作轮(ADR-088):用户确认了一张卡,这一轮不调模型,按卡执行(补翻),每批推一条 action 事件,花费记在生成那一项。
 * - skill_draft(ADR-088)调起草技能,稿子和写类工具一样暂存;起草的费用记在这一轮名下的生成那一项,和对话的费用一起算软上限。
 * - memo_save(ADR-088)当场改这个对话的创作备忘;用户开着直接应用时,这一轮正常结束后待应用的那一批全是文字修改就自动应用。
 * - wiki_search 查凌波 Wiki、wiki_miss 记下没有答案的问题(ADR-094);不在作品里的对话只有这两样和 ask_user,没有工作副本。
 * - 对话涨到模型的压缩阈值时(一轮开始前,或者一步做完、还要接着调模型时)先压缩再续跑(ADR-093,compaction.ts):
 *   消息表不动,发给模型的历史由「消息 + 最近一次压缩」算出来。
 * 用户消息在发起时已经落库,内核总是从历史续跑。
 */
import { Injectable } from "@nestjs/common";
import { and, asc, eq, max, sql } from "drizzle-orm";
import { addUsage, runKernel, ZERO_USAGE, type CallEnd, type KernelEvent, type KernelHooks, type KernelMessage, type KernelOutcome, type KernelTool, type KernelUsage } from "@actiwave/assistant-kernel";
import {
  applyMemo, askUserOutput, askUserSpec, assetListOutput, assetListSpec, boardAssetIds, buildOutsidePrompt, buildSystemPrompt, contextTokens, estimateTokens, l10nTranslateSpec, mediaGenerateSpec, memoOutput, memoSaveSpec, messageTokens, proposalOf, readActionRecord, resolveAssetQuery, resolveDraft, shotBoardEditSpec, shouldCompact, skillDraftSpec, stageDraft, stagedForMedia, tokensSince, viewHistory,
  BATCH_TOOLS, BOARD_TOOLS, EDIT_TOOLS, L10N_EDIT_TOOLS, L10N_READ_TOOLS, STRUCTURE_TOOLS, VOICE_EDIT_TOOLS, VOICE_READ_TOOLS, parseInput, READ_TOOLS, rebuildWork, runEdit, toJsonSchema, toolError, ToolInputError, voiceOfRun, wikiMissOutput, wikiMissSpec, wikiSearchOutput, wikiSearchSpec,
  type EditState, type GenModels, type ShotBoardEditInput, type StagedChange, type ToolOutput, type ToolSpec, type TurnLimits, type WorkCopy,
} from "@actiwave/assistant";
import { formatPoints } from "@actiwave/db/price";
import { cAssistantMemos, cAssistantMessages, cAssistantPrefs, cAssistantRuns, cAssistantThreads, type CAiLedgerRow } from "@actiwave/db";
import { db } from "../../infra/db/client";
import { log } from "../../common/log";
import { LlmService, type KernelCandidate } from "../llm/llm.service";
import { CodexLinkService, type LocalRoute } from "../codex-link/codex-link.service";
import { QuotaService } from "../llm/quota.service";
import { ShutdownAbort, type RunContext } from "./executor";
import { AssistantCompactor } from "./compaction";
import { ASSISTANT_SKILL, ASSISTANT_UTIL_SKILL, closeCall } from "./metering";
import { KERNEL_PROTOCOLS, kernelModelOf } from "./models";
import { assistantView, runView, toolLabel, usageOf, userView } from "./views";
import { ChangesetService, stagedOf } from "./changesets";
import { WorkSnapshots } from "./work";
import { ActionService, actionStateOf } from "./actions";
import { AssistantDrafts } from "./drafts";
import { AssistantAssets } from "./assets";
import { AssistantWiki } from "./wiki";

const byteLength = (s: string) => Buffer.byteLength(s, "utf8");

/** 这一轮的改动状态(写类工具改它)和正在进行的落库 */
interface EditBox {
  state: EditState;
  saving: Promise<void>;
}

/** 记一次工具结果:连续相同的错误要数着 */
type Track = (name: string, args: unknown, out: ToolOutput) => void;
const result = (out: ToolOutput, extra: Record<string, unknown> = {}) =>
  ({ text: out.text, details: { summary: out.summary, ...extra }, ...(out.isError ? { isError: true } : {}) });
const message = (err: unknown, what: string) => (err instanceof ToolInputError ? err.message : `${what}出错:${err instanceof Error ? err.message : String(err)}`);

/** 本轮的累计:步数、用量、成本、点数,以及谁让本轮提前结束 */
interface TurnState {
  steps: number;
  usage: KernelUsage;
  costMilli: number;
  chatMpt: number;
  /** skill_draft 的起草费用(记在这一轮名下、对话之外的技能) */
  draftMpt: number;
  draftMilli: number;
  drafts: number;
  modelKey: string | null;
  /** yield:worker 要停了,这一步结束后让出(这一轮重新排队);compact:对话到了压缩阈值,压缩之后接着跑 */
  endedBy: "cost_limit" | "repeat_error" | "ask_user" | "confirm" | "yield" | "compact" | null;
  /** 现在整个请求多长(token),和离上次压缩(或上次没压成)又涨了多少 */
  length: { tokens: number; since: number; compacted: boolean };
  lastNotAccepted: boolean;
  /** 我的 Codex 这一步没做成的原因(离线、超时、额度用完…),这一轮按它停下来问(ADR-092 第四期) */
  localFailure: string | null;
  /** 连续相同的工具错误:键和次数 */
  lastError: { key: string; count: number } | null;
  summaries: Map<string, string>;
}

@Injectable()
export class AssistantRunner {
  constructor(
    private readonly llm: LlmService,
    private readonly quota: QuotaService,
    private readonly works: WorkSnapshots,
    private readonly changesets: ChangesetService,
    private readonly actions: ActionService,
    private readonly drafting: AssistantDrafts,
    private readonly assets: AssistantAssets,
    private readonly wiki: AssistantWiki,
    private readonly codexLink: CodexLinkService,
    private readonly compactor: AssistantCompactor,
  ) {}

  async run(runId: string, ctx: RunContext): Promise<void> {
    const [run] = await db.select().from(cAssistantRuns).where(eq(cAssistantRuns.id, runId));
    if (!run) return;
    const limits = run.limits as TurnLimits;
    const state: TurnState = { steps: 0, usage: { ...ZERO_USAGE }, costMilli: 0, chatMpt: 0, draftMpt: 0, draftMilli: 0, drafts: 0, modelKey: null, endedBy: null, length: { tokens: 0, since: 0, compacted: false }, lastNotAccepted: false, localFailure: null, lastError: null, summaries: new Map() };
    // 部署时让出、重新领到的一轮(ADR-090):步数、用量和花费接着记,步数上限和费用软上限按整轮算
    const resumed = run.startedAt != null && run.action == null;
    if (resumed) {
      const drafts = await this.drafting.spent(runId).catch(() => ({ mpt: 0, milli: 0 }));
      Object.assign(state, {
        steps: run.steps, usage: { ...ZERO_USAGE, ...(run.usage as KernelUsage) }, chatMpt: Number(run.chatMpt), modelKey: run.modelKey,
        draftMpt: drafts.mpt, draftMilli: drafts.milli, drafts: drafts.mpt > 0 ? 1 : 0, costMilli: Math.max(0, Number(run.costMilli) - drafts.milli),
      });
    }
    // 本地的停止信号:执行器的停止和库里的停止标记都会触发它
    const local = new AbortController();
    const stopLocal = () => local.abort(ctx.signal.reason);
    if (ctx.signal.aborted) stopLocal();
    ctx.signal.addEventListener("abort", stopLocal, { once: true });

    const record = readActionRecord(run.action);
    const finish = async (status: "completed" | "cancelled" | "failed" | "interrupted", stopReason: string, error: string | null) => {
      const now = new Date();
      // 动作轮不调模型:花费是记在这一轮名下的生成费用;对话轮的成本 = 对话 + 起草
      const spent = record ? await this.actions.settle(run) : await this.turnSpent(run.id, state);
      const [row] = await db.update(cAssistantRuns)
        .set({ status, stopReason, error: error ? error.slice(0, 500) : null, steps: state.steps, usage: state.usage,
          chatMpt: state.chatMpt, modelKey: state.modelKey, finishedAt: now, heartbeatAt: now, ...spent })
        .where(eq(cAssistantRuns.id, runId)).returning();
      await db.update(cAssistantThreads).set({ lastRunAt: now, updatedAt: now }).where(eq(cAssistantThreads.id, run.threadId));
      // 直接应用(ADR-088):这一轮改到的那一批全是文字修改就自动应用,卡片上留着撤销
      if (!record && status === "completed") {
        const [prefs] = await db.select({ mode: cAssistantPrefs.mode }).from(cAssistantPrefs).where(eq(cAssistantPrefs.userId, run.userId));
        const applied = prefs?.mode === "direct" ? await this.changesets.autoApply(run.userId, run.threadId, run.id) : null;
        if (applied) ctx.emit({ type: "changeset", changeset: applied });
      }
      const action = record ? await this.actions.stateOf(row!) : null;
      if (action) ctx.emit({ type: "action", action });
      ctx.emit({ type: "status", status });
      ctx.emit({ type: "end", run: runView(row!) });
    };
    // 让出:记下到目前为止的步数和花费,重新排队(清掉领走它的 worker),不发结局;界面显示排队中,下一个 worker 接着跑
    const requeue = async () => {
      const spent = await this.turnSpent(run.id, state);
      await db.update(cAssistantRuns)
        .set({ status: "queued", worker: null, steps: state.steps, usage: state.usage, chatMpt: state.chatMpt, modelKey: state.modelKey, heartbeatAt: new Date(), ...spent })
        .where(eq(cAssistantRuns.id, runId));
      ctx.emit({ type: "status", status: "queued" });
    };
    const shutdown = () => ctx.signal.reason instanceof ShutdownAbort;
    const stopped = () => (shutdown() ? finish("interrupted", "interrupted", "部署打断了这一轮,可以接着跑") : finish("cancelled", "cancelled", null));

    try {
      if (local.signal.aborted) return await stopped();
      await db.update(cAssistantRuns).set({ status: "running", startedAt: run.startedAt ?? new Date(), heartbeatAt: new Date() }).where(eq(cAssistantRuns.id, runId));
      ctx.emit({ type: "status", status: "running" });

      if (record) {
        if (record.decision !== "confirmed") return await finish("cancelled", "declined", null);
        const done = await this.actions.execute(run, record, {
          signal: local.signal,
          progress: (action) => ctx.emit({ type: "action", action }),
        });
        if (local.signal.aborted) return await stopped();
        return await finish("completed", done.remaining ? "action_partial" : "action_done", null);
      }

      // 用不用我的 Codex(ADR-092 第四期):对话选了我的 Codex 却用不了就停下来问,不换平台模型
      const [thread] = await db.select({ modelRoute: cAssistantThreads.modelRoute }).from(cAssistantThreads).where(eq(cAssistantThreads.id, run.threadId));
      const localRoute = await this.codexLink.assistantRoute(run.userId, ASSISTANT_SKILL, thread?.modelRoute ?? null);
      if (localRoute && "unusable" in localRoute) return await finish("failed", "local_disabled", `我的 Codex 用不了：${localRoute.unusable}`);
      const candidates = localRoute
        ? [await this.llm.localKernelCandidate(localRoute)]
        : await this.llm.kernelCandidates(ASSISTANT_SKILL, KERNEL_PROTOCOLS);
      // 不在作品里的对话没有工作副本,只有查 Wiki 和提问(ADR-094)
      const edit = run.projectId ? await this.editBox(run) : null;
      const voice = voiceOfRun(run);
      const systemPrompt = edit ? buildSystemPrompt(voice.source, voice.traits) : buildOutsidePrompt(voice.source);
      const track = this.tracker(limits, state);
      const common = this.commonTools(track, state, run);
      const tools = edit ? [...this.workTools(edit, track, state, run, ctx), ...common] : common;
      // 预占按整个请求估:消息之外还有系统提示和工具定义
      const toolsJson = JSON.stringify(tools.map((t) => [t.name, t.description, t.parameters]));
      const overheadBytes = byteLength(systemPrompt) + byteLength(toolsJson);
      const overhead = estimateTokens(systemPrompt) + estimateTokens(toolsJson);
      let nextSeq = await this.nextSeq(run.threadId);

      let outcome: KernelOutcome | null = null;
      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i]!;
        state.modelKey = candidate.modelKey;
        state.lastNotAccepted = false;
        const kernelModel = (c: KernelCandidate, maxTokens: number, skill: string) => (localRoute
          ? { api: "responder" as const, baseUrl: "", upstream: c.upstream, apiKey: "", name: c.name, maxTokens, respond: this.responderOf(localRoute, run, skill) }
          : this.modelOf(c, maxTokens));
        const hooks = this.hooks(run, candidate, state, limits, overheadBytes, local, ctx, () => nextSeq++);
        // 一轮里可能压缩几次:压完从落库的历史续跑。模型装不下而停的,压一次再试
        let force = false;
        let retriedFull = false;
        for (;;) {
          const rows = await db.select().from(cAssistantMessages).where(eq(cAssistantMessages.threadId, run.threadId)).orderBy(asc(cAssistantMessages.seq));
          let compaction = await this.compactor.latest(run.threadId);
          const tokens = contextTokens(rows, compaction, overhead);
          if (force || state.endedBy === "compact" || shouldCompact(tokens, candidate.limits.compactThreshold, tokensSince(rows, compaction), !!compaction)) {
            await edit?.saving.catch(() => undefined);
            ctx.emit({ type: "compact", running: true, compaction: null });
            const done = await this.compactor.compact({
              run, rows, current: compaction, tokens, overhead, candidate, local: !!localRoute, edit: edit?.state ?? null, signal: local.signal,
              modelOf: (c, maxTokens) => kernelModel(c, maxTokens, ASSISTANT_UTIL_SKILL), charged: (row) => this.addCost(run.id, state, row),
            });
            ctx.emit({ type: "compact", running: false, compaction: done && done.summarySeq !== null ? { id: done.id, seq: done.seq } : null });
            if (local.signal.aborted) return await stopped();
            compaction = done ?? compaction;
            state.length = { tokens: done?.tokensAfter ?? tokens, since: 0, compacted: true };
          } else {
            state.length = { tokens, since: tokensSince(rows, compaction), compacted: !!compaction };
          }
          force = false;
          state.endedBy = null;
          outcome = await runKernel({
            model: kernelModel(candidate, limits.maxOutputTokens, ASSISTANT_SKILL), systemPrompt, tools, history: viewHistory(rows, compaction) as KernelMessage[], hooks,
            signal: local.signal, maxSteps: Math.max(1, limits.maxSteps - state.steps), effort: limits.effort,
          });
          if (outcome.stop === "ended" && state.endedBy === "compact") continue;
          if (outcome.stop === "context_full" && !retriedFull) {
            force = retriedFull = true;
            continue;
          }
          break;
        }
        if (outcome.stop === "failed" && state.lastNotAccepted && i + 1 < candidates.length && !local.signal.aborted) {
          log.warn(`小秘书的模型 ${candidate.name} 没收下请求,换 ${candidates[i + 1]!.name} 续跑`, { runId, from: candidate.modelKey, to: candidates[i + 1]!.modelKey });
          continue;
        }
        break;
      }
      const o = outcome!;
      await edit?.saving.catch(() => undefined);
      if (o.stop === "ended" && state.endedBy === "yield") return await requeue();
      switch (o.stop) {
        case "aborted": return await stopped();
        case "failed": return await finish("failed", state.localFailure ? `local_${state.localFailure}` : "failed", o.error ?? "模型调用失败");
        case "ended": return await finish("completed", state.endedBy ?? "ended", null);
        case "terminated": return await finish("completed", state.endedBy === "confirm" ? "confirm" : "ask_user", null);
        default: return await finish("completed", o.stop, null);
      }
    } catch (err) {
      log.warn(`小秘书运行 ${runId} 失败: ${err instanceof Error ? err.message : String(err)}`, { runId });
      if (local.signal.aborted) await stopped();
      else await finish("failed", "failed", err instanceof Error ? err.message : String(err));
    } finally {
      ctx.signal.removeEventListener("abort", stopLocal);
    }
  }

  /** 我的 Codex 回答每一步(测试在这里换上假的电脑) */
  protected responderOf(route: LocalRoute, run: typeof cAssistantRuns.$inferSelect, skill: string) {
    return this.codexLink.assistantResponder(route, { userId: run.userId, skill, projectId: run.projectId });
  }

  /** 候选模型 → 内核模型(测试在这里换上按脚本回答的模型) */
  protected modelOf(candidate: KernelCandidate, maxTokens: number) {
    return kernelModelOf(candidate, maxTokens);
  }

  private async nextSeq(threadId: string): Promise<number> {
    const [row] = await db.select({ seq: max(cAssistantMessages.seq) }).from(cAssistantMessages).where(eq(cAssistantMessages.threadId, threadId));
    return (row?.seq ?? 0) + 1;
  }

  /** 这一轮的工作副本:作品现在的内容 + 这个对话里还没处理的暂存改动(对不上的项不进工作副本,下次暂存时从这一批里去掉) */
  private async editBox(run: typeof cAssistantRuns.$inferSelect): Promise<EditBox> {
    const [snapshot, models] = await Promise.all([this.works.load(run.userId, run.projectId!), this.genModels()]);
    const base: WorkCopy = {
      project: snapshot.project, boards: snapshot.boards, ...(snapshot.l10n ? { l10n: snapshot.l10n } : {}),
      ...(snapshot.genDefaults ? { genDefaults: snapshot.genDefaults } : {}), ...(models ? { models } : {}),
      sourceLang: snapshot.sourceLang, music: snapshot.music,
    };
    const pending = await this.changesets.pendingOf(run.threadId);
    let staged: StagedChange[] = [];
    if (pending) {
      try {
        staged = stagedOf(pending);
      } catch {
        staged = [];
      }
    }
    const rebuilt = rebuildWork(base, staged);
    const stale = new Set(rebuilt.stale);
    return { state: { base, work: rebuilt.work, staged: staged.filter((c) => !stale.has(c.id)) }, saving: Promise.resolve() };
  }

  /** 创作者能选的模型(改画布板、改生成默认时认模型名用);读不到时这一轮照常跑,改生成设置的工具会说读不到 */
  private async genModels(): Promise<GenModels | undefined> {
    try {
      const [video, image, text] = await Promise.all([this.llm.listVideoModels(), this.llm.listImageModels(), this.llm.listTextModels()]);
      const choice = (m: { key: string; label: string; isDefault: boolean; offline?: boolean }) => ({ key: m.key, label: m.label, isDefault: m.isDefault, ...(m.offline ? { offline: true } : {}) });
      return { video: video.items, image: image.items.map(choice), text: text.items.map(choice) };
    } catch (err) {
      log.warn(`小秘书:模型清单没读到: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  }

  /** 把这一轮的暂存改动写回库里,推一条 changeset 事件;一次一次排着写,写的总是当时最新的整批 */
  private async savePending(box: EditBox, run: typeof cAssistantRuns.$inferSelect, ctx: RunContext): Promise<void> {
    const next = box.saving.catch(() => undefined).then(async () => {
      const { base, work, staged } = box.state;
      const changeset = await this.changesets.savePending({ threadId: run.threadId, projectId: run.projectId!, userId: run.userId, runId: run.id, base, work, staged });
      if (changeset) ctx.emit({ type: "changeset", changeset });
    });
    box.saving = next;
    await next;
  }

  /** 同一个错误连续出现到上限就让本轮收尾 */
  private tracker(limits: TurnLimits, state: TurnState): Track {
    return (name, args, out) => {
      if (out.isError) {
        const key = `${name}\n${JSON.stringify(args ?? {})}\n${out.text}`;
        state.lastError = state.lastError?.key === key ? { key, count: state.lastError.count + 1 } : { key, count: 1 };
        if (state.lastError.count >= limits.repeatErrorLimit) state.endedBy = "repeat_error";
      } else {
        state.lastError = null;
      }
    };
  }

  /** 作品里外都有的工具:查 Wiki、记下 Wiki 没有的问题、提问(让这一轮停下等用户) */
  private commonTools(track: Track, state: TurnState, run: typeof cAssistantRuns.$inferSelect): KernelTool[] {
    const wiki = <I>(spec: ToolSpec<I>, what: string, exec: (input: I) => Promise<ToolOutput>): KernelTool => ({
      name: spec.name,
      label: spec.label,
      description: spec.description,
      parameters: toJsonSchema(spec.input),
      execute: async (args) => {
        let out: ToolOutput;
        try {
          out = await exec(parseInput(spec, args));
        } catch (err) {
          out = toolError(message(err, what));
        }
        track(spec.name, args, out);
        return result(out);
      },
    });
    const search = wiki(wikiSearchSpec, "查 Wiki ", async ({ query }) => wikiSearchOutput(query, await this.wiki.search(run.userId, query)));
    const miss = wiki(wikiMissSpec, "记问题", async ({ question }) => {
      await this.wiki.miss(run.userId, question);
      return wikiMissOutput(question);
    });
    const ask: KernelTool = {
      name: askUserSpec.name,
      label: askUserSpec.label,
      description: askUserSpec.description,
      parameters: toJsonSchema(askUserSpec.input),
      execute: async (args) => {
        let out: ToolOutput;
        try {
          out = askUserOutput(parseInput(askUserSpec, args));
        } catch (err) {
          out = toolError(message(err, "提问"));
        }
        track(askUserSpec.name, args, out);
        if (out.isError) return result(out);
        // 和别的工具一起调用时内核不会自己停,这一步做完由 afterStep 收尾
        state.endedBy = "ask_user";
        return { ...result(out, (out.details as Record<string, unknown> | undefined) ?? {}), terminate: true };
      },
    };
    return [search, miss, ask];
  }

  /**
   * 作品里的工具:参数再校验一次,出错的结果还给模型。
   * 读类工具读工作副本;写类工具在工作副本上试跑并暂存。
   */
  private workTools(box: EditBox, track: Track, state: TurnState, run: typeof cAssistantRuns.$inferSelect, ctx: RunContext): KernelTool[] {
    const read: KernelTool[] = [...READ_TOOLS, ...VOICE_READ_TOOLS, ...L10N_READ_TOOLS].map(({ spec, run: exec }) => ({
      name: spec.name,
      label: spec.label,
      description: spec.description,
      parameters: toJsonSchema(spec.input),
      execute: async (args) => {
        let out: ToolOutput;
        try {
          out = exec(parseInput(spec, args), box.state.work);
        } catch (err) {
          out = toolError(message(err, "读取"));
        }
        track(spec.name, args, out);
        return result(out);
      },
    }));
    const assetList: KernelTool = {
      name: assetListSpec.name,
      label: assetListSpec.label,
      description: assetListSpec.description,
      parameters: toJsonSchema(assetListSpec.input),
      execute: async (args) => {
        let out: ToolOutput;
        try {
          const work = box.state.work;
          const query = resolveAssetQuery(parseInput(assetListSpec, args), work.project);
          const { rows, total } = await this.assets.list(run.projectId!, query, work);
          out = assetListOutput(query, rows, work, total);
        } catch (err) {
          out = toolError(message(err, "读取"));
        }
        track(assetListSpec.name, args, out);
        return result(out);
      },
    };
    const write: KernelTool[] = [...EDIT_TOOLS, ...BATCH_TOOLS, ...VOICE_EDIT_TOOLS, ...BOARD_TOOLS, ...STRUCTURE_TOOLS, ...L10N_EDIT_TOOLS].map((tool) => ({
      name: tool.spec.name,
      label: tool.spec.label,
      description: tool.spec.description,
      parameters: toJsonSchema(tool.spec.input),
      execute: async (args) => {
        let out: ToolOutput;
        try {
          const before = box.state;
          const input = parseInput(tool.spec, args);
          // 改画布板要接素材库里的图时,先查这些素材是不是本作品能用的图
          const usableImages = tool.spec.name === shotBoardEditSpec.name ? await this.assets.usableImages(run.projectId!, boardAssetIds(input as ShotBoardEditInput)) : undefined;
          const r = runEdit(tool, input, box.state, usableImages ? { usableImages } : {});
          box.state = r.state;
          out = r.output;
          if (r.state !== before) await this.savePending(box, run, ctx);
        } catch (err) {
          out = toolError(message(err, "修改"));
        }
        track(tool.spec.name, args, out);
        return result(out, (out.details as Record<string, unknown> | undefined) ?? {});
      },
    }));
    const translate: KernelTool = {
      name: l10nTranslateSpec.name,
      label: l10nTranslateSpec.label,
      description: l10nTranslateSpec.description,
      parameters: toJsonSchema(l10nTranslateSpec.input),
      sequential: true,
      execute: async (args) => {
        let out: ToolOutput;
        let card = false;
        try {
          const input = parseInput(l10nTranslateSpec, args);
          const r = await this.actions.proposeTranslate({ userId: run.userId, projectId: run.projectId!, runId: run.id }, box.state.work.l10n, input.lang);
          out = r.output;
          card = r.card;
        } catch (err) {
          out = toolError(message(err, "补翻"));
        }
        track(l10nTranslateSpec.name, args, out);
        if (!card) return result(out, (out.details as Record<string, unknown> | undefined) ?? {});
        // 出了确认卡:这一轮到此结束,等用户确认
        state.endedBy = "confirm";
        return { ...result(out, (out.details as Record<string, unknown> | undefined) ?? {}), terminate: true };
      },
    };
    const media: KernelTool = {
      name: mediaGenerateSpec.name,
      label: mediaGenerateSpec.label,
      description: mediaGenerateSpec.description,
      parameters: toJsonSchema(mediaGenerateSpec.input),
      sequential: true,
      execute: async (args) => {
        let out: ToolOutput;
        let card = false;
        try {
          const input = parseInput(mediaGenerateSpec, args);
          const r = await this.actions.proposeMedia({ userId: run.userId, projectId: run.projectId!, runId: run.id }, box.state.work.project, input, stagedForMedia(box.state.staged));
          out = r.output;
          card = r.card;
        } catch (err) {
          out = toolError(message(err, "生成"));
        }
        track(mediaGenerateSpec.name, args, out);
        if (!card) return result(out, (out.details as Record<string, unknown> | undefined) ?? {});
        // 出了确认卡:这一轮到此结束,等用户确认
        state.endedBy = "confirm";
        return { ...result(out, (out.details as Record<string, unknown> | undefined) ?? {}), terminate: true };
      },
    };
    const draft: KernelTool = {
      name: skillDraftSpec.name,
      label: skillDraftSpec.label,
      description: skillDraftSpec.description,
      parameters: toJsonSchema(skillDraftSpec.input),
      sequential: true,
      execute: async (args, { signal }) => {
        let out: ToolOutput;
        const before = state.draftMpt;
        try {
          const request = resolveDraft(parseInput(skillDraftSpec, args), box.state);
          state.drafts++;
          try {
            const { result: drafted, warning } = await this.drafting.run({ userId: run.userId, projectId: run.projectId!, runId: run.id, signal }, request, box.state);
            const r = stageDraft(request, drafted, box.state);
            const changed = r.state !== box.state;
            box.state = r.state;
            out = warning ? { ...r.output, text: `${r.output.text}\n${warning}` } : r.output;
            if (changed) await this.savePending(box, run, ctx);
          } finally {
            await this.refreshDraftSpend(run.id, state);
          }
          const cost = state.draftMpt - before;
          if (cost > 0) out = { ...out, text: `${out.text}\n这次起草花了 ${formatPoints(cost)}。` };
        } catch (err) {
          out = toolError(message(err, "起草"));
        }
        track(skillDraftSpec.name, args, out);
        return result(out, (out.details as Record<string, unknown> | undefined) ?? {});
      },
    };
    const memo: KernelTool = {
      name: memoSaveSpec.name,
      label: memoSaveSpec.label,
      description: memoSaveSpec.description,
      parameters: toJsonSchema(memoSaveSpec.input),
      sequential: true,
      execute: async (args) => {
        let out: ToolOutput;
        try {
          const input = parseInput(memoSaveSpec, args);
          if (!run.projectId) throw new ToolInputError("这个对话没有关联作品,记不了备忘。");
          const projectId = run.projectId;
          // 备忘按作品存一份(0055):同一作品的对话共用;这个对话的模型已经看到了新的这一版
          const r = await db.transaction(async (tx) => {
            await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`assistant-memo:${run.userId}:${projectId}`}))`);
            const [row] = await tx.select({ memo: cAssistantMemos.memo }).from(cAssistantMemos).where(and(eq(cAssistantMemos.userId, run.userId), eq(cAssistantMemos.projectId, projectId)));
            const next = applyMemo(row?.memo ?? "", input);
            await tx.insert(cAssistantMemos).values({ userId: run.userId, projectId, memo: next.memo, updatedAt: new Date() })
              .onConflictDoUpdate({ target: [cAssistantMemos.userId, cAssistantMemos.projectId], set: { memo: next.memo, updatedAt: new Date() } });
            await tx.update(cAssistantThreads).set({ memoSeen: next.memo, updatedAt: new Date() }).where(eq(cAssistantThreads.id, run.threadId));
            return next;
          });
          out = memoOutput(r);
        } catch (err) {
          out = toolError(message(err, "记备忘"));
        }
        track(memoSaveSpec.name, args, out);
        return result(out, (out.details as Record<string, unknown> | undefined) ?? {});
      },
    };
    return [...read, assetList, ...write, translate, media, draft, memo];
  }

  /** 起草费用重新从账本上算(每次起草后):写回运行记录,软上限按对话加起草算 */
  private async refreshDraftSpend(runId: string, state: TurnState): Promise<void> {
    const s = await this.drafting.spent(runId);
    state.draftMpt = s.mpt;
    state.draftMilli = s.milli;
    await db.update(cAssistantRuns).set({ creationMpt: s.mpt, costMilli: state.costMilli + s.milli }).where(eq(cAssistantRuns.id, runId));
  }

  /** 对话轮结束时的花费:起草过就再从账本上取一次(停止、出错时也要) */
  private async turnSpent(runId: string, state: TurnState): Promise<{ costMilli: number; creationMpt?: number }> {
    if (state.drafts > 0) await this.refreshDraftSpend(runId, state).catch((err: unknown) => log.warn("小秘书:起草费用没取到", { runId, err: String(err) }));
    return { costMilli: state.costMilli + state.draftMilli, ...(state.drafts > 0 ? { creationMpt: state.draftMpt } : {}) };
  }

  /** 对话(含整理对话)的一次调用结算了:记进这一轮的花费 */
  private async addCost(runId: string, state: TurnState, row: CAiLedgerRow): Promise<void> {
    state.costMilli += Number(row.costMilli ?? 0);
    state.chatMpt += Number(row.chargedMpt ?? row.listMpt ?? 0);
    await db.update(cAssistantRuns).set({ costMilli: state.costMilli + state.draftMilli, chatMpt: state.chatMpt }).where(eq(cAssistantRuns.id, runId));
  }

  private hooks(
    run: typeof cAssistantRuns.$inferSelect, candidate: KernelCandidate, state: TurnState, limits: TurnLimits, overheadBytes: number,
    local: AbortController, ctx: RunContext, seq: () => number,
  ): KernelHooks {
    const owner = { userId: run.userId, projectId: run.projectId ?? undefined, skill: ASSISTANT_SKILL, origin: "assistant" as const, originRef: run.id };
    const route = { channelId: candidate.channelId, modelKey: candidate.modelKey, context: candidate.context };
    const persist = async (message: KernelMessage) => {
      const role = message.role;
      const text = role === "assistant" ? null : role === "toolResult" ? this.toolSummary(message, state) : null;
      const [row] = await db.insert(cAssistantMessages).values({
        threadId: run.threadId, seq: seq(), role, content: message, runId: run.id,
        text: role === "assistant" ? assistantTextOf(message) : text,
        usage: role === "assistant" ? usageOf(message.usage) : null,
      }).returning();
      const size = messageTokens(message);
      const reported = role === "assistant" ? usageOf(message.usage) : null;
      const total = reported ? reported.input + reported.output + reported.cacheRead + reported.cacheWrite : 0;
      state.length.tokens = total > 0 ? total : state.length.tokens + size;
      state.length.since += size;
      if (role === "assistant") ctx.emit({ type: "message", message: assistantView(row!) });
      else if (role === "user") ctx.emit({ type: "message", message: userView(row!) });
    };

    return {
      beforeCall: async ({ inputBytes, maxTokens }) => {
        const [flag] = await db.select({ cancel: cAssistantRuns.cancelRequested }).from(cAssistantRuns).where(eq(cAssistantRuns.id, run.id));
        if (flag?.cancel) {
          local.abort(new Error("已停止"));
          throw new Error("已停止");
        }
        state.steps++;
        const call = await this.quota.openCall(route, owner, { inputBytes: inputBytes + overheadBytes, maxTokens }, local.signal);
        return {
          finish: async (end: CallEnd) => {
            const failure = end.meta?.localFailure;
            if (typeof failure === "string") state.localFailure = failure;
            if (end.outcome === "error" && end.notAccepted) state.lastNotAccepted = true;
            await closeCall(call, end, (row) => this.addCost(run.id, state, row));
          },
        };
      },
      afterStep: async ({ usage, stopReason }) => {
        state.usage = addUsage(state.usage, usage);
        await db.update(cAssistantRuns)
          .set({ steps: state.steps, usage: state.usage, modelKey: state.modelKey, heartbeatAt: new Date() })
          .where(eq(cAssistantRuns.id, run.id));
        if (state.endedBy === "repeat_error" || state.endedBy === "ask_user" || state.endedBy === "confirm") return "end";
        // 创作者自己设了每轮点数上限就只按它(可高可低,Cynthia 2026-12-20),按这一轮已扣的点数(对话加起草);
        // 没设就按平台的费用软上限(按成本)
        const overLimit = limits.turnPointLimitMpt
          ? state.chatMpt + state.draftMpt >= limits.turnPointLimitMpt
          : state.costMilli + state.draftMilli >= limits.turnCostLimitMilli;
        if (overLimit) {
          state.endedBy = "cost_limit";
          return "end";
        }
        // worker 要停了:这一步的消息和工具结果都已落库,在这里让出最干净(ADR-090)
        if (ctx.yielding?.()) {
          state.endedBy = "yield";
          return "end";
        }
        // 还要接着调模型、对话又到了压缩阈值:停在这里,压缩之后从落库的历史续跑(ADR-093)
        if (stopReason === "toolUse" && state.steps < limits.maxSteps
          && shouldCompact(state.length.tokens, candidate.limits.compactThreshold, state.length.since, state.length.compacted)) {
          state.endedBy = "compact";
          return "end";
        }
        return "continue";
      },
      onEvent: async (event: KernelEvent) => {
        switch (event.type) {
          case "step_start": ctx.emit({ type: "step", step: state.steps + 1 }); break;
          case "text_delta": ctx.emit({ type: "text", delta: event.text }); break;
          case "thinking_delta": ctx.emit({ type: "thinking", delta: event.text }); break;
          case "tool_start": ctx.emit({ type: "tool_start", callId: event.callId, name: event.name, label: toolLabel(event.name) }); break;
          case "tool_end": {
            const summary = (event.details as { summary?: unknown } | null)?.summary;
            const text = typeof summary === "string" ? summary : event.text.slice(0, 120);
            state.summaries.set(event.callId, text);
            const action = event.isError ? null : proposalOf(event.details);
            ctx.emit({ type: "tool_end", callId: event.callId, name: event.name, isError: event.isError, summary: text, ...(action ? { action } : {}) });
            break;
          }
          case "message": await persist(event.message); break;
          default: break;
        }
      },
    };
  }

  private toolSummary(message: KernelMessage, state: TurnState): string {
    const callId = (message as { toolCallId?: string }).toolCallId ?? "";
    const fromDetails = ((message as { details?: { summary?: unknown } }).details)?.summary;
    return state.summaries.get(callId) ?? (typeof fromDetails === "string" ? fromDetails : "");
  }
}

function assistantTextOf(message: KernelMessage): string {
  const blocks = (message as { content?: Array<{ type?: string; text?: string }> }).content ?? [];
  return blocks.filter((b) => b.type === "text" && b.text).map((b) => b.text!).join("");
}
