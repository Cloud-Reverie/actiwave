/**
 * LLM Provider 抽象(ADR-019;现状见 docs/architecture/generation.md):令牌型能力与任务型生成适配器分离。
 * provider 只管协议对接;prompt 组装/skill 路由在业务层(agent skills / server),保持模型无关。
 */
import type { ZodType } from "zod";

/** 图片来源:站内资产公网可达时传 URL,否则由服务端读文件后传 base64(ADR-053 T7) */
export type ImageSource =
  | { kind: "url"; url: string }
  | { kind: "base64"; mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; data: string };

/** 消息内容片段;只有声明 capabilities().vision 的渠道接受图片 */
export type ContentPart = { type: "text"; text: string } | { type: "image"; source: ImageSource };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  /**
   * 结构化输出:支持的渠道(capabilities().structuredOutput)按 schema 约束输出,
   * 其余渠道忽略(仍靠提示词约束 + 调用方 zod 校验)。
   */
  outputSchema?: ZodType;
  /** 推理力度(支持的渠道使用,其余忽略) */
  effort?: Effort;
}

/** 消息内容 → 纯文本(拼接文本片段,忽略图片) */
export function messageText(content: ChatMessage["content"]): string {
  return typeof content === "string" ? content : content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
}

/** 请求是否带图片 */
export function hasImages(messages: ChatMessage[]): boolean {
  return messages.some((m) => typeof m.content !== "string" && m.content.some((p) => p.type === "image"));
}

/** 计费估算用的输入字节:文本按 UTF-8,图片按 base64 长度或 URL 的固定估值 */
export function contentBytes(content: ChatMessage["content"]): number {
  if (typeof content === "string") return new TextEncoder().encode(content).length;
  return content.reduce((n, p) => n + (p.type === "text" ? new TextEncoder().encode(p.text).length : p.source.kind === "base64" ? p.source.data.length : 200_000), 0);
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface ChatResult {
  /** 已剥离推理段(<think>)的最终正文 */
  content: string;
  usage?: TokenUsage;
  /** 终止原因(stop=自然结束/length=token 上限;非流式直取才有,流式聚合缺省) */
  finishReason?: string;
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
  /** 是否接受图片片段(不接受的渠道遇到图片直接报错,不静默丢图) */
  vision?: boolean;
  /** 是否支持按 schema 约束输出(ChatRequest.outputSchema) */
  structuredOutput?: boolean;
}

export interface LLMProvider {
  readonly name: string;
  /** 当前渠道的能力声明(调用方降级依据) */
  capabilities(): LlmCapabilities;
  chat(req: ChatRequest): Promise<ChatResult>;
  stream(req: ChatRequest): AsyncIterable<StreamEvent>;
  /** 非流式直取(可选):结构化生成优先——流式聚合对长思考输出偶发断流(见 MiniMaxProvider 注释) */
  chatDirect?(req: ChatRequest): Promise<ChatResult>;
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

/**
 * 剥离内联推理段:<think>…</think>(MiniMax-M3 等推理模型会把思考塞进 content)。
 * 未闭合的尾部 <think>…(长思考被 max_tokens 截断时出现)也一并剥除——
 * 与 ThinkFilter.end() 的流式语义对齐(截断在思考内=正文为空),否则思考文本
 * 混进 generateStructured 的候选扫描,报出「JSON 非法」的误导性错误。
 */
export function stripThink(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/<think>[\s\S]*$/g, "")
    .trimStart();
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
 * 字符串感知扫描:提取 raw 中所有顶层平衡的 JSON 对象文本(按出现顺序)。
 * 取代「首个 { 到末个 }」切片——模型输出多对象/对象后带尾随文本时,旧切片跨对象必坏
 * (实测 M3 在长 JSON 场景偶发输出前导小结对象;position ~196 处 `}{` 相接即此症状)。
 */
export function extractJsonObjects(raw: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = -1;
  let inStr = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}") {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start >= 0) out.push(raw.slice(start, i + 1));
      }
    }
  }
  return out;
}

/**
 * 结构化产出:要求模型只输出 JSON,取回后 zod 校验。
 * 候选=全部顶层 JSON 对象,首个过 schema 的胜出(多对象/尾随文本容忍);
 * 无候选(截断)或全部不符 → 报错带原文头部,便于排查。
 * ADR-041:回传 usage(此前旁路不记流水,成本账本缺 JSON skill 一大块)。
 */
export async function generateStructured<T>(
  provider: LLMProvider,
  req: ChatRequest,
  schema: ZodType<T>,
): Promise<{ data: T; usage?: TokenUsage }> {
  const constrained = provider.capabilities().structuredOutput === true;
  const call: ChatRequest = constrained
    ? { ...req, outputSchema: schema }
    : {
        ...req,
        messages: [
          ...req.messages,
          {
            role: "system",
            content: "只输出一个符合要求的 JSON 对象,不要 markdown 代码块、不要解释。",
          },
        ],
      };
  const result = await (provider.chatDirect?.(call) ?? provider.chat(call));
  const raw = stripThink(result.content)
    .replace(/^```(?:json)?\s*/m, "")
    .replace(/```\s*$/m, "")
    .trim();
  const failures: string[] = [];
  let balanced = 0; // 平衡但 JSON.parse 失败的候选数(典型:字符串内未转义英文引号)
  for (const candidate of extractJsonObjects(raw)) {
    let json: unknown;
    try {
      json = JSON.parse(candidate);
    } catch {
      balanced++;
      continue; // 平衡但非法:跳到下一候选
    }
    const parsed = schema.safeParse(json);
    if (parsed.success) return { data: parsed.data, usage: result.usage };
    failures.push(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const total = extractJsonObjects(raw).length;
  const cause =
    failures.length > 0
      ? `首候选 schema 问题: ${failures[0]}`
      : balanced > 0
        ? "候选平衡但 JSON 非法(典型:字符串内未转义英文双引号)"
        : "疑似截断,无完整对象";
  throw new Error(
    `LLM 结构化输出不符 schema(候选 ${total} 个;${cause};finish=${result.finishReason ?? "?"} completion_tokens=${result.usage?.completionTokens ?? "?"})原文头 200 字: ${raw.slice(0, 200)}`,
  );
}
