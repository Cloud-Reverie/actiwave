/**
 * 按脚本回答的假模型(scripted):本地开发和自动化测试用,不发网络请求。
 * 没给脚本时用默认脚本:第一步先调第一个工具(参数为空),之后用一句话收尾,方便在本地看到工具卡片和流式文字。
 */
import { createAssistantMessageEventStream, type AssistantMessage, type Model, type TextContent, type ThinkingContent, type ToolCall, type TranscriptContext } from '@earendil-works/pi-ai';
import type { KernelMessage, ScriptedReply, ScriptedResponder } from './types';

/** 按一个函数的回答生成一步模型输出(scripted 和 responder 共用) */
export type ReplyFn = (call: { messages: KernelMessage[]; systemPrompt: string }) => Promise<ScriptedReply>;

/** 默认脚本:先读一次作品,再回答 */
export const defaultScript: ScriptedResponder = ({ step, messages, tools }) => {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  const content = lastUser?.content;
  const asked = typeof content === 'string' ? content
    : Array.isArray(content) ? content.map((c: { type?: string; text?: string }) => (c.type === 'text' ? c.text ?? '' : '')).join('') : '';
  if (step === 1 && tools.length) return { text: '我先看一下作品。', toolCalls: [{ name: tools[0]!, args: {} }] };
  return { text: `（本地模拟回答）收到：${asked.slice(0, 60)}` };
};

/** 一个 token 约等于几个字符(估用量用) */
const tokensOf = (text: string) => Math.max(1, Math.ceil([...text].length / 2));

let seq = 0;

/** 请求里的系统提示:Pi 把它放成开头的 system 消息 */
function systemOf(context: TranscriptContext): string {
  return (context.messages ?? []).filter((m) => (m.role as string) === 'system').map((m) => {
    const content = (m as { content?: unknown }).content;
    return typeof content === 'string' ? content
      : Array.isArray(content) ? content.map((c: { type?: string; text?: string }) => (c.type === 'text' ? c.text ?? '' : '')).join('') : '';
  }).join('\n\n');
}

export function scriptedStream(model: Model<any>, context: TranscriptContext, step: number, tools: string[], script: ScriptedResponder | undefined,
  signal?: AbortSignal) {
  return replyStream(model, context, async ({ messages, systemPrompt }) =>
    (script ?? defaultScript)({ step, messages, tools, systemPrompt, ...(signal ? { signal } : {}) }), signal);
}

/** 系统提示(responder 要单独拿) */
export const systemPromptOf = systemOf;

export function replyStream(model: Model<any>, context: TranscriptContext, ask: ReplyFn, signal?: AbortSignal) {
  const stream = createAssistantMessageEventStream();
  const messages = (context.messages ?? []).filter((m) => m.role !== 'system') as unknown as KernelMessage[];
  const empty = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  const base: AssistantMessage = { role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id, usage: empty, stopReason: 'stop', timestamp: Date.now() };

  void (async () => {
    let reply: ScriptedReply;
    try {
      reply = await ask({ messages, systemPrompt: systemOf(context) });
    } catch (err) {
      reply = { error: err instanceof Error ? err.message : String(err) };
    }
    if (signal?.aborted) {
      const aborted: AssistantMessage = { ...base, stopReason: 'aborted', errorMessage: '已取消' };
      stream.push({ type: 'error', reason: 'aborted', error: aborted });
      stream.end(aborted);
      return;
    }
    if (reply.error) {
      const failed: AssistantMessage = { ...base, stopReason: 'error', errorMessage: reply.error };
      stream.push({ type: 'error', reason: 'error', error: failed });
      stream.end(failed);
      return;
    }
    const content: Array<TextContent | ThinkingContent | ToolCall> = [];
    const partial = (): AssistantMessage => ({ ...base, content: [...content] });
    stream.push({ type: 'start', partial: partial() });
    if (reply.thinking) {
      const index = content.push({ type: 'thinking', thinking: '' }) - 1;
      stream.push({ type: 'thinking_start', contentIndex: index, partial: partial() });
      content[index] = { type: 'thinking', thinking: reply.thinking };
      stream.push({ type: 'thinking_delta', contentIndex: index, delta: reply.thinking, partial: partial() });
      stream.push({ type: 'thinking_end', contentIndex: index, content: reply.thinking, partial: partial() });
    }
    if (reply.text) {
      const index = content.push({ type: 'text', text: '' }) - 1;
      stream.push({ type: 'text_start', contentIndex: index, partial: partial() });
      // 按两段发,界面能看到流式效果
      const cut = Math.ceil(reply.text.length / 2);
      for (const piece of [reply.text.slice(0, cut), reply.text.slice(cut)]) {
        if (!piece) continue;
        content[index] = { type: 'text', text: ((content[index] as TextContent).text) + piece };
        stream.push({ type: 'text_delta', contentIndex: index, delta: piece, partial: partial() });
      }
      stream.push({ type: 'text_end', contentIndex: index, content: reply.text, partial: partial() });
    }
    for (const call of reply.toolCalls ?? []) {
      const toolCall: ToolCall = { type: 'toolCall', id: `call_${++seq}`, name: call.name, arguments: call.args as ToolCall['arguments'] };
      const index = content.push(toolCall) - 1;
      stream.push({ type: 'toolcall_start', contentIndex: index, partial: partial() });
      stream.push({ type: 'toolcall_end', contentIndex: index, toolCall, partial: partial() });
    }
    const inputTokens = tokensOf(JSON.stringify(messages));
    const outputTokens = tokensOf(JSON.stringify(content));
    const u = { input: reply.usage?.input ?? inputTokens, output: reply.usage?.output ?? outputTokens,
      cacheRead: reply.usage?.cacheRead ?? 0, cacheWrite: reply.usage?.cacheWrite ?? 0 };
    const final: AssistantMessage = {
      ...base, content,
      usage: { ...empty, ...u, totalTokens: u.input + u.output + u.cacheRead + u.cacheWrite },
      stopReason: reply.truncated ? 'length' : reply.toolCalls?.length ? 'toolUse' : 'stop',
    };
    stream.push({ type: 'done', reason: final.stopReason as 'stop' | 'length' | 'toolUse', message: final });
    stream.end(final);
  })();
  return stream;
}
