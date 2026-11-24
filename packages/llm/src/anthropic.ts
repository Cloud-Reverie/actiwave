/**
 * Anthropic provider(ADR-053 T7):官方 @anthropic-ai/sdk 调 Messages API。
 * - 图片:ContentPart 的 url / base64 转 image 内容块。
 * - 结构化输出:ChatRequest.outputSchema → output_config.format(SDK zodOutputFormat),调用方仍做 zod 校验。
 * - 推理力度:output_config.effort;Claude Opus 5.5 默认 medium,这里按请求显式设置。
 * - 拒答:开启服务端回退(fallbacks: "default");整条链都拒答时报错,不返回半截内容。
 * - system 消息合并为顶层 system。
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { ChatMessage, ChatRequest, ChatResult, ContentPart, LlmCapabilities, LLMProvider, StreamEvent } from "./types";
import { messageText } from "./types";

export interface AnthropicConfig {
  apiKey: string;
  /** 缺省官方地址;管理端可填代理地址 */
  baseUrl?: string;
  timeoutMs?: number;
}

/** 管理端未指定时的默认模型 */
export const ANTHROPIC_DEFAULT_MODEL = "claude-opus-5-5";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

type BetaContent = Anthropic.Beta.Messages.BetaContentBlockParam;

function toBlocks(content: ChatMessage["content"]): string | BetaContent[] {
  if (typeof content === "string") return content;
  return content.map((p: ContentPart): BetaContent =>
    p.type === "text"
      ? { type: "text", text: p.text }
      : {
          type: "image",
          source: p.source.kind === "url" ? { type: "url", url: p.source.url } : { type: "base64", media_type: p.source.mediaType, data: p.source.data },
        },
  );
}

export class AnthropicRefusalError extends Error {
  constructor(readonly category: string | null) {
    super(`模型拒绝了这次请求${category ? `(${category})` : ""},请调整输入后重试`);
    this.name = "AnthropicRefusalError";
  }
}

export class AnthropicProvider implements LLMProvider {
  readonly name = "anthropic";
  private client: Anthropic;

  constructor(cfg: AnthropicConfig, client?: Anthropic) {
    const baseURL = cfg.baseUrl?.trim() ? cfg.baseUrl.trim().replace(/\/$/, "") : undefined;
    this.client = client ?? new Anthropic({ apiKey: cfg.apiKey, ...(baseURL ? { baseURL } : {}), timeout: cfg.timeoutMs ?? 300_000 });
  }

  capabilities(): LlmCapabilities {
    // 当前 Claude 模型不收 temperature(会 400),由 degradeChatRequest 丢弃
    return { temperature: false, streaming: true, vision: true, structuredOutput: true, maxOutputTokens: 64_000 };
  }

  private params(req: ChatRequest) {
    const system = req.messages.filter((m) => m.role === "system").map((m) => messageText(m.content)).join("\n\n");
    const messages = req.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({ role: m.role as "user" | "assistant", content: toBlocks(m.content) }));
    const output_config = {
      ...(req.effort ? { effort: req.effort } : {}),
      ...(req.outputSchema ? { format: zodOutputFormat(req.outputSchema as never) } : {}),
    };
    return {
      model: req.model,
      max_tokens: req.maxTokens ?? 16_000,
      ...(system ? { system } : {}),
      messages,
      ...(Object.keys(output_config).length ? { output_config } : {}),
      betas: [FALLBACK_BETA],
      fallbacks: "default" as const,
    };
  }

  private static result(msg: Anthropic.Beta.Messages.BetaMessage): ChatResult {
    if (msg.stop_reason === "refusal") throw new AnthropicRefusalError(msg.stop_details?.category ?? null);
    const content = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    return {
      content,
      usage: { promptTokens: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0), completionTokens: msg.usage.output_tokens },
      finishReason: msg.stop_reason === "max_tokens" ? "length" : msg.stop_reason === "end_turn" ? "stop" : (msg.stop_reason ?? undefined),
    };
  }

  /** 走流式拿完整消息:大 max_tokens 不触发 HTTP 超时 */
  async chat(req: ChatRequest): Promise<ChatResult> {
    const stream = this.client.beta.messages.stream(this.params(req), { signal: req.signal });
    return AnthropicProvider.result(await stream.finalMessage());
  }

  async chatDirect(req: ChatRequest): Promise<ChatResult> {
    return this.chat(req);
  }

  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    const stream = this.client.beta.messages.stream(this.params(req), { signal: req.signal });
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield { type: "delta", text: event.delta.text };
    }
    const final = AnthropicProvider.result(await stream.finalMessage());
    yield { type: "done", usage: final.usage };
  }
}
