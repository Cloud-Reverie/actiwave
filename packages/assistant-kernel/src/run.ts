/**
 * 跑一轮:用 pi-agent-core 的 Agent 驱动循环,在它的钩子上挂计费、步数上限、事件与落库(ADR-086)。
 * Pi 只在这个包里出现;对外只有 types.ts 里我们自己的类型。
 */
import { Agent, type AgentEvent, type AgentMessage, type AgentTool, type StreamFn } from '@earendil-works/pi-agent-core';
import { createAssistantMessageEventStream, createModels, createProvider, type AssistantMessage, type Message, type Model, type Usage } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { clampMaxTokensToContext } from '@earendil-works/pi-ai/api/simple-options';
import { replyStream, scriptedStream } from './scripted';
import type { CallMeter, KernelEvent, ResponderReply, KernelMessage, KernelModel, KernelOutcome, KernelRunOptions, KernelStop, KernelTool, KernelUsage } from './types';

const PROVIDER_ID = 'actiwave';
const DEFAULT_MAX_TOKENS = 8192;
const DEFAULT_CONTEXT = 128_000;
/** 上下文里留给这次输出的位置少于这么多就不再发起调用:思考加一次工具调用都写不完 */
const MIN_OUTPUT_ROOM = 4096;
/** 连续几步都在写工具参数时被截断就收尾:每一步都按输出上限计费,再试多半还是一样 */
const MAX_TRUNCATED_STEPS = 2;

export const ZERO_USAGE: KernelUsage = Object.freeze({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

export function addUsage(a: KernelUsage, b: KernelUsage): KernelUsage {
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite };
}

function usageOf(u: Usage | undefined): KernelUsage {
  if (!u) return { ...ZERO_USAGE };
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
  return { input: n(u.input), output: n(u.output), cacheRead: n(u.cacheRead), cacheWrite: n(u.cacheWrite) };
}

/** 渠道回报了用量没有(全是 0 视为没回报,结算转待核对) */
function reported(u: KernelUsage): boolean {
  return u.input + u.output + u.cacheRead + u.cacheWrite > 0;
}

/** 连不上渠道时错误里带的系统错误码(和 @actiwave/db 的 isNotAccepted 一致) */
const NOT_CONNECTED = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'];

/**
 * 渠道确定没收下请求:还没出任何内容,错误是 429、5xx 或连不上。
 * Pi 把渠道错误转成文字(openai SDK 的错误以状态码开头,连接错误后面带系统错误码),这里从文字里认。
 */
function refusal(msg: AssistantMessage): { status?: number } | null {
  const produced = msg.content.some((c) => (c.type === 'text' && c.text) || (c.type === 'thinking' && c.thinking) || c.type === 'toolCall');
  if (produced) return null;
  const text = msg.errorMessage ?? '';
  const status = /^(\d{3})\b/.exec(text.trim())?.[1];
  if (status) {
    const code = Number(status);
    return code === 429 || code >= 500 ? { status: code } : null;
  }
  return NOT_CONNECTED.some((c) => text.includes(c)) ? {} : null;
}

/** 我们的模型描述 → Pi 的模型对象 */
function piModel(m: KernelModel): Model<any> {
  const base = {
    id: m.upstream,
    name: m.name ?? m.upstream,
    provider: PROVIDER_ID,
    baseUrl: m.baseUrl,
    input: ['text'] as Array<'text'>,
    reasoning: m.reasoning ?? false,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: m.contextWindow ?? DEFAULT_CONTEXT,
    maxTokens: m.maxTokens ?? DEFAULT_MAX_TOKENS,
  };
  if (m.api === 'openai-completions') {
    return { ...base, api: 'openai-completions', compat: {
      supportsStore: false, supportsDeveloperRole: false, maxTokensField: 'max_tokens', supportsReasoningEffort: m.supportsEffort ?? false } };
  }
  return { ...base, api: m.api, baseUrl: `${m.api}://local` };
}

/** 失败的模型回答:StreamFn 不能抛错,失败要编码成以 error(或 aborted)结束的回答 */
function failedStream(model: Model<any>, error: string, reason: 'error' | 'aborted' = 'error') {
  const stream = createAssistantMessageEventStream();
  const message: AssistantMessage = {
    role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: reason, errorMessage: error, timestamp: Date.now(),
  };
  queueMicrotask(() => { stream.push({ type: 'error', reason, error: message }); stream.end(message); });
  return stream;
}

function toAgentTool(tool: KernelTool, onTerminate: (callId: string) => void): AgentTool<any> {
  return {
    name: tool.name,
    label: tool.label ?? tool.name,
    description: tool.description,
    parameters: tool.parameters,
    ...(tool.sequential ? { executionMode: 'sequential' as const } : {}),
    async execute(toolCallId, params, signal) {
      const r = await tool.execute(params, { callId: toolCallId, signal });
      if (r.terminate) onTerminate(toolCallId);
      return {
        content: [{ type: 'text', text: r.text }],
        details: (r.details ?? null) as never,
        ...(r.isError ? { isError: true } : {}),
        ...(r.terminate ? { terminate: true } : {}),
      };
    },
  };
}

const PERSISTED = new Set(['user', 'assistant', 'toolResult']);
const isPersisted = (m: AgentMessage): m is Message & KernelMessage => PERSISTED.has((m as { role?: string }).role ?? '');

function resultText(result: unknown): string {
  const content = (result as { content?: Array<{ type: string; text?: string }> } | undefined)?.content ?? [];
  return content.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
}

/** 输出被截断的那一步,Pi 把整步的工具调用都判为没执行;换成我们的话,告诉模型分批重发 */
const truncatedCallText = (name: string) =>
  `${name} 没有执行:这一步的输出到了长度上限,参数可能不完整,所以这一步的工具调用全都没有执行,也没有改动任何内容。请分几步重发,每一步少调用几个工具、少写一些思考。`;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** 跑一轮。不抛错:模型或系统出错都编码在结局里 */
export async function runKernel(opts: KernelRunOptions): Promise<KernelOutcome> {
  const hooks = opts.hooks ?? {};
  const model = piModel(opts.model);
  const maxTokens = opts.model.maxTokens ?? DEFAULT_MAX_TOKENS;
  const models = createModels();
  if (opts.model.api !== 'scripted') {
    const apiKey = opts.model.apiKey;
    models.setProvider(createProvider({
      id: PROVIDER_ID,
      name: 'Actiwave',
      baseUrl: opts.model.baseUrl,
      auth: { apiKey: { name: 'channel key', resolve: async () => ({ auth: { apiKey } }) } },
      models: [model],
      api: openAICompletionsApi(),
    }));
  }

  let steps = 0;
  let usage: KernelUsage = { ...ZERO_USAGE };
  let endedBy: KernelStop | null = null;
  let terminated = false;
  let hookError: string | null = null;
  let contextFull = false;
  let truncatedSteps = 0;
  const settling: Array<Promise<void>> = [];
  const messages: KernelMessage[] = [];
  const toolNames = opts.tools.map((t) => t.name);
  const toolDefs = opts.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
  // 要求停下的工具调用(ask_user 这类):一批工具全都要求停下时,本轮在这批之后结束
  const stopCalls = new Set<string>();
  // 输出被截断、没有执行的工具调用
  const truncatedCalls = new Set<string>();
  const checksContext = opts.model.api === 'openai-completions' || opts.model.contextWindow !== undefined;
  // 最近一次模型调用的结算:afterStep 之前等它完成,钩子据此看到的累计费用包含这一步
  let stepSettled: Promise<void> = Promise.resolve();

  // 每次模型调用:先预占(beforeCall),调完按实际用量结算(meter.finish);结算放进 settling,本轮结束前都等完
  const streamFn: StreamFn = async (m, context, options) => {
    // 已经取消就不再发起调用(也不预占)
    if (options?.signal?.aborted || opts.signal?.aborted) return failedStream(m, '已取消', 'aborted');
    // Pi 会按上下文剩下的位置压低输出上限,最低压到 1;在这里先算出来,不够用就不发起调用,预占也按压低后的算
    const room = checksContext ? clampMaxTokensToContext(m, context, maxTokens) : maxTokens;
    if (room < Math.min(maxTokens, MIN_OUTPUT_ROOM)) {
      contextFull = true;
      return failedStream(m, '对话太长,模型装不下了');
    }
    const step = ++steps;
    const inputBytes = Buffer.byteLength(JSON.stringify(context.messages ?? []), 'utf8');
    let meter: CallMeter | void;
    try {
      meter = await hooks.beforeCall?.({ step, inputBytes, maxTokens: room });
    } catch (err) {
      hookError = errorText(err);
      return failedStream(m, hookError);
    }
    // responder:回答里的附加信息和「没发生费用」交给结算
    let answered: ResponderReply | null = null;
    const respond = opts.model.respond;
    const signal = options?.signal ?? opts.signal;
    const stream = opts.model.api === 'scripted'
      ? scriptedStream(m, context, step, toolNames, opts.model.script, signal)
      : opts.model.api === 'responder'
        ? replyStream(m, context, async ({ messages, systemPrompt }) => {
          if (!respond) return { error: '没有配置回答函数' };
          answered = await respond({ step, systemPrompt, messages, tools: toolDefs, ...(signal ? { signal } : {}) });
          return answered;
        }, signal)
      : models.streamSimple(m, context, { ...options, maxTokens: room, ...(opts.model.supportsEffort && opts.effort ? { reasoning: opts.effort } : {}) });
    if (meter) {
      const done = (stream as { result(): Promise<AssistantMessage> }).result().then(async (msg) => {
        const u = usageOf(msg.usage);
        const outcome = msg.stopReason === 'error' ? 'error' : msg.stopReason === 'aborted' ? 'aborted' : 'ok';
        const refused = outcome === 'error' ? refusal(msg) : null;
        const reply = answered as ResponderReply | null;
        await meter.finish({ outcome, usage: outcome === 'ok' && !reported(u) ? null : u, ...(msg.errorMessage ? { error: msg.errorMessage } : {}),
          ...(refused ? { notAccepted: true, ...(refused.status ? { status: refused.status } : {}) } : {}),
          ...(outcome === 'error' && reply?.notAccepted ? { notAccepted: true } : {}),
          ...(reply?.meta ? { meta: reply.meta } : {}) });
      });
      stepSettled = done.catch((err) => { hookError ??= `结算失败:${errorText(err)}`; });
      settling.push(stepSettled);
    }
    return stream;
  };

  const agent = new Agent({
    initialState: {
      systemPrompt: opts.systemPrompt,
      model,
      thinkingLevel: opts.model.supportsEffort && opts.effort ? opts.effort : 'off',
      tools: opts.tools.map((t) => toAgentTool(t, (id) => stopCalls.add(id))),
      messages: opts.history as unknown as AgentMessage[],
    },
    streamFn,
    toolExecution: 'parallel',
    // 不发 Pi 的署名请求头
    identity: { attribution: null },
    finishTurn: async (turn) => {
      const msg = turn.message as AssistantMessage;
      const stepUsage = usageOf(msg.usage);
      if (msg.stopReason === 'error' || msg.stopReason === 'aborted') return undefined;
      if (turn.toolResults.length && turn.toolResults.every((r) => stopCalls.has(r.toolCallId))) terminated = true;
      await stepSettled;
      const decision = await hooks.afterStep?.({ step: steps, usage: stepUsage, stopReason: msg.stopReason });
      if (decision === 'end') { endedBy = 'ended'; return { action: 'end' }; }
      truncatedSteps = msg.stopReason === 'length' && turn.toolResults.length ? truncatedSteps + 1 : 0;
      if (truncatedSteps >= MAX_TRUNCATED_STEPS) { endedBy = 'length'; return { action: 'end' }; }
      const wantsMore = turn.toolResults.length > 0 && !terminated;
      if (wantsMore && opts.maxSteps && steps >= opts.maxSteps) { endedBy = 'max_steps'; return { action: 'end' }; }
      return undefined;
    },
  });

  const emit = async (event: KernelEvent) => { await hooks.onEvent?.(event); };
  agent.subscribe(async (e: AgentEvent) => {
    switch (e.type) {
      case 'turn_start':
        await emit({ type: 'step_start', step: steps + 1 });
        break;
      case 'message_update': {
        const ev = e.assistantMessageEvent;
        if (ev.type === 'text_delta') await emit({ type: 'text_delta', text: ev.delta });
        else if (ev.type === 'thinking_delta') await emit({ type: 'thinking_delta', text: ev.delta });
        break;
      }
      case 'message_end':
        // 没有发起调用的那条空回答不落库
        if (contextFull && e.message.role === 'assistant') break;
        if (isPersisted(e.message)) {
          const message = e.message as unknown as KernelMessage;
          if (message.role === 'assistant' && message.stopReason === 'length') {
            for (const c of (e.message as AssistantMessage).content) if (c.type === 'toolCall') truncatedCalls.add(c.id);
          }
          // 改的就是 Pi 放进上下文的那条消息:落库的和模型下一步看到的一致
          if (message.role === 'toolResult' && truncatedCalls.has(message.toolCallId as string)) {
            message.content = [{ type: 'text', text: truncatedCallText(message.toolName as string) }];
          }
          messages.push(message);
          await emit({ type: 'message', message });
          if (message.role === 'assistant') usage = addUsage(usage, usageOf((e.message as AssistantMessage).usage));
        }
        break;
      case 'tool_execution_start':
        await emit({ type: 'tool_start', callId: e.toolCallId, name: e.toolName, args: e.args });
        break;
      case 'tool_execution_end':
        await emit({ type: 'tool_end', callId: e.toolCallId, name: e.toolName, isError: e.isError,
          text: truncatedCalls.has(e.toolCallId) ? truncatedCallText(e.toolName) : resultText(e.result),
          details: (e.result as { details?: unknown } | undefined)?.details ?? null });
        break;
      case 'turn_end': {
        const msg = e.message as AssistantMessage;
        await emit({ type: 'step_end', step: steps, usage: usageOf(msg.usage), stopReason: msg.stopReason });
        break;
      }
      default:
        break;
    }
  });

  const onAbort = () => agent.abort();
  if (opts.signal?.aborted) onAbort();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  let thrown: string | null = null;
  try {
    if (opts.prompt !== undefined) await agent.prompt(opts.prompt);
    else await agent.continue();
  } catch (err) {
    thrown = errorText(err);
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
    await Promise.all(settling);
  }

  const last = [...messages].reverse().find((m) => m.role === 'assistant') as unknown as AssistantMessage | undefined;
  let stop: KernelStop;
  let error: string | undefined;
  // 停止晚于最后一句回答送到(worker 形态的停止是通知过去的,可能在回答刚说完、落库之后才到):
  // 这一轮其实已经答完,按答完算,不算被打断;否则界面会给一个「接着跑」,而服务端没有可接着跑的内容
  const tail = messages.at(-1) as unknown as AssistantMessage | undefined;
  const answered = tail?.role === 'assistant' && tail.stopReason === 'stop' && !tail.content.some((c) => c.type === 'toolCall');
  if (last?.stopReason === 'aborted' || (opts.signal?.aborted && !answered)) stop = 'aborted';
  else if (contextFull) stop = 'context_full';
  else if (thrown || hookError || last?.stopReason === 'error') { stop = 'failed'; error = hookError ?? thrown ?? last?.errorMessage ?? '模型调用失败'; }
  else if (endedBy) stop = endedBy;
  else if (terminated) stop = 'terminated';
  else if (last?.stopReason === 'length') stop = 'length';
  else stop = 'completed';
  return { stop, ...(error ? { error } : {}), steps, usage, messages };
}
