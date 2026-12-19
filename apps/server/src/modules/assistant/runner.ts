/**
 * 跑一轮(ADR-086):在内核的钩子上挂计费、每步落库、限额与事件。
 * - 每次模型调用前按 QuotaService 预占(技能 assistant.chat,来源 assistant,来源编号 = 这一轮的 id),结束时按用量结算;
 *   渠道确定没收下请求时释放预占,从已落库的那一步改用技能模型顺序里的下一个续跑;
 * - 每条消息(用户、助手、工具结果)都落库,助手消息在它要的工具执行之前落库;
 * - 步数上限、每轮费用软上限、空转次数取运行记录上的限额快照;
 * - 停止:执行器的信号,加上库里的停止标记(第四期执行器在别的进程时靠它)。
 * 第零期只有读类工具;用户消息在发起时已经落库,内核总是从历史续跑。
 */
import { Injectable } from "@nestjs/common";
import { asc, eq, max } from "drizzle-orm";
import { addUsage, runKernel, ZERO_USAGE, type CallEnd, type KernelEvent, type KernelHooks, type KernelMessage, type KernelOutcome, type KernelTool, type KernelUsage } from "@actiwave/assistant-kernel";
import { buildSystemPrompt, parseInput, personaOf, READ_TOOLS, toJsonSchema, toolError, ToolInputError, type ToolOutput, type TurnLimits } from "@actiwave/assistant";
import type { ChatUsage } from "@actiwave/db/budget";
import { cAssistantMessages, cAssistantRuns, cAssistantThreads, type CAiLedgerRow, type CAssistantMessageRow } from "@actiwave/db";
import { db } from "../../infra/db/client";
import { log } from "../../common/log";
import { LlmService, type KernelCandidate } from "../llm/llm.service";
import { QuotaService } from "../llm/quota.service";
import type { RunContext } from "./executor";
import { KERNEL_PROTOCOLS, kernelModelOf } from "./models";
import { assistantView, runView, toolLabel, usageOf, userView } from "./views";
import { WorkSnapshots, type WorkSnapshot } from "./work";

export const ASSISTANT_SKILL = "assistant.chat";

/** 内核的用量 → 结算用量:promptTokens 是全部输入(含缓存) */
export function chatUsageOf(u: KernelUsage): ChatUsage {
  return { promptTokens: u.input + u.cacheRead + u.cacheWrite, completionTokens: u.output, cacheReadTokens: u.cacheRead, cacheWriteTokens: u.cacheWrite };
}

/** 渠道没收下请求的错误(带状态码,渠道健康按它判断是不是渠道的毛病) */
function refusalError(end: CallEnd): Error {
  return Object.assign(new Error(end.error ?? "渠道没有收下请求"), end.status ? { status: end.status } : {});
}

/** 已落库的历史:出错或被取消的助手消息不回传给模型(界面照样显示) */
export function historyOf(rows: CAssistantMessageRow[]): KernelMessage[] {
  return rows
    .filter((r) => {
      if (r.role !== "assistant") return true;
      const stop = (r.content as { stopReason?: string }).stopReason;
      return stop !== "error" && stop !== "aborted";
    })
    .map((r) => r.content as KernelMessage);
}

const byteLength = (s: string) => Buffer.byteLength(s, "utf8");

/** 本轮的累计:步数、用量、成本、点数,以及谁让本轮提前结束 */
interface TurnState {
  steps: number;
  usage: KernelUsage;
  costMilli: number;
  chatMpt: number;
  modelKey: string | null;
  endedBy: "cost_limit" | "repeat_error" | null;
  lastNotAccepted: boolean;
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
  ) {}

  async run(runId: string, ctx: RunContext): Promise<void> {
    const [run] = await db.select().from(cAssistantRuns).where(eq(cAssistantRuns.id, runId));
    if (!run) return;
    const limits = run.limits as TurnLimits;
    const state: TurnState = { steps: 0, usage: { ...ZERO_USAGE }, costMilli: 0, chatMpt: 0, modelKey: null, endedBy: null, lastNotAccepted: false, lastError: null, summaries: new Map() };
    // 本地的停止信号:执行器的停止和库里的停止标记都会触发它
    const local = new AbortController();
    const stopLocal = () => local.abort(ctx.signal.reason);
    if (ctx.signal.aborted) stopLocal();
    ctx.signal.addEventListener("abort", stopLocal, { once: true });

    const finish = async (status: "completed" | "cancelled" | "failed", stopReason: string, error: string | null) => {
      const now = new Date();
      const [row] = await db.update(cAssistantRuns)
        .set({ status, stopReason, error: error ? error.slice(0, 500) : null, steps: state.steps, usage: state.usage, costMilli: state.costMilli,
          chatMpt: state.chatMpt, modelKey: state.modelKey, finishedAt: now, heartbeatAt: now })
        .where(eq(cAssistantRuns.id, runId)).returning();
      await db.update(cAssistantThreads).set({ lastRunAt: now, updatedAt: now }).where(eq(cAssistantThreads.id, run.threadId));
      ctx.emit({ type: "status", status });
      ctx.emit({ type: "end", run: runView(row!) });
    };

    try {
      if (local.signal.aborted) return await finish("cancelled", "cancelled", null);
      await db.update(cAssistantRuns).set({ status: "running", startedAt: new Date(), heartbeatAt: new Date() }).where(eq(cAssistantRuns.id, runId));
      ctx.emit({ type: "status", status: "running" });

      const candidates = await this.llm.kernelCandidates(ASSISTANT_SKILL, KERNEL_PROTOCOLS);
      if (!run.projectId) throw new Error("这个对话没有关联作品");
      const work = await this.works.load(run.userId, run.projectId);
      const systemPrompt = buildSystemPrompt(personaOf(run.persona));
      const tools = this.tools(work, limits, state);
      // 预占按整个请求估:消息之外还有系统提示和工具定义
      const overheadBytes = byteLength(systemPrompt) + byteLength(JSON.stringify(tools.map((t) => [t.name, t.description, t.parameters])));
      let nextSeq = await this.nextSeq(run.threadId);

      let outcome: KernelOutcome | null = null;
      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i]!;
        state.modelKey = candidate.modelKey;
        state.lastNotAccepted = false;
        const rows = await db.select().from(cAssistantMessages).where(eq(cAssistantMessages.threadId, run.threadId)).orderBy(asc(cAssistantMessages.seq));
        const hooks = this.hooks(run, candidate, state, limits, overheadBytes, local, ctx, () => nextSeq++);
        outcome = await runKernel({
          model: this.modelOf(candidate, limits.maxOutputTokens), systemPrompt, tools, history: historyOf(rows), hooks,
          signal: local.signal, maxSteps: Math.max(1, limits.maxSteps - state.steps), effort: limits.effort,
        });
        if (outcome.stop === "failed" && state.lastNotAccepted && i + 1 < candidates.length && !local.signal.aborted) {
          log.warn(`小秘书的模型 ${candidate.name} 没收下请求,换 ${candidates[i + 1]!.name} 续跑`, { runId, from: candidate.modelKey, to: candidates[i + 1]!.modelKey });
          continue;
        }
        break;
      }
      const o = outcome!;
      switch (o.stop) {
        case "aborted": return await finish("cancelled", "cancelled", null);
        case "failed": return await finish("failed", "failed", o.error ?? "模型调用失败");
        case "ended": return await finish("completed", state.endedBy ?? "ended", null);
        default: return await finish("completed", o.stop, null);
      }
    } catch (err) {
      log.warn(`小秘书运行 ${runId} 失败: ${err instanceof Error ? err.message : String(err)}`, { runId });
      await finish(local.signal.aborted ? "cancelled" : "failed", local.signal.aborted ? "cancelled" : "failed", err instanceof Error ? err.message : String(err));
    } finally {
      ctx.signal.removeEventListener("abort", stopLocal);
    }
  }

  /** 候选模型 → 内核模型(测试在这里换上按脚本回答的模型) */
  protected modelOf(candidate: KernelCandidate, maxTokens: number) {
    return kernelModelOf(candidate, maxTokens);
  }

  private async nextSeq(threadId: string): Promise<number> {
    const [row] = await db.select({ seq: max(cAssistantMessages.seq) }).from(cAssistantMessages).where(eq(cAssistantMessages.threadId, threadId));
    return (row?.seq ?? 0) + 1;
  }

  /** 读类工具 → 内核工具:参数再校验一次,出错的结果还给模型;同一个错误连续出现到上限就让本轮收尾 */
  private tools(work: WorkSnapshot, limits: TurnLimits, state: TurnState): KernelTool[] {
    return READ_TOOLS.map(({ spec, run }) => ({
      name: spec.name,
      label: spec.label,
      description: spec.description,
      parameters: toJsonSchema(spec.input),
      execute: async (args) => {
        let out: ToolOutput;
        try {
          out = run(parseInput(spec, args), { project: work.project });
        } catch (err) {
          out = toolError(err instanceof ToolInputError ? err.message : `读取出错:${err instanceof Error ? err.message : String(err)}`);
        }
        if (out.isError) {
          const key = `${spec.name}\n${JSON.stringify(args ?? {})}\n${out.text}`;
          state.lastError = state.lastError?.key === key ? { key, count: state.lastError.count + 1 } : { key, count: 1 };
          if (state.lastError.count >= limits.repeatErrorLimit) state.endedBy = "repeat_error";
        } else {
          state.lastError = null;
        }
        return { text: out.text, details: { summary: out.summary }, ...(out.isError ? { isError: true } : {}) };
      },
    }));
  }

  private hooks(
    run: typeof cAssistantRuns.$inferSelect, candidate: KernelCandidate, state: TurnState, limits: TurnLimits, overheadBytes: number,
    local: AbortController, ctx: RunContext, seq: () => number,
  ): KernelHooks {
    const owner = { userId: run.userId, projectId: run.projectId ?? undefined, skill: ASSISTANT_SKILL, origin: "assistant" as const, originRef: run.id };
    const route = { channelId: candidate.channelId, modelKey: candidate.modelKey, context: candidate.context };
    const addCost = async (row: CAiLedgerRow) => {
      state.costMilli += Number(row.costMilli ?? 0);
      state.chatMpt += Number(row.chargedMpt ?? row.listMpt ?? 0);
      await db.update(cAssistantRuns).set({ costMilli: state.costMilli, chatMpt: state.chatMpt }).where(eq(cAssistantRuns.id, run.id));
    };
    const persist = async (message: KernelMessage) => {
      const role = message.role;
      const text = role === "assistant" ? null : role === "toolResult" ? this.toolSummary(message, state) : null;
      const [row] = await db.insert(cAssistantMessages).values({
        threadId: run.threadId, seq: seq(), role, content: message, runId: run.id,
        text: role === "assistant" ? assistantTextOf(message) : text,
        usage: role === "assistant" ? usageOf(message.usage) : null,
      }).returning();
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
            if (end.outcome === "ok") {
              const row = await call.settle(end.usage ? chatUsageOf(end.usage) : undefined);
              if (row) await addCost(row);
            } else if (end.outcome === "error" && end.notAccepted) {
              state.lastNotAccepted = true;
              await call.release(refusalError(end));
            } else {
              await call.uncertain();
            }
          },
        };
      },
      afterStep: async ({ usage }) => {
        state.usage = addUsage(state.usage, usage);
        await db.update(cAssistantRuns)
          .set({ steps: state.steps, usage: state.usage, modelKey: state.modelKey, heartbeatAt: new Date() })
          .where(eq(cAssistantRuns.id, run.id));
        if (state.endedBy === "repeat_error") return "end";
        if (state.costMilli >= limits.turnCostLimitMilli) {
          state.endedBy = "cost_limit";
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
            ctx.emit({ type: "tool_end", callId: event.callId, name: event.name, isError: event.isError, summary: text });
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
