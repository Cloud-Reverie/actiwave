import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { runKernel } from './run';
import type { CallEnd, KernelEvent, KernelMessage, KernelModel, KernelTool, ScriptedResponder } from './types';

const scripted = (script: ScriptedResponder): KernelModel => ({ api: 'scripted', baseUrl: '', upstream: 'fake', apiKey: '', script, maxTokens: 1000 });

const outline: KernelTool = {
  name: 'work_outline',
  description: '读作品大纲',
  parameters: { type: 'object', properties: { depth: { type: 'integer' } }, additionalProperties: false },
  async execute(args) {
    return { text: JSON.stringify({ endings: ['归乡', '远行'], args }), details: { endings: 2 } };
  },
};

describe('runKernel(responder:调用方的函数回答每一步)', () => {
  it('看到系统提示和工具的完整定义;附加信息交给结算;没发生费用的失败可以释放预占', async () => {
    const seen: Array<{ systemPrompt: string; tools: string[]; params: unknown; roles: string[] }> = [];
    const ends: CallEnd[] = [];
    const respond: KernelModel['respond'] = async (call) => {
      seen.push({ systemPrompt: call.systemPrompt, tools: call.tools.map((t) => t.name), params: call.tools[0]?.parameters, roles: call.messages.map((m) => m.role) });
      if (call.step === 1) return { text: '我先看看。', toolCalls: [{ name: 'work_outline', args: { depth: 1 } }], usage: { input: 50, output: 5 }, meta: { device: '甲' } };
      return { error: '电脑不在线', notAccepted: true, meta: { failure: 'offline' } };
    };
    const out = await runKernel({
      model: { api: 'responder', baseUrl: '', upstream: 'codex', apiKey: '', respond, maxTokens: 1000 },
      systemPrompt: '你是作品助手。',
      tools: [outline],
      history: [],
      prompt: '有几个结局?',
      hooks: { async beforeCall() { return { async finish(end) { ends.push(end); } }; } },
    });
    expect(seen[0]).toMatchObject({ systemPrompt: '你是作品助手。', tools: ['work_outline'], params: outline.parameters, roles: ['user'] });
    expect(seen[1]!.roles).toEqual(['user', 'assistant', 'toolResult']);
    expect(ends[0]).toMatchObject({ outcome: 'ok', usage: { input: 50, output: 5 }, meta: { device: '甲' } });
    expect(ends[1]).toMatchObject({ outcome: 'error', notAccepted: true, error: '电脑不在线', meta: { failure: 'offline' } });
    expect(out.stop).toBe('failed');
  });
});

describe('runKernel(假模型)', () => {
  it('调工具再回答:事件、落库的消息、每次调用的预占与结算', async () => {
    const events: KernelEvent[] = [];
    const calls: Array<{ step: number; inputBytes: number; maxTokens: number; end?: CallEnd }> = [];
    const out = await runKernel({
      model: scripted(({ step }) => step === 1
        ? { text: '我先看看。', toolCalls: [{ name: 'work_outline', args: { depth: 2 } }], usage: { input: 100, output: 20 } }
        : { text: '有两个结局。', usage: { input: 30, output: 10, cacheRead: 100 } }),
      systemPrompt: '你是作品助手。',
      tools: [outline],
      history: [],
      prompt: '有几个结局?',
      hooks: {
        async beforeCall(call) {
          const rec: (typeof calls)[number] = { ...call };
          calls.push(rec);
          return { async finish(end) { rec.end = end; } };
        },
        onEvent: (e) => { events.push(e); },
      },
    });
    expect(out.stop).toBe('completed');
    expect(out.steps).toBe(2);
    expect(out.usage).toEqual({ input: 130, output: 30, cacheRead: 100, cacheWrite: 0 });
    expect(out.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'toolResult', 'assistant']);
    expect(calls.map((c) => c.step)).toEqual([1, 2]);
    expect(calls[0]!.maxTokens).toBe(1000);
    expect(calls[1]!.inputBytes).toBeGreaterThan(calls[0]!.inputBytes);
    expect(calls.map((c) => c.end)).toEqual([
      { outcome: 'ok', usage: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0 } },
      { outcome: 'ok', usage: { input: 30, output: 10, cacheRead: 100, cacheWrite: 0 } },
    ]);
    const types = events.map((e) => e.type);
    expect(types[0]).toBe('step_start');
    expect(types).toContain('text_delta');
    const toolEnd = events.find((e) => e.type === 'tool_end');
    expect(toolEnd).toMatchObject({ name: 'work_outline', isError: false, details: { endings: 2 } });
    expect(events.filter((e) => e.type === 'message').length).toBe(4);
    expect(events.filter((e) => e.type === 'step_end').length).toBe(2);
  });

  it('从历史续跑:模型看到历史,只把新消息算作本轮', async () => {
    const seen: KernelMessage[][] = [];
    const history: KernelMessage[] = [{ role: 'user', content: '第一句', timestamp: 1 }];
    const out = await runKernel({
      model: scripted(({ messages }) => { seen.push(messages); return { text: '好的' }; }),
      systemPrompt: 's', tools: [], history,
    });
    expect(out.stop).toBe('completed');
    expect(seen[0]!.map((m) => m.role)).toEqual(['user']);
    expect(out.messages.map((m) => m.role)).toEqual(['assistant']);
  });

  it('预占失败:这次调用以错误结束,本轮失败', async () => {
    let asked = 0;
    const out = await runKernel({
      model: scripted(() => { asked++; return { text: 'x' }; }),
      systemPrompt: 's', tools: [], history: [], prompt: 'hi',
      hooks: { async beforeCall() { throw new Error('秘书池点数不够'); } },
    });
    expect(out.stop).toBe('failed');
    expect(out.error).toBe('秘书池点数不够');
    expect(asked).toBe(0);
  });

  it('步数上限:一直要工具时在第 N 次调用后停', async () => {
    const out = await runKernel({
      model: scripted(() => ({ toolCalls: [{ name: 'work_outline', args: {} }] })),
      systemPrompt: 's', tools: [outline], history: [], prompt: 'loop', maxSteps: 3,
    });
    expect(out.stop).toBe('max_steps');
    expect(out.steps).toBe(3);
  });

  it('afterStep 要求结束(费用上限)', async () => {
    const out = await runKernel({
      model: scripted(() => ({ toolCalls: [{ name: 'work_outline', args: {} }], usage: { input: 10, output: 10 } })),
      systemPrompt: 's', tools: [outline], history: [], prompt: 'go',
      hooks: { async afterStep({ step }) { return step >= 2 ? 'end' : 'continue'; } },
    });
    expect(out.stop).toBe('ended');
    expect(out.steps).toBe(2);
  });

  it('afterStep 在这一步结算完之后才调,看得到这一步的费用', async () => {
    let spent = 0;
    const seen: number[] = [];
    const out = await runKernel({
      model: scripted(() => ({ toolCalls: [{ name: 'work_outline', args: {} }], usage: { input: 10, output: 10 } })),
      systemPrompt: 's', tools: [outline], history: [], prompt: 'go',
      hooks: {
        async beforeCall() {
          return { async finish() { await new Promise((r) => setTimeout(r, 20)); spent += 100; } };
        },
        async afterStep() { seen.push(spent); return spent >= 100 ? 'end' : 'continue'; },
      },
    });
    expect(seen).toEqual([100]);
    expect(out.stop).toBe('ended');
    expect(out.steps).toBe(1);
  });

  it('工具要求停下(等用户回答):本轮在这批工具之后结束', async () => {
    const ask: KernelTool = { name: 'ask_user', description: '问用户', parameters: { type: 'object', properties: {} },
      async execute() { return { text: '已向用户提问', terminate: true }; } };
    const out = await runKernel({
      model: scripted(() => ({ toolCalls: [{ name: 'ask_user', args: {} }] })),
      systemPrompt: 's', tools: [ask], history: [], prompt: 'q',
    });
    expect(out.stop).toBe('terminated');
    expect(out.steps).toBe(1);
  });

  it('参数不合模式:不执行,错误作为工具结果还给模型', async () => {
    let ran = 0;
    const strict: KernelTool = { name: 'shot_get', description: '读分镜',
      parameters: { type: 'object', properties: { shotId: { type: 'string' } }, required: ['shotId'], additionalProperties: false },
      async execute() { ran++; return { text: 'ok' }; } };
    const results: KernelEvent[] = [];
    const out = await runKernel({
      model: scripted(({ step }) => step === 1 ? { toolCalls: [{ name: 'shot_get', args: { nope: 1 } }] } : { text: '换个参数' }),
      systemPrompt: 's', tools: [strict], history: [], prompt: 'x',
      hooks: { onEvent: (e) => { if (e.type === 'tool_end') results.push(e); } },
    });
    expect(out.stop).toBe('completed');
    expect(ran).toBe(0);
    expect(results[0]).toMatchObject({ name: 'shot_get', isError: true });
  });

  it('取消:本轮以 aborted 结束', async () => {
    const ctrl = new AbortController();
    const slow: KernelTool = { name: 'slow', description: '慢', parameters: { type: 'object', properties: {} },
      async execute(_args, { signal }) {
        ctrl.abort();
        await new Promise((r) => setTimeout(r, 20));
        signal?.throwIfAborted();
        return { text: 'done' };
      } };
    const out = await runKernel({
      model: scripted(() => ({ toolCalls: [{ name: 'slow', args: {} }] })),
      systemPrompt: 's', tools: [slow], history: [], prompt: 'x', signal: ctrl.signal,
    });
    expect(out.stop).toBe('aborted');
  });

  it('停止在最后一句回答说完之后才到:按答完算', async () => {
    const ctrl = new AbortController();
    const out = await runKernel({
      model: scripted(() => ({ text: '想好了' })),
      systemPrompt: 's', tools: [], history: [], prompt: 'x', signal: ctrl.signal,
      // 回答落库(界面已经看到整句)之后停止才送到
      hooks: { onEvent: (e) => { if (e.type === 'message' && e.message.role === 'assistant') ctrl.abort(); } },
    });
    expect(ctrl.signal.aborted).toBe(true);
    expect(out.stop).toBe('completed');
    expect(out.messages.at(-1)).toMatchObject({ role: 'assistant', stopReason: 'stop' });
  });

  it('停止在模型还没回答时送到:本轮以 aborted 结束,模型调用看得到停止', async () => {
    const ctrl = new AbortController();
    let seen: AbortSignal | undefined;
    const out = await runKernel({
      model: scripted(async ({ signal }) => {
        seen = signal;
        ctrl.abort();
        await new Promise((r) => setTimeout(r, 10));
        return { text: '来不及说了' };
      }),
      systemPrompt: 's', tools: [], history: [], prompt: 'x', signal: ctrl.signal,
    });
    expect(seen?.aborted).toBe(true);
    expect(out.stop).toBe('aborted');
  });

  it('输出被截断:这一步的工具都不执行,模型和落库的消息看到同一句中文说明,下一步照常', async () => {
    const seen: KernelMessage[][] = [];
    const ends: KernelEvent[] = [];
    let ran = 0;
    const edit: KernelTool = { name: 'shot_edit', description: '改分镜', parameters: { type: 'object', properties: {} }, async execute() { ran++; return { text: 'ok' }; } };
    const out = await runKernel({
      model: scripted(({ step, messages }) => {
        seen.push(messages);
        return step === 1 ? { toolCalls: [{ name: 'shot_edit', args: {} }, { name: 'shot_edit', args: {} }], truncated: true }
          : step === 2 ? { toolCalls: [{ name: 'shot_edit', args: {} }] } : { text: '改好了' };
      }),
      systemPrompt: 's', tools: [edit], history: [], prompt: 'x',
      hooks: { onEvent: (e) => { if (e.type === 'tool_end') ends.push(e); } },
    });
    expect(out.stop).toBe('completed');
    expect(ran).toBe(1);
    const results = seen[1]!.filter((m) => m.role === 'toolResult');
    expect(results).toHaveLength(2);
    expect(JSON.stringify(results[0])).toContain('请分几步重发');
    expect(JSON.stringify(results)).not.toContain('was not executed');
    expect(out.messages.filter((m) => m.role === 'toolResult')[0]!.content).toEqual(results[0]!.content);
    expect(ends[0]).toMatchObject({ isError: true, text: expect.stringContaining('shot_edit 没有执行') });
    expect(ends[2]).toMatchObject({ isError: false, text: 'ok' });
  });

  it('连续两步写工具参数时被截断:收尾,不一直重试', async () => {
    const out = await runKernel({
      model: scripted(() => ({ toolCalls: [{ name: 'work_outline', args: {} }], truncated: true })),
      systemPrompt: 's', tools: [outline], history: [], prompt: 'x', maxSteps: 10,
    });
    expect(out.stop).toBe('length');
    expect(out.steps).toBe(2);
  });

  it('对话太长装不下:不发起调用、不预占、不落空消息,以 context_full 结束', async () => {
    let asked = 0;
    let held = 0;
    const out = await runKernel({
      model: { ...scripted(({ step }) => { asked++; return { toolCalls: [{ name: 'work_outline', args: {} }], usage: { input: step === 1 ? 9_000 : 14_000, output: 100 } }; }), contextWindow: 20_000, maxTokens: 8_000 },
      systemPrompt: 's', tools: [outline], history: [], prompt: 'x',
      hooks: { async beforeCall() { held++; } },
    });
    expect(out.stop).toBe('context_full');
    expect(out.error).toBeUndefined();
    expect([asked, held, out.steps]).toEqual([2, 2, 2]);
    expect(out.messages.at(-1)!.role).toBe('toolResult');
  });

  it('模型出错:失败并带上原因', async () => {
    const out = await runKernel({ model: scripted(() => ({ error: '上游 500' })), systemPrompt: 's', tools: [], history: [], prompt: 'x' });
    expect(out.stop).toBe('failed');
    expect(out.error).toContain('上游 500');
  });
});

// ---------- OpenAI 兼容接口(本地假服务):缓存用量的换算 ----------

let server: ReturnType<typeof createServer> | null = null;
afterEach(() => new Promise<void>((resolve) => { if (server) server.close(() => resolve()); else resolve(); server = null; }));

async function fakeOpenAI(handler: (body: Record<string, unknown>, res: ServerResponse) => void): Promise<string> {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => handler(JSON.parse(raw) as Record<string, unknown>, res));
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/v1`;
}

function sse(res: ServerResponse, chunks: unknown[]) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

describe('runKernel(OpenAI 兼容接口)', () => {
  it('流式回答,缓存命中的 token 记成缓存读,输入只算没命中的部分;密钥只在请求头里', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    let auth = '';
    const baseUrl = await fakeOpenAI((body, res) => {
      bodies.push(body);
      const base = { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'deepseek-test' };
      sse(res, [
        { ...base, choices: [{ index: 0, delta: { role: 'assistant', reasoning_content: '想一想' }, finish_reason: null }] },
        { ...base, choices: [{ index: 0, delta: { content: '两个结局。' }, finish_reason: null }] },
        { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 2213, completion_tokens: 40, total_tokens: 2253, prompt_tokens_details: { cached_tokens: 2048 } } },
      ]);
    });
    server!.prependListener('request', (req) => { auth = String(req.headers.authorization ?? ''); });
    const ends: CallEnd[] = [];
    const out = await runKernel({
      model: { api: 'openai-completions', baseUrl, upstream: 'deepseek-test', apiKey: 'sk-test-key', reasoning: true, maxTokens: 512 },
      systemPrompt: '你是作品助手。', tools: [outline], history: [], prompt: '几个结局?',
      hooks: { async beforeCall() { return { async finish(end) { ends.push(end); } }; } },
    });
    expect(out.stop).toBe('completed');
    expect(auth).toBe('Bearer sk-test-key');
    expect(ends).toEqual([{ outcome: 'ok', usage: { input: 165, output: 40, cacheRead: 2048, cacheWrite: 0 } }]);
    const body = bodies[0]!;
    expect(body.model).toBe('deepseek-test');
    expect(body.max_tokens).toBe(512);
    expect(body.stream).toBe(true);
    expect(body).not.toHaveProperty('store');
    expect(body).not.toHaveProperty('reasoning_effort');
    expect((body.tools as unknown[]).length).toBe(1);
    const assistant = out.messages.find((m) => m.role === 'assistant') as unknown as { content: Array<{ type: string }> };
    expect(assistant.content.map((c) => c.type)).toEqual(['thinking', 'text']);
  });

  it('输出上限按模型真实的上下文长度给:十几万 token 的对话在 1M 的模型上不被压低,预占和请求用同一个数', async () => {
    const sent: unknown[] = [];
    const baseUrl = await fakeOpenAI((body, res) => {
      sent.push(body.max_tokens);
      sse(res, [{ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content: '好' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 } }]);
    });
    // 线上那次的长度(P-142):上一步累计 105012 token
    const history = [
      { role: 'user', content: '改一下', timestamp: 1 },
      { role: 'assistant', content: [{ type: 'text', text: '看完了' }], api: 'openai-completions', provider: 'actiwave', model: 'm', stopReason: 'stop', timestamp: 2,
        usage: { input: 1_012, output: 4_000, cacheRead: 100_000, cacheWrite: 0, totalTokens: 105_012, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } },
    ] as unknown as KernelMessage[];
    const held: number[] = [];
    const run = (contextWindow?: number) => runKernel({
      model: { api: 'openai-completions', baseUrl, upstream: 'm', apiKey: 'k', maxTokens: 64_000, ...(contextWindow ? { contextWindow } : {}) },
      systemPrompt: 's', tools: [], history, prompt: '继续', hooks: { async beforeCall(c) { held.push(c.maxTokens); } },
    });
    expect((await run(1_000_000)).stop).toBe('completed');
    expect(sent[0]).toBe(64_000);
    // 不知道上下文长度时按 128K 算,上限会被压低
    expect((await run()).stop).toBe('completed');
    expect(sent[1]).toBeLessThan(20_000);
    expect(held).toEqual(sent);
  });

  it('渠道返回 503:本轮失败,结算记为出错', async () => {
    const baseUrl = await fakeOpenAI((_body, res) => { res.writeHead(503, { 'content-type': 'application/json' }); res.end('{"error":{"message":"busy"}}'); });
    const ends: CallEnd[] = [];
    const out = await runKernel({
      model: { api: 'openai-completions', baseUrl, upstream: 'm', apiKey: 'k' },
      systemPrompt: 's', tools: [], history: [], prompt: 'x',
      hooks: { async beforeCall() { return { async finish(end) { ends.push(end); } }; } },
    });
    expect(out.stop).toBe('failed');
    expect(ends[0]!.outcome).toBe('error');
    // 还没出内容就 503:渠道没收下,可以释放预占、换下一个模型
    expect(ends[0]!.notAccepted).toBe(true);
    expect(ends[0]!.status).toBe(503);
  });

  it('渠道返回 400:不是「没收下」,结算按出错处理', async () => {
    const baseUrl = await fakeOpenAI((_body, res) => { res.writeHead(400, { 'content-type': 'application/json' }); res.end('{"error":{"message":"bad"}}'); });
    const ends: CallEnd[] = [];
    await runKernel({
      model: { api: 'openai-completions', baseUrl, upstream: 'm', apiKey: 'k' },
      systemPrompt: 's', tools: [], history: [], prompt: 'x',
      hooks: { async beforeCall() { return { async finish(end) { ends.push(end); } }; } },
    });
    expect(ends[0]!.outcome).toBe('error');
    expect(ends[0]!.notAccepted).toBeUndefined();
  });

  it('连不上渠道:没收下', async () => {
    // 先占一个端口再关掉:请求被拒绝(ECONNREFUSED)
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const port = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const ends: CallEnd[] = [];
    await runKernel({
      model: { api: 'openai-completions', baseUrl: `http://127.0.0.1:${port}/v1`, upstream: 'm', apiKey: 'k' },
      systemPrompt: 's', tools: [], history: [], prompt: 'x',
      hooks: { async beforeCall() { return { async finish(end) { ends.push(end); } }; } },
    });
    expect(ends[0]!.outcome).toBe('error');
    expect(ends[0]!.notAccepted, ends[0]!.error).toBe(true);
  });
});
