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

export interface LLMProvider {
  readonly name: string;
  chat(req: ChatRequest): Promise<ChatResult>;
  stream(req: ChatRequest): AsyncIterable<StreamEvent>;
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
