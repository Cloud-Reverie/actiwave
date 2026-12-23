/**
 * 压缩对话(ADR-093):对话涨到模型的压缩阈值时由 runner 调用。怎么压、压完长什么样在 @actiwave/assistant 的 compact.ts;
 * 这里负责调模型写摘要、拼上最新的作品上下文和备忘、记一条压缩记录。
 * - 摘要用技能 assistant.util 的模型,没配或渠道没收下就用这一轮对话的模型;走我的 Codex 的对话由同一台电脑写摘要。
 *   费用和对话一样记在这一轮名下,扣秘书池。
 * - 摘要没写成(出错、额度不够、被截断)时退回只清旧的读取结果,不打断这一轮。
 */
import { Injectable } from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import {
  buildWorkContext, compactionHead, describeChanges, memoBlock, messageTokens, planCompaction, readSettings, summaryOf, summaryRequest, workOverview,
  SUMMARY_MAX_TOKENS, SUMMARY_SYSTEM_PROMPT, type EditState, type HistoryRow,
} from "@actiwave/assistant";
import { runKernel, type KernelModel } from "@actiwave/assistant-kernel";
import {
  cAssistantCompactions, cAssistantControl, cAssistantMemos, cAssistantThreads,
  type CAiLedgerRow, type CAssistantCompactionRow, type CAssistantRunRow,
} from "@actiwave/db";
import { db } from "../../infra/db/client";
import { log } from "../../common/log";
import { LlmService, type KernelCandidate } from "../llm/llm.service";
import { QuotaService } from "../llm/quota.service";
import { ASSISTANT_UTIL_SKILL, closeCall } from "./metering";
import { KERNEL_PROTOCOLS } from "./models";
import { WorkSnapshots } from "./work";

const byteLength = (s: string) => Buffer.byteLength(s, "utf8");
const PENDING_MAX = 60;

export interface CompactJob {
  run: CAssistantRunRow;
  rows: HistoryRow[];
  current: CAssistantCompactionRow | null;
  /** 现在整个请求多长、系统提示和工具定义占多少(token) */
  tokens: number;
  overhead: number;
  /** 这一轮对话用的模型 */
  candidate: KernelCandidate;
  /** 候选模型 → 内核模型 */
  modelOf(candidate: KernelCandidate, maxTokens: number): KernelModel;
  /** 走我的 Codex:只用这一轮对话的模型 */
  local: boolean;
  /** 还没应用的改动;不在作品里的对话为 null */
  edit: EditState | null;
  signal: AbortSignal;
  charged(row: CAiLedgerRow): Promise<void>;
}

@Injectable()
export class AssistantCompactor {
  constructor(private readonly llm: LlmService, private readonly quota: QuotaService, private readonly works: WorkSnapshots) {}

  /** 这个对话最近一次压缩;没压过为 null */
  async latest(threadId: string): Promise<CAssistantCompactionRow | null> {
    const [row] = await db.select().from(cAssistantCompactions).where(eq(cAssistantCompactions.threadId, threadId)).orderBy(desc(cAssistantCompactions.createdAt)).limit(1);
    return row ?? null;
  }

  /** 压一次,返回新的压缩记录;没什么可压、摘要也没写成时返回 null */
  async compact(job: CompactJob): Promise<CAssistantCompactionRow | null> {
    const { run, rows, current, tokens, overhead } = job;
    const plan = planCompaction({ rows, current, tokens, threshold: job.candidate.limits.compactThreshold, overhead });
    const written = !plan.enough && plan.summary ? await this.summarize(job, plan.summary.rows) : null;
    if (job.signal.aborted) return null;
    if (written && plan.summary) {
      const { head, memo } = await this.head(job, written.text, plan.summary.rows, plan.workContextTokens);
      const state = { seq: rows.at(-1)!.seq, trimSeq: plan.trim?.trimSeq ?? current?.trimSeq ?? 0, summarySeq: plan.summary.summarySeq, head };
      return this.save(job, { ...state, tokensAfter: plan.tokensOf(state), modelKey: written.modelKey }, memo);
    }
    return plan.trim ? this.save(job, { ...plan.trim, modelKey: null }) : null;
  }

  private async save(job: CompactJob, state: Pick<CAssistantCompactionRow, "seq" | "trimSeq" | "summarySeq" | "head" | "tokensAfter" | "modelKey">, memoSeen?: string): Promise<CAssistantCompactionRow> {
    const row = await db.transaction(async (tx) => {
      const [created] = await tx.insert(cAssistantCompactions).values({ ...state, threadId: job.run.threadId, runId: job.run.id, tokensBefore: Math.round(job.tokens) }).returning();
      // 摘要里带的是现在的备忘:下一句不用再说一次「备忘改过了」
      if (memoSeen !== undefined) await tx.update(cAssistantThreads).set({ memoSeen }).where(eq(cAssistantThreads.id, job.run.threadId));
      return created!;
    });
    log.info(`小秘书整理对话:约 ${row.tokensBefore} → ${row.tokensAfter} tokens${row.modelKey && state.summarySeq !== null ? ",压成了摘要" : ",清理了旧的读取结果"}`, { runId: job.run.id, threadId: job.run.threadId });
    return row;
  }

  /** 代替较早对话的那条消息:摘要加上作品现在的样子、还没应用的改动和备忘 */
  private async head(job: CompactJob, summary: string, rows: readonly HistoryRow[], maxContext: number): Promise<{ head: string; memo: string }> {
    const { userId, projectId } = job.run;
    const previous = job.current?.head ?? null;
    // 不在作品里的对话(ADR-094)没有作品上下文、备忘和改动,只留摘要和原话
    if (!projectId || !job.edit) return { head: compactionHead({ summary, rows, previous, workContext: "", pending: [] }), memo: "" };
    const [work, [control], [memoRow]] = await Promise.all([
      this.works.load(userId, projectId),
      db.select({ settings: cAssistantControl.settings }).from(cAssistantControl).where(eq(cAssistantControl.id, "global")),
      db.select({ memo: cAssistantMemos.memo }).from(cAssistantMemos).where(and(eq(cAssistantMemos.userId, userId), eq(cAssistantMemos.projectId, projectId))),
    ]);
    const memo = memoRow?.memo ?? "";
    const maxTokens = Math.min(readSettings(control?.settings).settings.fullWorkContextTokens, maxContext);
    const workContext = buildWorkContext({ script: work.script, overview: () => workOverview({}, { project: work.project }).text, maxTokens, when: "整理这个对话时" }).text;
    const changes = describeChanges(job.edit.base, job.edit.work, job.edit.staged).map((c) => `- ${[c.group.title, c.where, c.field].filter(Boolean).join(" · ")}`);
    const pending = changes.length > PENDING_MAX ? [...changes.slice(0, PENDING_MAX), `- 等共 ${changes.length} 处`] : changes;
    return { head: compactionHead({ summary, rows, previous, workContext, pending, memo: memoBlock(memo) }), memo };
  }

  /** 调模型写摘要:依次试候选,渠道没收下才换下一个;没写成返回 null */
  private async summarize(job: CompactJob, rows: readonly HistoryRow[]): Promise<{ text: string; modelKey: string } | null> {
    const { run, candidate } = job;
    const util = job.local ? [] : await this.llm.kernelCandidates(ASSISTANT_UTIL_SKILL, KERNEL_PROTOCOLS).catch(() => []);
    const candidates = [...util.filter((c) => c.modelKey !== candidate.modelKey), candidate];
    const owner = { userId: run.userId, projectId: run.projectId ?? undefined, skill: ASSISTANT_UTIL_SKILL, origin: "assistant" as const, originRef: run.id };
    for (const c of candidates) {
      const room = Math.max(8_000, Math.floor(c.limits.contextWindow * 0.7) - SUMMARY_MAX_TOKENS);
      const content = summaryRequest(rows, summaryOf(job.current?.head ?? null), room);
      let refused = false;
      const out = await runKernel({
        model: job.modelOf(c, SUMMARY_MAX_TOKENS), systemPrompt: SUMMARY_SYSTEM_PROMPT, tools: [], maxSteps: 1, signal: job.signal,
        history: [{ role: "user", content, timestamp: Date.now() }],
        hooks: {
          beforeCall: async ({ inputBytes, maxTokens }) => {
            const call = await this.quota.openCall({ channelId: c.channelId, modelKey: c.modelKey, context: c.context }, owner,
              { inputBytes: inputBytes + byteLength(SUMMARY_SYSTEM_PROMPT), maxTokens }, job.signal);
            return { finish: async (end) => { refused = end.notAccepted === true; await closeCall(call, end, job.charged); } };
          },
        },
      });
      if (job.signal.aborted) return null;
      const last = out.messages.at(-1) as { content?: Array<{ type?: string; text?: string }> } | undefined;
      const text = (last?.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("").trim();
      if (out.stop === "completed" && text) return { text, modelKey: c.modelKey };
      log.warn(`小秘书整理对话:${c.name} 没写成摘要(${out.stop}${out.error ? `:${out.error}` : ""})`, { runId: run.id, tokens: messageTokens({ content }) });
      if (!refused) return null;
    }
    return null;
  }
}
