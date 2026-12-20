/**
 * 接入我的 Codex 第四期(ADR-092):小秘书的每一步交给创作者电脑上的 Codex。
 *
 * 小秘书内核(Pi)按步调用模型:每一步把系统提示、到目前为止的对话和工具定义交给 Codex,
 * 让它按固定的 JSON 结构回答「对用户说的话」和「要调用的平台工具」。工具仍由平台执行,结果放进下一步的输入。
 * Codex 的 outputSchema 要求严格 JSON Schema,各工具的参数结构千差万别,所以参数写成 JSON 字符串(arguments_json),
 * 平台这边解析;解析不了的按空参数交给内核,由工具的校验把错误还给模型。
 */
import type { ResponderCall, ResponderReply } from "@actiwave/assistant-kernel";
import type { CodexLinkTextPayload } from "@actiwave/api";

/** 每一步回答的结构(Codex outputSchema) */
export const STEP_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["reply", "tool_calls"],
  properties: {
    reply: { type: "string" },
    tool_calls: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "arguments_json"],
        properties: { name: { type: "string" }, arguments_json: { type: "string" } },
      },
    },
  },
};

const PROTOCOL = [
  "## 怎么回复",
  "你在凌波创作平台里工作，通过下面列出的「平台工具」读写创作者的作品。每次回复只输出一个 JSON 对象：",
  "- reply：这一步要对创作者说的话（可以为空字符串）；",
  "- tool_calls：这一步要调用的平台工具，每项写工具名 name 和参数 arguments_json（参数对象写成 JSON 字符串）；不需要调用时给空数组。",
  "调用工具后，下一次输入里会有工具结果，再接着做，直到可以回答为止；最后一步 tool_calls 为空。",
  "不要运行命令，不要读写文件，不要使用平台工具以外的任何工具。",
].join("\n");

/** 一条消息的文字(Pi 消息的 content 可能是字符串,也可能是分块) */
function blocksOf(content: unknown): Array<Record<string, unknown>> {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? (content as Array<Record<string, unknown>>) : [];
}

/** 对话 → 给 Codex 的输入:按「创作者 / 小秘书 / 工具结果」标出,工具调用写出名字、编号和参数 */
export function transcriptOf(messages: ResponderCall["messages"]): string {
  const parts: string[] = [];
  for (const m of messages) {
    const blocks = blocksOf((m as { content?: unknown }).content);
    if (m.role === "user") {
      parts.push(`【创作者】\n${blocks.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("\n")}`);
    } else if (m.role === "assistant") {
      const lines: string[] = [];
      for (const b of blocks) {
        if (b.type === "text" && b.text) lines.push(String(b.text));
        if (b.type === "toolCall") lines.push(`（调用平台工具 ${String(b.name)}，编号 ${String(b.id)}，参数 ${JSON.stringify(b.arguments ?? {})}）`);
      }
      parts.push(`【小秘书】\n${lines.join("\n")}`);
    } else {
      const r = m as { toolName?: unknown; toolCallId?: unknown; isError?: unknown };
      const text = blocks.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("\n");
      parts.push(`【工具结果 ${String(r.toolName ?? "")}，编号 ${String(r.toolCallId ?? "")}${r.isError ? "，出错" : ""}】\n${text}`);
    }
  }
  parts.push("请按约定的 JSON 结构给出下一步。");
  return parts.join("\n\n");
}

/** 一步 → 交给连接器的任务内容:系统提示加上回复约定和工具清单 */
export function stepPayloadOf(call: Pick<ResponderCall, "systemPrompt" | "messages" | "tools">): CodexLinkTextPayload {
  const tools = call.tools.map((t) => `### ${t.name}\n${t.description}\n参数（JSON Schema）：${JSON.stringify(t.parameters)}`).join("\n\n");
  return {
    instructions: [call.systemPrompt, PROTOCOL, tools ? `## 平台工具\n${tools}` : "## 平台工具\n（这一步没有可用的工具）"].join("\n\n"),
    input: transcriptOf(call.messages),
    outputSchema: STEP_SCHEMA,
  };
}

/** Codex 交回的文字 → 这一步的回答;不是约定的结构时整段当作对用户说的话 */
export function parseStepReply(text: string): Pick<ResponderReply, "text" | "toolCalls"> {
  const parsed = jsonOf(text);
  if (!parsed || typeof parsed !== "object") return { text: text.trim() };
  const o = parsed as { reply?: unknown; tool_calls?: unknown };
  const calls = Array.isArray(o.tool_calls) ? o.tool_calls : [];
  const toolCalls = calls
    .filter((c): c is { name: string; arguments_json?: unknown } => !!c && typeof (c as { name?: unknown }).name === "string")
    .map((c) => {
      const args = typeof c.arguments_json === "string" ? jsonOf(c.arguments_json) : null;
      return { name: c.name, args: args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {} };
    });
  return { text: typeof o.reply === "string" ? o.reply : "", ...(toolCalls.length ? { toolCalls } : {}) };
}

/** 整段是 JSON 就用整段;前后夹了别的话时取最后一个完整的 {…} */
function jsonOf(text: string): unknown {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {
    const start = t.lastIndexOf("\n{");
    const from = start >= 0 ? start + 1 : t.indexOf("{");
    if (from < 0) return null;
    try {
      return JSON.parse(t.slice(from));
    } catch {
      return null;
    }
  }
}
