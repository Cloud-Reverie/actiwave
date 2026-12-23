/** @actiwave/llm:LLM Provider 抽象(ADR-019)。server 与 agent 共用;prompt/skill 在业务层。 */
import type { MiniMaxConfig } from "./minimax";
import { MiniMaxProvider } from "./minimax";
import { MockProvider } from "./mock";
import { AnthropicProvider } from "./anthropic";
import { AICloudChatProvider } from "./aicloud";
import type { LLMProvider } from "./types";

export {
  stripThink,
  ThinkFilter,
  extractJsonObjects,
  generateStructured,
  degradeChatRequest,
  streamOrChat,
  messageText,
  hasImages,
  contentBytes,
  type ChatMessage,
  type ContentPart,
  type Effort,
  type ImageSource,
  type ChatRequest,
  type ChatResult,
  type LlmCapabilities,
  type LlmDegradation,
  type LLMProvider,
  type StreamEvent,
  type TokenUsage,
} from "./types";
export { MiniMaxProvider, type MiniMaxConfig } from "./minimax";
export { parseSSEChunk, OpenAICompatibleProvider, type OpenAICompatibleConfig } from "./openai-compatible";
export { AICloudChatProvider, aicloudChatBase, aicloudContextWindow, type AICloudChatConfig } from "./aicloud";
export { MockProvider, type MockOptions } from "./mock";
export { AnthropicProvider, AnthropicRefusalError, ANTHROPIC_DEFAULT_MODEL, type AnthropicConfig } from "./anthropic";
export { encryptSecret, decryptSecret, maskSecret, deriveAesKey } from "./crypto";
export { channelBillApi, fetchAicloudBills, yuanToMicro, type ChannelBillLine } from "./bills";

/** 能建 chat provider 的渠道类型(和下面的工厂一一对应) */
export const CHAT_PROVIDER_TYPES = ["minimax", "anthropic", "aicloud", "mock"] as const;

/** 这个渠道类型能不能跑文本模型(写提示词的模型列表、后台「创作者可选」开关用它把关) */
export function supportsChat(providerType: string): boolean {
  return (CHAT_PROVIDER_TYPES as readonly string[]).includes(providerType);
}

/**
 * provider type → chat provider 工厂(ADR-031,替代消费方私有 switch)。
 * 未知类型显式抛错(与 generation 包工厂同款约定)。
 */
export function createChatProvider(providerType: string, cfg?: MiniMaxConfig): LLMProvider {
  switch (providerType) {
    case "minimax":
      if (!cfg) throw new Error("minimax chat provider 需要配置(apiKey)");
      return new MiniMaxProvider(cfg);
    case "anthropic":
      if (!cfg) throw new Error("anthropic chat provider 需要配置(apiKey)");
      return new AnthropicProvider({ apiKey: cfg.apiKey, baseUrl: cfg.baseUrl });
    case "aicloud":
      if (!cfg) throw new Error("aicloud chat provider 需要配置(apiKey)");
      return new AICloudChatProvider(cfg);
    case "mock":
      return new MockProvider();
    default:
      throw new Error(`未知的 LLM 渠道类型 "${providerType}"(admin /admin/llm 渠道 type 目前支持 minimax/anthropic/aicloud/mock)`);
  }
}
