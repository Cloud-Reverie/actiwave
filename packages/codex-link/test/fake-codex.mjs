#!/usr/bin/env node
// CI 用的假 Codex:只实现连接器用到的那几条 app-server 协议(JSONL over stdio),不联网、不调模型。
// 环境变量:FAKE_CODEX_DELAY_MS 每轮耗时;FAKE_CODEX_FAIL=1 每轮都失败;FAKE_CODEX_ASK=1 每轮先请求执行一条命令(看连接器拒不拒);
// FAKE_CODEX_LOGGED_OUT=1 没登录;FAKE_CODEX_MCP=名字 报一个关不掉的 MCP 服务;FAKE_CODEX_ARGS_FILE 把启动参数写进这个文件。
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

if (process.argv[2] === '--version') { console.log('codex-cli 0.0.0-fake'); process.exit(0); }
if (process.env.FAKE_CODEX_ARGS_FILE) writeFileSync(process.env.FAKE_CODEX_ARGS_FILE, JSON.stringify(process.argv.slice(2)));

const send = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const delay = Number(process.env.FAKE_CODEX_DELAY_MS ?? 20);
const threads = new Map();
let n = 0;
const pendingAsk = new Map();

function fakeText(input, schema) {
  if (!schema?.properties) return `fake reply: ${input}`;
  const obj = {};
  for (const [k, v] of Object.entries(schema.properties)) obj[k] = v.type === 'array' ? [] : v.enum ? v.enum[0] : `fake ${k}: ${input}`;
  return JSON.stringify(obj);
}

async function runTurn(threadId, turnId, params) {
  if (process.env.FAKE_CODEX_ASK === '1') {
    const id = `ask-${++n}`;
    const decided = new Promise((resolve) => pendingAsk.set(id, resolve));
    send({ id, method: 'item/commandExecution/requestApproval', params: { threadId, turnId, itemId: 'cmd-1', command: 'ls ~' } });
    const decision = await decided;
    send({ method: 'item/completed', params: { threadId, item: { type: 'commandExecution', status: decision === 'decline' ? 'declined' : 'completed' } } });
  }
  await new Promise((r) => setTimeout(r, delay));
  const t = threads.get(threadId);
  if (t?.interrupted) return send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'interrupted' } } });
  if (process.env.FAKE_CODEX_FAIL === '1') {
    return send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'failed', error: { message: 'You have hit your usage limit.' } } } });
  }
  const input = (params.input ?? []).map((i) => i.text ?? '').join('');
  send({ method: 'item/agentMessage/delta', params: { threadId, delta: '…' } });
  send({ method: 'item/completed', params: { threadId, item: { type: 'agentMessage', text: fakeText(input, params.outputSchema) } } });
  send({ method: 'thread/tokenUsage/updated', params: { threadId, turnId, tokenUsage: { total: { totalTokens: 30, inputTokens: 20, cachedInputTokens: 5, cacheWriteInputTokens: 0, outputTokens: 10, reasoningOutputTokens: 2 } } } });
  send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.id !== undefined && !msg.method) { pendingAsk.get(msg.id)?.(msg.result?.decision ?? 'error'); return; }
  const reply = (result) => send({ id: msg.id, result });
  switch (msg.method) {
    case 'initialize': return reply({ userAgent: 'fake-codex/0.0.0' });
    case 'initialized': return undefined;
    case 'account/read': return reply(process.env.FAKE_CODEX_LOGGED_OUT === '1' ? { account: null, requiresOpenaiAuth: true } : { account: { type: 'chatgpt', email: 'hidden@example.com', planType: 'plus' }, requiresOpenaiAuth: true });
    case 'model/list': return reply({ data: [
      { id: 'gpt-6.3-astra', model: 'gpt-6.3-astra', displayName: 'GPT-6.3-Astra', isDefault: true, hidden: false, supportedReasoningEfforts: ['low', 'medium', 'high', 'ultra'], defaultReasoningEffort: 'medium' },
      { id: 'gpt-6.2-sol', model: 'gpt-6.2-sol', displayName: 'GPT-6.2-Sol', isDefault: false, hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }], defaultReasoningEffort: 'low' },
      { id: 'secret-model', model: 'secret-model', displayName: 'Hidden', isDefault: false, hidden: true, supportedReasoningEfforts: [], defaultReasoningEffort: null },
    ] });
    case 'mcpServerStatus/list': return reply({ data: process.env.FAKE_CODEX_MCP ? [{ name: process.env.FAKE_CODEX_MCP, tools: { run: {} } }] : [] });
    case 'thread/start': {
      const id = `thread-${++n}`;
      threads.set(id, { params: msg.params });
      return reply({ thread: { id }, model: msg.params.model ?? 'gpt-6.3-astra', reasoningEffort: 'medium' });
    }
    case 'turn/start': {
      const turnId = `turn-${++n}`;
      reply({ turn: { id: turnId, status: 'inProgress' } });
      void runTurn(msg.params.threadId, turnId, msg.params);
      return undefined;
    }
    case 'turn/interrupt': {
      const t = threads.get(msg.params.threadId);
      if (t) t.interrupted = true;
      return reply({});
    }
    default: return send({ id: msg.id, error: { code: -32601, message: `fake codex: ${msg.method} not supported` } });
  }
});
