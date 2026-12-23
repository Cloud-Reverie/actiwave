/**
 * 一个文本模型实际用的上下文长度和压缩阈值(ADR-093):模型上填了就用填的;没填时上下文长度用平台认得的
 * (AICloud 的按 @actiwave/llm 的表,认不出的按保守的默认值),阈值按上下文长度自动算。
 */
import { aicloudContextWindow } from "@actiwave/llm";
import { autoCompactThreshold, DEFAULT_CONTEXT_WINDOW } from "@actiwave/assistant";
import type { CAiModelRow } from "@actiwave/db";

export interface ContextLimits {
  contextWindow: number;
  compactThreshold: number;
}

/** 没填上下文长度时用的值 */
export function autoContextWindow(protocol: string, upstream: string): number {
  return (protocol === "aicloud" ? aicloudContextWindow(upstream) : undefined) ?? DEFAULT_CONTEXT_WINDOW;
}

export function contextLimitsOf(m: Pick<CAiModelRow, "contextWindow" | "compactThreshold" | "upstream">, protocol: string): ContextLimits {
  const contextWindow = m.contextWindow ?? autoContextWindow(protocol, m.upstream);
  return { contextWindow, compactThreshold: m.compactThreshold ?? autoCompactThreshold(contextWindow) };
}
