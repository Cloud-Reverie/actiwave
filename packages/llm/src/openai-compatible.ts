/**
 * OpenAI 兼容 chat/completions 渠道的共用实现(MiniMax、AICloud 都是这一形状):
 *  - POST {base}/chat/completions,Bearer 鉴权;stream:true 时按 SSE 逐行 data: 读取
 *  - 正文在 choices[].delta.content / message.content;推理模型的思考段要么内联 <think>(MiniMax-M3),
 *    要么单独放在 reasoning_content(AICloud 上的 DeepSeek)——后者不读,前者过滤
 *  - usage 在非流式响应与流式 chunk 里(AICloud 每个 chunk 都带累计值,取最后一次)
 *  - 业务错误可能走 HTTP 200:MiniMax 用 base_resp,OpenAI 兼容网关用 error 对象
 */
import {
  hasImages,
  messageText,
  stripThink,
  ThinkFilter,
  type ChatRequest,
  type ChatResult,
  type LlmCapabilities,
  type LLMProvider,
  type StreamEvent,
  type TokenUsage,
} from "./types";

type ErrorBody = {
  base_resp?: { status_code: number; status_msg: string };
  error?: { message?: string; code?: string | number } | string | null;
};

/** 200 响应里带的业务错误 → 可读消息;没有错误返回 undefined */
function bodyError(body: ErrorBody, label: string): string | undefined {
  if (body.base_resp && body.base_resp.status_code !== 0) return `${label} ${body.base_resp.status_code}: ${body.base_resp.status_msg}`;
  if (body.error) {
    if (typeof body.error === "string") return `${label}: ${body.error}`;
    const parts = [body.error.code, body.error.message].filter((x) => x !== undefined && x !== "");
    return `${label}: ${parts.join(" ") || "未知错误"}`;
  }
  return undefined;
}

/** 解析 SSE 数据行 → { content, usage, error? };返回 null 表示该行不可用,`[DONE]` 由调用方处理 */
export function parseSSEChunk(json: string, label = "MiniMax"): { content: string; usage?: TokenUsage; error?: string } | null {
  const chunk = JSON.parse(json) as ErrorBody & {
    choices?: Array<{ delta?: { content?: string | null } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
  };
  // 业务错误也可能走 200 + SSE chunk(此前被静默吞掉,ADR-032 修正)
  const error = bodyError(chunk, label);
  if (error) return { content: "", error };
  const content = chunk.choices?.[0]?.delta?.content ?? "";
  const usage = chunk.usage
    ? { promptTokens: chunk.usage.prompt_tokens ?? 0, completionTokens: chunk.usage.completion_tokens ?? 0 }
    : undefined;
  if (!content && !usage) return null;
  return { content, usage };
}

export interface OpenAICompatibleConfig {
  apiKey: string;
  /** 带版本段的接口根,如 https://api.minimax.chat/v1(请求发到 {baseUrl}/chat/completions) */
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
    // 保留超时的 name 和原错误:渠道健康把超时算作渠道的毛病(ADR-082),调用方自己取消的不算
    return Object.assign(new Error(`模型请求超时(${Math.round(ms / 1000)}s),请重试`, { cause: err }), err.name === "TimeoutError" ? { name: "TimeoutError" } : {});
  }
  return err instanceof Error ? err : new Error(String(err));
}

export abstract class OpenAICompatibleProvider implements LLMProvider {
  abstract readonly name: string;
  /** 报错里给人看的渠道名 */
  protected abstract readonly label: string;
  protected readonly base: string;
  private timeoutMs: number;

  constructor(
    private cfg: OpenAICompatibleConfig,
    defaultBaseUrl: string,
  ) {
    this.base = (cfg.baseUrl ?? defaultBaseUrl).replace(/\/+$/, "");
    this.timeoutMs = cfg.timeoutMs ?? 300_000;
  }

  capabilities(): LlmCapabilities {
    // 收 temperature、支持流式;maxOutputTokens 未核实不设
    return { temperature: true, streaming: true };
  }

  private body(req: ChatRequest, stream: boolean) {
    // 不支持图片:带图请求直接报错,不静默丢图(ADR-053 T7)
    if (hasImages(req.messages)) throw new Error(`${this.label} 渠道不支持图片输入,请在管理端把该技能路由到支持视觉的模型`);
    return {
      model: req.model,
      messages: req.messages.map((m) => ({ role: m.role, content: messageText(m.content) })),
      max_tokens: req.maxTokens,
      temperature: req.temperature,
      stream,
      // 流式默认不回 usage;OpenAI 兼容的显式开关(spike:不开则末尾 usage=null,计量拿不到)
      ...(stream ? { stream_options: { include_usage: true } } : {}),
    };
  }

  /** 发起 chat/completions 请求并做握手层校验(非 2xx/无 body → 可读错误) */
  private async post(req: ChatRequest, stream: boolean): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${this.base}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.cfg.apiKey}`, "Content-Type": "application/json" },
        // signal 同时管握手与 body 读取:总时长超时即中断整个流
        body: JSON.stringify(this.body(req, stream)),
        signal: withTimeout(req.signal, this.timeoutMs),
      });
    } catch (err) {
      throw friendlyAbort(err, this.timeoutMs);
    }
    if (!res.ok || !res.body) {
      throw Object.assign(new Error(`${this.label} ${stream ? "stream" : "chat"} ${res.status}: ${(await res.text()).slice(0, 300)}`), { status: res.status });
    }
    return res;
  }

  /** SSE data 行遍历(payload 已剥 data: 前缀,跳过空行与 [DONE];跨 chunk 分裂由行缓冲兜底) */
  private async *sse(res: Response): AsyncGenerator<string> {
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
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
        if (payload && payload !== "[DONE]") yield payload;
      }
    }
  }

  /**
   * 非流式语义、流式传输(ADR-032):长生成期间非流式连接上没有任何字节流动,
   * 会被网关/中间层当空闲连接掐断;流式保活,收完聚合为完整 ChatResult——
   * 对外契约不变,调用方(runSkillOnce/generateStructured)零感知。
   */
  async chat(req: ChatRequest): Promise<ChatResult> {
    const res = await this.post(req, true);
    let full = "";
    let usage: TokenUsage | undefined;
    for await (const payload of this.sse(res)) {
      const parsed = parseSSEChunk(payload, this.label);
      if (!parsed) continue;
      if (parsed.error) throw new Error(parsed.error);
      if (parsed.usage) usage = parsed.usage;
      full += parsed.content;
    }
    return { content: stripThink(full), usage };
  }

  /**
   * 非流式直取:结构化生成(generateStructured)优先走这里。
   * 流式聚合在长思考输出(M3 大 JSON)上偶发断流/内容缺失(候选 0、随机时长截断);
   * 非流式一次性返回完整 choices,实测稳定。仅 server 内部消费——不经网关,无空闲掐断问题。
   */
  async chatDirect(req: ChatRequest): Promise<ChatResult> {
    const res = await this.post(req, false);
    const data = (await res.json()) as ErrorBody & {
      choices?: { message?: { content?: string | null }; finish_reason?: string }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const error = bodyError(data, this.label);
    if (error) throw new Error(error);
    const choice = data.choices?.[0];
    const usage =
      data.usage && (data.usage.prompt_tokens !== undefined || data.usage.completion_tokens !== undefined)
        ? { promptTokens: data.usage.prompt_tokens ?? 0, completionTokens: data.usage.completion_tokens ?? 0 }
        : undefined;
    return { content: stripThink(choice?.message?.content ?? ""), usage, finishReason: choice?.finish_reason };
  }

  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    const res = await this.post(req, true);
    const filter = new ThinkFilter();
    let usage: TokenUsage | undefined;
    for await (const payload of this.sse(res)) {
      const parsed = parseSSEChunk(payload, this.label);
      if (!parsed) continue;
      if (parsed.error) throw new Error(parsed.error);
      if (parsed.usage) usage = parsed.usage;
      const text = filter.push(parsed.content);
      if (text) yield { type: "delta", text };
    }
    const tail = filter.end();
    if (tail) yield { type: "delta", text: tail };
    yield { type: "done", usage };
  }
}
