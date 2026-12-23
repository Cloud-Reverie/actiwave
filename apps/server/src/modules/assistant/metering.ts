/**
 * 小秘书自己的模型调用怎么计费(ADR-086、ADR-093):技能键,和内核的用量、结局到结算的换算。
 * 对话轮和压缩对话的摘要共用。
 */
import type { CallEnd, KernelUsage } from "@actiwave/assistant-kernel";
import type { ChatUsage } from "@actiwave/db/budget";
import type { CAiLedgerRow } from "@actiwave/db";
import type { LocalRun } from "../codex-link/local-text";
import type { MeteredCall } from "../llm/quota.service";

/** 对话轮 */
export const ASSISTANT_SKILL = "assistant.chat";
/** 整理对话:把较早的部分压成摘要 */
export const ASSISTANT_UTIL_SKILL = "assistant.util";

/** 内核的用量 → 结算用量:promptTokens 是全部输入(含缓存) */
export function chatUsageOf(u: KernelUsage): ChatUsage {
  return { promptTokens: u.input + u.cacheRead + u.cacheWrite, completionTokens: u.output, cacheReadTokens: u.cacheRead, cacheWriteTokens: u.cacheWrite };
}

/** 渠道没收下请求的错误(带状态码,渠道健康按它判断是不是渠道的毛病) */
function refusalError(end: CallEnd): Error {
  return Object.assign(new Error(end.error ?? "渠道没有收下请求"), end.status ? { status: end.status } : {});
}

/** 一次调用收尾:答完了按用量结算,渠道没收下就释放预占,其余转待核对。charged 收到结算的那条流水 */
export async function closeCall(call: MeteredCall, end: CallEnd, charged: (row: CAiLedgerRow) => Promise<void>): Promise<void> {
  if (end.outcome === "ok") {
    const row = await call.settle(end.usage ? chatUsageOf(end.usage) : undefined, end.meta?.local as LocalRun | undefined);
    if (row) await charged(row);
  } else if (end.outcome === "error" && end.notAccepted) {
    await call.release(refusalError(end));
  } else {
    await call.uncertain();
  }
}
