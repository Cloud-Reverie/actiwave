/** Mock provider:测试/CI/无 key 开发用——契约即实现,不烧钱(docs/architecture/generation.md) */
import { messageText, type ChatRequest, type ChatResult, type LlmCapabilities, type LLMProvider, type StreamEvent } from "./types";

export interface MockOptions {
  /** 固定回复或按请求生成;缺省回显最后一条 user 消息 */
  reply?: string | ((req: ChatRequest) => string);
  delayMs?: number;
}

export class MockProvider implements LLMProvider {
  readonly name = "mock";

  constructor(private opts: MockOptions = {}) {}

  capabilities(): LlmCapabilities {
    return { temperature: true, streaming: true, vision: true };
  }

  private resolve(req: ChatRequest): string {
    if (typeof this.opts.reply === "function") return this.opts.reply(req);
    if (this.opts.reply !== undefined) return this.opts.reply;
    const last = [...req.messages].reverse().find((m) => m.role === "user");
    return `echo:${last ? messageText(last.content) : ""}`;
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    if (this.opts.delayMs) await new Promise((r) => setTimeout(r, this.opts.delayMs));
    const content = this.resolve(req);
    return {
      content,
      usage: { promptTokens: req.messages.reduce((n, m) => n + messageText(m.content).length, 0), completionTokens: content.length },
    };
  }

  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    const content = this.resolve(req);
    const step = Math.max(1, Math.ceil(content.length / 8));
    for (let i = 0; i < content.length; i += step) {
      if (this.opts.delayMs) await new Promise((r) => setTimeout(r, this.opts.delayMs));
      yield { type: "delta", text: content.slice(i, i + step) };
    }
    yield { type: "done", usage: { promptTokens: 1, completionTokens: 1 } };
  }
}
