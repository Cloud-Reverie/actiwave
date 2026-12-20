#!/usr/bin/env node
// CI 用的假 Codex:只实现连接器用到的那几条 app-server 协议(JSONL over stdio),不联网、不调模型。
// 环境变量:FAKE_CODEX_DELAY_MS 每轮耗时;FAKE_CODEX_FAIL=1 每轮都失败;FAKE_CODEX_ASK=1 每轮先请求执行一条命令(看连接器拒不拒);
// FAKE_CODEX_LOGGED_OUT=1 没登录;FAKE_CODEX_MCP=名字 报一个关不掉的 MCP 服务,FAKE_CODEX_MCP=fail 查 MCP 状态时报错;FAKE_CODEX_ARGS_FILE 把启动参数写进这个文件。
// 出图(系统提示里有「出图器」的一轮):出一张 320×256 的 PNG,放在 result(base64)里;FAKE_CODEX_IMAGE=saved 改放 savedPath,
// FAKE_CODEX_IMAGE=none 不出图只回一句话,FAKE_CODEX_IMAGE=tiny 出一张 16×16 的(平台该拒收);FAKE_CODEX_PLAN 账号的套餐(缺省 plus);
// FAKE_CODEX_TURN_FILE 把最近一轮的输入写进这个文件。
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { deflateSync } from 'node:zlib';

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

/** 纯色 PNG(真能解码) */
function png(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3).map((_, i) => [r, g, b][i % 3])]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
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
  if (process.env.FAKE_CODEX_TURN_FILE) writeFileSync(process.env.FAKE_CODEX_TURN_FILE, JSON.stringify({ input: params.input, effort: params.effort ?? null, model: t?.params?.model ?? null }));
  if (/出图器/.test(t?.params?.baseInstructions ?? '')) {
    const mode = process.env.FAKE_CODEX_IMAGE ?? 'result';
    if (mode === 'none') {
      send({ method: 'item/completed', params: { threadId, item: { type: 'agentMessage', text: '这个画面我画不了。' } } });
    } else {
      const bytes = mode === 'tiny' ? png(16, 16, [200, 40, 40]) : png(320, 256, [40, 90, 160]);
      let item = { type: 'imageGeneration', id: `ig-${++n}`, status: 'completed', revisedPrompt: input.slice(0, 50), result: bytes.toString('base64') };
      if (mode === 'saved') {
        const file = join(tmpdir(), `fake-codex-${process.pid}-${n}.png`);
        writeFileSync(file, bytes);
        item = { ...item, result: '', savedPath: file };
      }
      send({ method: 'item/completed', params: { threadId, item } });
    }
    send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } });
    return;
  }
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
    case 'account/read': return reply(process.env.FAKE_CODEX_LOGGED_OUT === '1' ? { account: null, requiresOpenaiAuth: true } : { account: { type: 'chatgpt', email: 'hidden@example.com', planType: process.env.FAKE_CODEX_PLAN ?? 'plus' }, requiresOpenaiAuth: true });
    case 'model/list': return reply({ data: [
      { id: 'gpt-6.3-astra', model: 'gpt-6.3-astra', displayName: 'GPT-6.3-Astra', isDefault: true, hidden: false, supportedReasoningEfforts: ['low', 'medium', 'high', 'ultra'], defaultReasoningEffort: 'medium' },
      { id: 'gpt-6.2-sol', model: 'gpt-6.2-sol', displayName: 'GPT-6.2-Sol', isDefault: false, hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }], defaultReasoningEffort: 'low' },
      { id: 'secret-model', model: 'secret-model', displayName: 'Hidden', isDefault: false, hidden: true, supportedReasoningEfforts: [], defaultReasoningEffort: null },
    ] });
    case 'mcpServerStatus/list':
      if (process.env.FAKE_CODEX_MCP === 'fail') return send({ id: msg.id, error: { code: -32603, message: 'mcp status unavailable' } });
      return reply({ data: process.env.FAKE_CODEX_MCP ? [{ name: process.env.FAKE_CODEX_MCP, tools: { run: {} } }] : [] });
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
