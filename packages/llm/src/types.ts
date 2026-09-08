/**
 * LLM Provider 抽象(ADR-019 / docs/agents.md §3):令牌型能力与任务型生成适配器分离。
 * provider 只管协议对接;prompt 组装/skill 路由在业务层(agent skills / server),保持模型无关。
 */
import type { ZodType } from "zod";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface ChatResult {
  /** 已剥离推理段(<think>)的最终正文 */
  content: string;
  usage?: TokenUsage;
}

/** 流式事件:delta = 增量正文(已滤推理段);done = 结束(带 usage,可能缺失) */
export type StreamEvent = { type: "delta"; text: string } | { type: "done"; usage?: TokenUsage };

/** chat 模型能力声明(ADR-031):轴只列真实互操作差异;不发明数字(maxOutputTokens 缺省=不限/未知) */
export interface LlmCapabilities {
  /** 是否接受 temperature 参数(部分推理系模型不收) */
  temperature: boolean;
  /** 是否支持流式(SSE 消费方据此降级,见 streamOrChat) */
  streaming: boolean;
  /** 单请求 max_tokens 上限;undefined=不限 */
  maxOutputTokens?: number;
}

export interface LLMProvider {
  readonly name: string;
  /** 当前渠道的能力声明(调用方降级依据) */
  capabilities(): LlmCapabilities;
  chat(req: ChatRequest): Promise<ChatResult>;
  stream(req: ChatRequest): AsyncIterable<StreamEvent>;
}

/** 一次参数级适配的记录(chat 无任务资产,仅日志不留 provenance) */
export interface LlmDegradation {
  field: string;
  from: string;
  to: string;
}

/**
 * chat 降级引擎(纯函数,ADR-031;与 generation 包的视频/图片降级同构):
 * 两轴都可安全降级,无 fatal——temperature 模型不收 → 丢弃;maxTokens 超上限 → clamp。
 * 降级仅记录不落库(chat 是同步请求/响应,无任务资产 provenance 可挂),由消费方 warn 留痕。
 */
export function degradeChatRequest(
  req: ChatRequest,
  caps: LlmCapabilities,
): { request: ChatRequest; degradations: LlmDegradation[] } {
  const degradations: LlmDegradation[] = [];
  const out = { ...req };
  if (out.temperature !== undefined && !caps.temperature) {
    degradations.push({ field: "temperature", from: String(out.temperature), to: "丢弃(模型不支持 temperature)" });
    delete out.temperature;
  }
  if (out.maxTokens !== undefined && caps.maxOutputTokens !== undefined && out.maxTokens > caps.maxOutputTokens) {
    degradations.push({ field: "maxTokens", from: String(out.maxTokens), to: `${caps.maxOutputTokens}(模型上限)` });
    out.maxTokens = caps.maxOutputTokens;
  }
  return { request: out, degradations };
}

/** 能力感知的流式入口:模型不支持流式时用 chat 包装成单 delta 流(消费方无感) */
export async function* streamOrChat(provider: LLMProvider, req: ChatRequest): AsyncIterable<StreamEvent> {
  if (provider.capabilities().streaming) {
    yield* provider.stream(req);
    return;
  }
  const result = await provider.chat(req);
  if (result.content) yield { type: "delta", text: result.content };
  yield { type: "done", usage: result.usage };
}

/** 剥离内联推理段:<think>…</think>(MiniMax-M3 等推理模型会把思考塞进 content) */
export function stripThink(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trimStart();
}

/**
 * 流式推理段过滤器(有状态,逐 delta 喂入):think 段内不放行,
 * 段外正文原样放行;tag 跨 delta 分裂由内部缓冲兜底。
 */
export class ThinkFilter {
  private buf = "";
  private inThink = false;

  push(delta: string): string {
    this.buf += delta;
    let out = "";
    for (;;) {
      if (this.inThink) {
        const end = this.buf.indexOf("</think>");
        if (end < 0) {
          // 保留可能是 "</thi…" 的尾巴,其余确定在 think 内丢弃
          const keep = Math.min(this.buf.length, "</think>".length - 1);
          this.buf = this.buf.slice(this.buf.length - keep);
          return out;
        }
        this.buf = this.buf.slice(end + "</think>".length);
        this.inThink = false;
        continue;
      }
      const start = this.buf.indexOf("<think>");
      if (start < 0) {
        const keep = Math.min(this.buf.length, "<think>".length - 1);
        out += this.buf.slice(0, this.buf.length - keep);
        this.buf = this.buf.slice(this.buf.length - keep);
        return out;
      }
      out += this.buf.slice(0, start);
      this.buf = this.buf.slice(start + "<think>".length);
      this.inThink = true;
    }
  }

  /** 流结束时冲刷缓冲(剥掉可能的半个 tag) */
  end(): string {
    const out = this.inThink ? "" : this.buf;
    this.buf = "";
    return out;
  }
}

/**
 * 结构化产出:要求模型只输出 JSON,取回后 zod 校验。
 * MVP 单次尝试;标准形态加「校验失败带错误回喂重试」(见 agents.md 标准方案#3)。
 */
export async function generateStructured<T>(
  provider: LLMProvider,
  req: ChatRequest,
  schema: ZodType<T>,
): Promise<T> {
  const result = await provider.chat({
    ...req,
    messages: [
      ...req.messages,
      {
        role: "system",
        content: "只输出一个符合要求的 JSON 对象,不要 markdown 代码块、不要解释。",
      },
    ],
  });
  const raw = stripThink(result.content)
    .replace(/^```(?:json)?\s*/m, "")
    .replace(/```\s*$/m, "")
    .trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  const parsed = schema.safeParse(JSON.parse(raw.slice(start, end + 1)));
  if (!parsed.success) {
    throw new Error(`LLM 结构化输出不符 schema: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  return parsed.data;
}
