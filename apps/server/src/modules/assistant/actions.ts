/**
 * 需确认的动作(ADR-088):确认卡的提议(算条数、预估点数、挑额度池)、确认与取消的校验、动作轮的执行、结果的状态更新。
 * 第二期只有批量补翻(l10n_translate)。
 * - 一张卡就是一条工具结果(details.action);确认或取消都记成一条运行记录(c_assistant_runs.action),取消的那条不执行;
 * - 卡还能确认:没有确认或取消过,之后用户没再说话,也没有同一种动作、同一种语言的新卡;
 * - 补翻在动作轮里一批一批调翻译技能(来源 assistant、记在这一轮名下),每批存下就推一条进度;停止、出错都不丢已译的;
 * - 动作轮的结果在下一轮开头的状态更新里告诉模型一次。
 */
import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, eq, gt, isNotNull, sql } from "drizzle-orm";
import type { AssistantActionState } from "@actiwave/api";
import {
  actionNote, langName, langOrThrow, proposalOf, readActionRecord, toolError, ToolInputError,
  type ActionProposal, type ActionRecord, type L10nState, type ToolOutput,
} from "@actiwave/assistant";
import { quote } from "@actiwave/db/budget";
import { pickPool } from "@actiwave/db/credits";
import { discounted, formatPoints } from "@actiwave/db/price";
import { cAiLedger, cAssistantMessages, cAssistantRuns, type CAssistantMessageRow, type CAssistantRunRow } from "@actiwave/db";
import { db } from "../../infra/db/client";
import { log } from "../../common/log";
import { LlmService } from "../llm/llm.service";
import { LocalizationsService } from "../projects/localizations.service";

/** 一批最多重试几次:模型一条都没译成时再试一次,还不行就停(不会一直扣点数) */
const EMPTY_BATCH_RETRIES = 1;
/** 计划之外最多再跑几批(翻的时候作者又加了内容) */
const EXTRA_BATCHES = 2;

/** 动作轮执行时要的:谁、哪部作品、停止信号、每批之后推进度 */
export interface ActionRunContext {
  signal: AbortSignal;
  progress(state: AssistantActionState): void;
}

/** 运行状态 → 确认卡的状态 */
function stateOf(status: string): AssistantActionState["status"] {
  switch (status) {
    case "queued": case "waiting": return "queued";
    case "running": return "running";
    case "completed": return "done";
    case "cancelled": return "stopped";
    case "interrupted": return "interrupted";
    default: return "failed";
  }
}

export function actionStateOf(run: CAssistantRunRow): AssistantActionState | null {
  const record = readActionRecord(run.action);
  if (!record) return null;
  return {
    callId: record.callId, kind: record.kind, lang: record.lang,
    status: record.decision === "declined" ? "declined" : stateOf(run.status),
    runId: run.id, total: record.total ?? null, done: record.done ?? 0, remaining: record.remaining ?? null, issues: record.issues ?? 0,
    spentMpt: Number(run.creationMpt), error: run.error,
  };
}

@Injectable()
export class ActionService {
  constructor(
    private readonly l10n: LocalizationsService,
    private readonly llm: LlmService,
  ) {}

  // ---------- 提议 ----------

  /**
   * l10n_translate 的处理函数:语言要是作品加了的;没有要译的直接告诉模型(不出卡);
   * 有就按翻译技能现在的默认模型估每批的点数,照小秘书发起的挑池顺序逐批挑额度池,出一张确认卡。
   */
  async proposeTranslate(owner: { userId: string; projectId: string }, l10nState: L10nState | undefined, ref: string | undefined): Promise<{ output: ToolOutput; card: boolean }> {
    if (!l10nState || !l10nState.targets.length) {
      return { output: toolError("作品还没加别的语言,没有可以补翻的。语言要用户自己在作品的「翻译」页(或发布页的「语言」)加上。"), card: false };
    }
    let lang: string;
    try {
      lang = langOrThrow(l10nState, ref);
    } catch (err) {
      return { output: toolError(err instanceof ToolInputError ? err.message : String(err)), card: false };
    }
    const name = langName(lang);
    const plan = await this.l10n.aiPlan({ id: owner.userId }, owner.projectId, lang);
    if (!plan.count) {
      return { output: { text: `${name}没有要补翻的条目:都译过了,或者原文改过的都是人写的、确认过的译文(这些不由 AI 重译)。`, summary: `${name}不用补翻` }, card: false };
    }
    let candidate;
    try {
      [candidate] = await this.llm.chatCandidates("work.translate");
    } catch (err) {
      return { output: toolError(`作品翻译暂时用不了:${err instanceof Error ? err.message : String(err)}`), card: false };
    }
    if (!candidate) return { output: toolError("作品翻译还没配置模型,没法补翻。"), card: false };
    const context = candidate.context;
    const modelDiscountPermille = context.discountPermille ?? 1000;
    const priced = await db.transaction(async (tx) => {
      const pending = new Map<string, number>();
      let total = 0;
      let short = false;
      let first: { name: string; balanceMpt: number } | null = null;
      for (const b of plan.batches) {
        const listMpt = quote(context, "chat", { inputBytes: b.inputTokens, maxTokens: b.outputTokens }).listMpt;
        const pick = await pickPool(tx, { userId: owner.userId, initiator: "assistant", skill: "work.translate", modelKey: candidate.modelKey, listMpt, modelDiscountPermille, pending });
        if (!pick.picked) {
          short = true;
          total += discounted(listMpt, modelDiscountPermille, pick.eligible[0]?.pool.discountPermille ?? 1000, pick.planDiscountPermille);
          first ??= pick.eligible[0] ? { name: pick.eligible[0].type.name, balanceMpt: Math.max(0, pick.eligible[0].balanceMpt) } : null;
          continue;
        }
        const o = pick.picked.option;
        first ??= { name: o.type.name, balanceMpt: o.balanceMpt };
        pending.set(o.pool.id, (pending.get(o.pool.id) ?? 0) + pick.picked.chargeMpt);
        total += pick.picked.chargeMpt;
      }
      return { total, short, first };
    });
    const proposal: ActionProposal = {
      kind: "l10n_translate", lang, langName: name, count: plan.count, chars: plan.chars, batches: plan.batches.length,
      estimateMpt: priced.total, pool: priced.first, short: priced.short,
    };
    const from = priced.first ? `,从${priced.first.name}扣(现在余额 ${formatPoints(priced.first.balanceMpt)})` : "";
    const warn = priced.short ? "。用户的点数可能不够,卡上已经提醒" : "";
    return {
      card: true,
      output: {
        text: `已向用户出确认卡:补翻${name} ${plan.count} 条(原文约 ${plan.chars} 字,分 ${plan.batches.length} 批),预计约 ${formatPoints(priced.total)}${from}${warn}。` +
          "用户点确认后在后台翻,结果下一轮开头告诉你;这一轮到此结束,不用再说别的。",
        summary: `补翻${name} ${plan.count} 条,等你确认`,
        details: { action: proposal },
      },
    };
  }

  // ---------- 确认与取消 ----------

  /**
   * 找到对话里这张卡,确认它还能确认。返回卡的内容和它所在的消息。
   * 在调用方的事务里调(发起动作轮时,和发起一轮用的是同一把用户锁)。
   */
  async pendingProposal(tx: Pick<typeof db, "select">, threadId: string, callId: string): Promise<{ proposal: ActionProposal; row: CAssistantMessageRow }> {
    const [row] = await tx.select().from(cAssistantMessages).where(and(
      eq(cAssistantMessages.threadId, threadId), eq(cAssistantMessages.role, "toolResult"),
      sql`${cAssistantMessages.content}->>'toolCallId' = ${callId}`,
    )).limit(1);
    const proposal = row ? proposalOf((row.content as { details?: unknown }).details) : null;
    if (!row || !proposal) throw new NotFoundException("这张确认卡不存在");
    const [decided] = await tx.select({ id: cAssistantRuns.id }).from(cAssistantRuns)
      .where(and(eq(cAssistantRuns.threadId, threadId), sql`${cAssistantRuns.action}->>'callId' = ${callId}`)).limit(1);
    if (decided) throw new ConflictException("这张卡已经确认或取消过了");
    const later = await tx.select({ role: cAssistantMessages.role, content: cAssistantMessages.content }).from(cAssistantMessages)
      .where(and(eq(cAssistantMessages.threadId, threadId), gt(cAssistantMessages.seq, row.seq)))
      .orderBy(asc(cAssistantMessages.seq));
    for (const m of later) {
      if (m.role === "user") throw new ConflictException("这张卡已经过期了(之后又说过话);要做的话让小秘书再提一次");
      const other = m.role === "toolResult" ? proposalOf((m.content as { details?: unknown }).details) : null;
      if (other && other.kind === proposal.kind && other.lang === proposal.lang) throw new ConflictException("后面又出了一张同样的卡,这张已经过期了");
    }
    return { proposal, row };
  }

  /** 动作轮的记录:确认 / 取消 */
  recordOf(proposal: ActionProposal, callId: string, decision: ActionRecord["decision"]): ActionRecord {
    return { kind: proposal.kind, callId, lang: proposal.lang, decision };
  }

  /** 对话里各张卡后来怎样了 */
  async states(threadId: string): Promise<AssistantActionState[]> {
    const rows = await db.select().from(cAssistantRuns)
      .where(and(eq(cAssistantRuns.threadId, threadId), isNotNull(cAssistantRuns.action)))
      .orderBy(asc(cAssistantRuns.createdAt));
    return rows.flatMap((r) => actionStateOf(r) ?? []);
  }

  // ---------- 执行 ----------

  /** 这一轮记在名下的生成费用:点数(实扣,没结算的按标价)和成本 */
  private async spent(runId: string): Promise<{ mpt: number; milli: number }> {
    const [row] = await db.select({
      mpt: sql<string>`coalesce(sum(coalesce(${cAiLedger.chargedMpt}, ${cAiLedger.listMpt}, 0)), 0)`,
      milli: sql<string>`coalesce(sum(coalesce(${cAiLedger.costMilli}, 0)), 0)`,
    }).from(cAiLedger).where(and(eq(cAiLedger.origin, "assistant"), eq(cAiLedger.originRef, runId)));
    return { mpt: Number(row?.mpt ?? 0), milli: Number(row?.milli ?? 0) };
  }

  /**
   * 执行动作轮(补翻):按确认时的计划一批一批译,每批存下就更新运行记录、推一条进度。
   * 停止信号到了就在批与批之间停;一批一条都没译成重试一次还不行就停。出错往外抛(已译的照留),由运行器记失败。
   */
  async execute(run: CAssistantRunRow, record: ActionRecord, ctx: ActionRunContext): Promise<ActionRecord> {
    const owner = { id: run.userId };
    const projectId = run.projectId!;
    const plan = await this.l10n.aiPlan(owner, projectId, record.lang);
    let current: ActionRecord = { ...record, total: plan.count, done: 0, remaining: plan.count, issues: 0 };
    const save = async (patch: Partial<ActionRecord>) => {
      current = { ...current, ...patch };
      const cost = await this.spent(run.id);
      const [row] = await db.update(cAssistantRuns)
        .set({ action: current, creationMpt: cost.mpt, costMilli: cost.milli, heartbeatAt: new Date() })
        .where(eq(cAssistantRuns.id, run.id)).returning();
      const state = row ? actionStateOf(row) : null;
      if (state) ctx.progress(state);
    };
    await save({});
    let empty = 0;
    for (let i = 0; i < plan.batches.length + EXTRA_BATCHES; i++) {
      if (ctx.signal.aborted) break;
      const r = await this.l10n.aiTranslate(owner, projectId, record.lang, undefined, { runId: run.id, signal: ctx.signal });
      await save({ done: (current.done ?? 0) + r.translated, remaining: r.remaining, issues: (current.issues ?? 0) + r.issues.length });
      if (r.phase === "done" || r.remaining === 0) break;
      if (r.translated === 0 && ++empty > EMPTY_BATCH_RETRIES) {
        log.warn(`小秘书补翻:一批一条都没译成,停下`, { runId: run.id, lang: record.lang });
        break;
      }
    }
    return current;
  }

  /** 动作轮结束时把最后的花费写进运行记录(出错、停止时也要) */
  async settle(run: CAssistantRunRow): Promise<{ creationMpt: number; costMilli: number }> {
    const cost = await this.spent(run.id);
    return { creationMpt: cost.mpt, costMilli: cost.milli };
  }

  // ---------- 状态更新 ----------

  /** 发起新一轮之前:各个动作轮后来怎样了,每个只说一次(说过的记 told) */
  async statusNotes(threadId: string): Promise<string[]> {
    const rows = await db.select().from(cAssistantRuns)
      .where(and(eq(cAssistantRuns.threadId, threadId), isNotNull(cAssistantRuns.action), sql`${cAssistantRuns.status} not in ('queued', 'running', 'waiting')`))
      .orderBy(asc(cAssistantRuns.createdAt));
    const notes: string[] = [];
    for (const row of rows) {
      const record = readActionRecord(row.action);
      if (!record || record.told) continue;
      notes.push(actionNote({ status: row.status, error: row.error, record, spent: formatPoints(Number(row.creationMpt)) }));
      await db.update(cAssistantRuns).set({ action: { ...record, told: true } }).where(eq(cAssistantRuns.id, row.id));
    }
    return notes;
  }
}
