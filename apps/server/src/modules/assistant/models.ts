/**
 * 渠道 → 内核模型(ADR-086)。渠道、模型、密钥都以我们自己的表为准(c_ai_channels、c_ai_models、技能设置),
 * Pi 内置的模型目录、默认地址和价格表都不用。第零期接 AICloud(OpenAI 兼容);mock 渠道用内核的本地模拟模型,
 * 本地开发和自动化测试不发网络请求。
 */
import { aicloudChatBase, aicloudContextWindow } from "@actiwave/llm";
import type { KernelModel } from "@actiwave/assistant-kernel";
import type { KernelCandidate } from "../llm/llm.service";

/** 小秘书内核接得了的渠道协议 */
export const KERNEL_PROTOCOLS: ReadonlySet<string> = new Set(["aicloud", "mock"]);

/** 候选模型 → 内核模型;maxTokens 是本轮的输出上限 */
export function kernelModelOf(c: KernelCandidate, maxTokens: number): KernelModel {
  if (c.protocol === "mock") return { api: "scripted", baseUrl: "", upstream: c.upstream, apiKey: "", name: c.name, maxTokens };
  if (c.protocol === "aicloud") {
    // 不传上下文长度时内核按 128K 算,对话长了输出上限会被悄悄压低(P-142)
    const contextWindow = aicloudContextWindow(c.upstream);
    return { api: "openai-completions", baseUrl: aicloudChatBase(c.baseUrl), upstream: c.upstream, apiKey: c.apiKey, name: c.name, maxTokens,
      ...(contextWindow ? { contextWindow } : {}) };
  }
  throw new Error(`小秘书还接不了「${c.protocol}」协议的渠道`);
}
