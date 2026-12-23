/** 后台「模型」页的上下文长度和压缩阈值(ADR-093):两个可留空的整数输入框 → 要保存的值,和旁边的说明 */
import { autoCompactThreshold, COMPACT_THRESHOLD_MIN, compactThresholdProblem, CONTEXT_WINDOW_MAX, CONTEXT_WINDOW_MIN } from "@actiwave/api";

export interface ModelContext {
  contextWindow: number | null;
  compactThreshold: number | null;
}

/** 「1,000,000」「1000000」→ 整数;空 = null;写得不对 = NaN */
export function parseTokens(text: string): number | null {
  const t = text.replace(/[,，\s]/g, "");
  if (!t) return null;
  return /^\d+$/.test(t) ? Number(t) : NaN;
}

export const tokensText = (n: number | null): string => (n === null ? "" : n.toLocaleString("en-US"));

/** autoWindow 是没填上下文长度时用的值;新增模型时还不知道,为 null */
export function modelContext(windowText: string, thresholdText: string, autoWindow: number | null): ModelContext | { error: string } {
  const contextWindow = parseTokens(windowText);
  const compactThreshold = parseTokens(thresholdText);
  if (Number.isNaN(contextWindow) || Number.isNaN(compactThreshold)) return { error: "请填写整数，或留空使用自动值。" };
  if (contextWindow !== null && (contextWindow < CONTEXT_WINDOW_MIN || contextWindow > CONTEXT_WINDOW_MAX)) {
    return { error: `上下文长度应在 ${tokensText(CONTEXT_WINDOW_MIN)}～${tokensText(CONTEXT_WINDOW_MAX)} 之间。` };
  }
  if (compactThreshold !== null) {
    const window = contextWindow ?? autoWindow;
    const problem = window !== null ? compactThresholdProblem(compactThreshold, window) : compactThreshold < COMPACT_THRESHOLD_MIN ? `压缩阈值不能低于 ${COMPACT_THRESHOLD_MIN}` : null;
    if (problem) return { error: `${problem}。` };
  }
  return { contextWindow, compactThreshold };
}

/** 压缩阈值留空时用的值;上下文长度还不知道时为 null */
export function autoThresholdFor(windowText: string, autoWindow: number | null): number | null {
  const typed = parseTokens(windowText);
  const window = typed === null || Number.isNaN(typed) ? autoWindow : typed;
  return window === null ? null : autoCompactThreshold(window);
}
