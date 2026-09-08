/** MiniMax provider(OpenAI 兼容;spike 事实见 docs/agents.md MVP 段):
 *  - 国内站 https://api.minimax.chat/v1(国际站 .io 是另一套账号体系)
 *  - chat/completions + stream:true;content 内联 <think> 推理段,必须过滤
 *  - usage 在非流式响应与流式末尾 chunk */
import {
  stripThink,
  ThinkFilter,
  type ChatRequest,
  type ChatResult,
  type LlmCapabilities,
  type LLMProvider,
  type StreamEvent,
  type TokenUsage,
} from "./types";

/** 解析 SSE 数据行 → { content, usage };返回 null 表示该行不可用,`[DONE]` 由调用方处理 */
export function parseSSEChunk(json: string): { content: string; usage?: TokenUsage } | null {
  const chunk = JSON.parse(json) as {
    choices?: Array<{ delta?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
  };
  const content = chunk.choices?.[0]?.delta?.content ?? "";
  const usage = chunk.usage
    ? { promptTokens: chunk.usage.prompt_tokens ?? 0, completionTokens: chunk.usage.completion_tokens ?? 0 }
    : undefined;
  if (!content && !usage) return null;
  return { content, usage };
}

export interface MiniMaxConfig {
  apiKey: string;
  baseUrl?: string;
  /** 非流式请求整体超时;流式=从发起到读尽的总超时(超时会中断 body 读取)。默认 300s */
  timeoutMs?: number;
}

/** 组合调用方 signal 与超时(慢/挂死请求不能无限占着调用方) */
function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timer = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timer]) : timer;
}

function friendlyAbort(err: unknown, ms: number): Error {
  if (err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError")) {
    return new Error(`模型请求超时(${Math.round(ms / 1000)}s),请重试`);
  }
  return err instanceof Error ? err : new Error(String(err));
}

export class MiniMaxProvider implements LLMProvider {
  readonly name = "minimax";
  private base: string;
  private timeoutMs: number;

  constructor(private cfg: MiniMaxConfig) {
    this.base = (cfg.baseUrl ?? "https://api.minimax.chat/v1").replace(/\/$/, "");
    this.timeoutMs = cfg.timeoutMs ?? 300_000;
  }

  capabilities(): LlmCapabilities {
    // 国内站 chat/completions 全系收 temperature、支持流式;maxOutputTokens 未核实不设
    return { temperature: true, streaming: true };
  }

  private body(req: ChatRequest, stream: boolean) {
    return {
      model: req.model,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
      max_tokens: req.maxTokens,
      temperature: req.temperature,
      stream,
      // 流式默认不回 usage;OpenAI 兼容的显式开关(spike:不开则末尾 usage=null,计量拿不到)
      ...(stream ? { stream_options: { include_usage: true } } : {}),
    };
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    let res: Response;
    try {
      res = await fetch(`${this.base}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.cfg.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(this.body(req, false)),
        signal: withTimeout(req.signal, this.timeoutMs),
      });
    } catch (err) {
      throw friendlyAbort(err, this.timeoutMs);
    }
    if (!res.ok) {
      throw new Error(`MiniMax chat ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      base_resp?: { status_code: number; status_msg: string };
    };
    // MiniMax 业务错误也可能 200(base_resp.status_code != 0)
    if (data.base_resp && data.base_resp.status_code !== 0) {
      throw new Error(`MiniMax chat ${data.base_resp.status_code}: ${data.base_resp.status_msg}`);
    }
    const usage = data.usage
      ? { promptTokens: data.usage.prompt_tokens ?? 0, completionTokens: data.usage.completion_tokens ?? 0 }
      : undefined;
    return { content: stripThink(data.choices?.[0]?.message?.content ?? ""), usage };
  }

  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    let res: Response;
    try {
      res = await fetch(`${this.base}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.cfg.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(this.body(req, true)),
        // signal 同时管握手与 body 读取:总时长超时即中断整个流
        signal: withTimeout(req.signal, this.timeoutMs),
      });
    } catch (err) {
      throw friendlyAbort(err, this.timeoutMs);
    }
    if (!res.ok || !res.body) {
      throw new Error(`MiniMax stream ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const filter = new ThinkFilter();
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    let usage: TokenUsage | undefined;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += value;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        const parsed = parseSSEChunk(payload);
        if (!parsed) continue;
        if (parsed.usage) usage = parsed.usage;
        const text = filter.push(parsed.content);
        if (text) yield { type: "delta", text };
      }
    }
    const tail = filter.end();
    if (tail) yield { type: "delta", text: tail };
    yield { type: "done", usage };
  }
}
