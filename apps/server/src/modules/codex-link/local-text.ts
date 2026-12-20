/**
 * 接入我的 Codex 第二期(ADR-092):文字技能交给创作者自己电脑上的 Codex。
 *
 * 用哪边(textRoute):作品里点名的模型优先;点名「我的 Codex」时用不了就报错,不换平台模型。
 * 没点名时:套餐开了「自带模型」、技能允许、「创作时默认使用我的 Codex」开着、连着电脑,就走本机;否则按技能原来的模型顺序。
 * 网页的「改用平台模型」带请求头 x-ai-route: platform,这一次不走本机(点名的也按技能默认的平台模型)。
 *
 * CodexLocalProvider 把一次文字调用写成本机任务,等连接器交回结果。它不流式、不看图、不按 schema 约束输出
 * (结构化结果仍靠提示词约束加调用方校验,和不支持结构化输出的渠道一样)。失败一律抛 LocalModelError(503),
 * 网页据此给「重试」和「改用平台模型」两个出口。
 */
import { HttpException } from "@nestjs/common";
import type { ChatMessage, ChatRequest, ChatResult, LLMProvider, LlmCapabilities, TokenUsage } from "@actiwave/llm";
import { messageText } from "@actiwave/llm";
import type { CodexLinkErrorCode, CodexLinkTextPayload } from "@actiwave/api";
import type { CCodexLinkJobRow } from "@actiwave/db";
import { requestContext } from "../../common/log";

/** 本机模型的标识(迁移 0056 的种子) */
export const LOCAL_TEXT_MODEL = "codex-local-text";
export const LOCAL_IMAGE_MODEL = "codex-local-image";
export const CREATOR_LOCAL = "creator-local";

/** 这次请求要不要绕开本机(网页「改用平台模型」) */
export function platformForced(): boolean {
  return requestContext.getStore()?.aiRoute === "platform";
}

/** 失败的类别 → 给创作者看的说明 */
const REASON_TEXT: Record<CodexLinkErrorCode | "disabled", string> = {
  offline: "你的电脑没有连上，任务没有送出去。请确认电脑开着、没有睡眠，连接器在运行。",
  timeout: "Codex 没有在规定时间内完成。",
  quota: "你的 ChatGPT 额度用完了。",
  codex: "Codex 出错了。",
  rejected: "结果没有通过检查。",
  cancelled: "已取消。",
  unsupported: "这台电脑上的 Codex 做不了这件事。",
  disabled: "「我的 Codex」现在用不了。",
};

/** 本机模型用不了或这次失败了:不换平台模型,由网页给「重试」和「改用平台模型」 */
export class LocalModelError extends HttpException {
  constructor(readonly reason: CodexLinkErrorCode | "disabled", message: string, readonly skill: string) {
    super({ message, code: "local_model", reason, skill }, reason === "disabled" ? 400 : 503);
  }
}

export function localModelError(reason: CodexLinkErrorCode | "disabled", skill: string, detail?: string): LocalModelError {
  const base = REASON_TEXT[reason];
  const said = detail?.trim().slice(0, 300) ?? "";
  // 用不了的原因是平台自己写的整句话;其余是 Codex 或连接器的原话,放在括号里
  const extra = !said ? "" : reason === "disabled" ? `${said.replace(/[。.]$/, "")}。` : `（${said}）`;
  return new LocalModelError(reason, `我的 Codex：${base}${extra}`, skill);
}

/** 交给本机的一次文字调用 */
export interface LocalTextJob {
  userId: string;
  skill: string;
  projectId?: string | null;
  model: string | null;
  effort: string | null;
}

/** 等结果用到的那几个服务方法(便于测试替换) */
export interface LocalJobRunner {
  enqueue(input: LocalTextJob & { kind: "text"; payload: CodexLinkTextPayload }): Promise<string>;
  wait(jobId: string, signal?: AbortSignal): Promise<CCodexLinkJobRow>;
  deviceName(deviceId: string | null): Promise<string>;
}

/** 本机调用的结果多带执行的电脑和实际的 Codex 模型,结算时记进账本 */
export interface LocalChatResult extends ChatResult {
  local: LocalRun;
}
export interface LocalRun { device: string; model: string; effort: string | null; ms: number }

export function localRunOf(out: ChatResult): LocalRun | undefined {
  const local = (out as Partial<LocalChatResult>).local;
  return local && typeof local.device === "string" ? local : undefined;
}

/** 消息 → Codex 的基础指令和这一轮的输入:system 合成指令;只有一条时原样,多条时按「用户 / 助手」标出 */
export function textPayloadOf(messages: ChatMessage[]): CodexLinkTextPayload {
  const system = messages.filter((m) => m.role === "system").map((m) => messageText(m.content).trim()).filter(Boolean);
  const turns = messages.filter((m) => m.role !== "system");
  const input = turns.length === 1
    ? messageText(turns[0]!.content)
    : turns.map((m) => `${m.role === "assistant" ? "【助手】" : "【用户】"}\n${messageText(m.content)}`).join("\n\n");
  return {
    instructions: system.length ? system.join("\n\n") : "你是创作助手。只按要求输出结果,不要执行命令,不要读写文件。",
    input,
    outputSchema: null,
  };
}

export class CodexLocalProvider implements LLMProvider {
  readonly name = "我的 Codex";
  constructor(private readonly runner: LocalJobRunner, private readonly job: LocalTextJob) {}

  capabilities(): LlmCapabilities {
    return { temperature: false, streaming: false, vision: false, structuredOutput: false };
  }

  async chat(req: ChatRequest): Promise<LocalChatResult> {
    req.signal?.throwIfAborted();
    const id = await this.runner.enqueue({ ...this.job, kind: "text", payload: textPayloadOf(req.messages) });
    const row = await this.runner.wait(id, req.signal);
    if (req.signal?.aborted) req.signal.throwIfAborted();
    const result = row.result as { text?: unknown; model?: unknown; effort?: unknown; ms?: unknown; usage?: Record<string, number> | null } | null;
    if (row.status !== "done" || !result || typeof result.text !== "string") {
      const code = (row.errorCode ?? (row.status === "expired" ? "timeout" : "codex")) as CodexLinkErrorCode;
      // 排队时电脑一直没来领:算离线
      const reason: CodexLinkErrorCode = row.status === "expired" && !row.claimedAt ? "offline" : code;
      throw localModelError(reason, this.job.skill, reason === "offline" ? undefined : row.error ?? undefined);
    }
    const u = result.usage;
    // Codex 的输入 token 含缓存命中的部分(结算时按 cacheReadTokens 拆出来)
    const usage: (TokenUsage & { cacheReadTokens?: number }) | undefined = u
      ? { promptTokens: u.inputTokens ?? 0, completionTokens: u.outputTokens ?? 0, cacheReadTokens: u.cachedInputTokens ?? 0 }
      : undefined;
    return {
      content: result.text,
      ...(usage ? { usage } : {}),
      local: {
        device: await this.runner.deviceName(row.deviceId),
        model: typeof result.model === "string" ? result.model : this.job.model ?? "",
        effort: typeof result.effort === "string" ? result.effort : null,
        ms: typeof result.ms === "number" ? result.ms : 0,
      },
    };
  }

  async *stream(req: ChatRequest) {
    const out = await this.chat(req);
    yield { type: "delta" as const, text: out.content };
    yield { type: "done" as const, usage: out.usage };
  }
}
