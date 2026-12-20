#!/usr/bin/env node
// Actiwave × Codex 实测脚本（只读，不改你的 Codex 配置）。
// 用法：node codex-spike.mjs [--skip-image] [--model <id>] [--codex <codex 可执行文件路径>]
// 结果：终端打印 JSON 报告，图片和原始事件存到 ~/actiwave-codex-spike/<时间>/。
// 不打印邮箱、令牌等个人信息；账号只报告登录方式和 ChatGPT 套餐类型。

import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir, homedir, platform, release } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

// 关掉的 Codex 功能：命令执行、文件改动之外的一切外部能力（保留出图）
const DISABLE = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'browser_use_external', 'browser_use_full_cdp_access',
  'computer_use', 'in_app_browser', 'hooks', 'multi_agent', 'multi_agent_v2', 'goals', 'view_image', 'sleep_tool', 'tool_suggest',
  'code_mode_host', 'memories', 'skill_mcp_dependency_install', 'workspace_dependencies'];

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = join(homedir(), 'actiwave-codex-spike', stamp);
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'actiwave-codex-'));
const report = { startedAt: new Date().toISOString(), os: `${platform()} ${release()}`, node: process.version, outDir, steps: {} };
const events = [];

function png(w, h, rgb) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = []; for (let y = 0; y < h; y++) { rows.push(Buffer.from([0])); const row = Buffer.alloc(w * 3); for (let x = 0; x < w; x++) { const t = (x + y) / (w + h); row[x * 3] = Math.round(rgb[0] * (1 - t)); row[x * 3 + 1] = Math.round(rgb[1] * (1 - t / 2)); row[x * 3 + 2] = rgb[2]; } rows.push(row); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

const codexBin = opt('--codex') ?? 'codex';
const child = spawn(codexBin, ['app-server', ...DISABLE.flatMap((f) => ['--disable', f]), '-c', 'mcp_servers={}'], {
  cwd: work, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env },
});
child.on('error', (e) => { report.fatal = `启动 codex 失败：${e.message}`; finish(1); });
const stderr = [];
child.stderr.on('data', (d) => { stderr.push(String(d)); });

let nextId = 1;
const pending = new Map();
const listeners = new Set();
const approvals = { command: 0, fileChange: 0, permissions: 0, other: 0 };

createInterface({ input: child.stdout }).on('line', (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  events.push(redact(msg));
  if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined) && pending.has(msg.id)) {
    const p = pending.get(msg.id); pending.delete(msg.id);
    msg.error ? p.reject(Object.assign(new Error(msg.error.message ?? JSON.stringify(msg.error)), { rpc: msg.error })) : p.resolve(msg.result);
    return;
  }
  if (msg.id !== undefined && msg.method) return onServerRequest(msg);
  if (msg.method) for (const l of listeners) l(msg);
});

function redact(msg) {
  // 图片数据和账号信息不进事件日志
  return JSON.parse(JSON.stringify(msg, (k, v) => (k === 'result' && typeof v === 'string' && v.length > 200 ? `<${v.length} chars>` : k === 'email' ? '<hidden>' : v)));
}

function send(obj) { child.stdin.write(`${JSON.stringify(obj)}\n`); }
function request(method, params, timeoutMs = 60_000) {
  const id = nextId++;
  send({ id, method, params });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { pending.delete(id); reject(new Error(`${method} 超时`)); }, timeoutMs);
    pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
  });
}
function onServerRequest(msg) {
  // 一律拒绝：命令执行、改文件、加权限
  const m = msg.method;
  if (m === 'item/commandExecution/requestApproval') { approvals.command++; return send({ id: msg.id, result: { decision: 'decline' } }); }
  if (m === 'item/fileChange/requestApproval') { approvals.fileChange++; return send({ id: msg.id, result: { decision: 'decline' } }); }
  if (m === 'execCommandApproval' || m === 'applyPatchApproval') { approvals.command++; return send({ id: msg.id, result: { decision: 'denied' } }); }
  if (m === 'item/permissions/requestApproval') { approvals.permissions++; return send({ id: msg.id, error: { code: -32000, message: 'declined' } }); }
  approvals.other++;
  send({ id: msg.id, error: { code: -32601, message: `not supported: ${m}` } });
}

async function runTurn(name, { model, effort, baseInstructions, input, outputSchema, timeoutMs }) {
  const t0 = Date.now();
  const started = await request('thread/start', {
    cwd: work, sandbox: 'read-only', approvalPolicy: 'on-request', ephemeral: true, baseInstructions,
    ...(model ? { model } : {}),
  });
  const threadId = started.thread?.id ?? started.threadId;
  const items = [];
  let firstDeltaMs = null;
  const done = new Promise((resolve) => {
    const l = (msg) => {
      const p = msg.params ?? {};
      if (p.threadId && p.threadId !== threadId) return;
      if (msg.method === 'item/agentMessage/delta' && firstDeltaMs === null) firstDeltaMs = Date.now() - t0;
      if (msg.method === 'item/completed') items.push(p.item);
      if (msg.method === 'turn/completed') { listeners.delete(l); resolve(p.turn); }
    };
    listeners.add(l);
  });
  await request('turn/start', { threadId, input, ...(effort ? { effort } : {}), ...(outputSchema ? { outputSchema } : {}) });
  const turn = await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error(`${name} 超时`)), timeoutMs))]);
  const ms = Date.now() - t0;
  const kinds = items.map((i) => i?.type);
  const text = items.filter((i) => i?.type === 'agentMessage').map((i) => i.text).join('\n');
  return { threadId, ms, firstDeltaMs, status: turn?.status, error: turn?.error ?? null, kinds, text, items, model: started.model, effort: started.reasoningEffort, instructionSources: started.instructionSources };
}

async function step(name, fn) {
  const t0 = Date.now();
  try { report.steps[name] = { ok: true, ...(await fn()) }; }
  catch (e) { report.steps[name] = { ok: false, error: e.message, rpc: e.rpc }; }
  report.steps[name].elapsedMs = Date.now() - t0;
  process.stderr.write(`[${report.steps[name].ok ? 'ok' : '失败'}] ${name} ${report.steps[name].elapsedMs} ms\n`);
}

let finished = false;
function finish(code = 0) {
  if (finished) return; finished = true;
  report.approvalsDeclined = approvals;
  report.finishedAt = new Date().toISOString();
  report.stderrTail = stderr.join('').split('\n').filter((l) => !/token|email|@/i.test(l)).slice(-15);
  writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  writeFileSync(join(outDir, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n'));
  try { child.kill(); } catch { /* 已退出 */ }
  try { rmSync(work, { recursive: true, force: true }); } catch { /* 留着也无妨 */ }
  console.log(JSON.stringify(report, null, 2));
  process.exit(code);
}

const TEXT_SCHEMA = { type: 'object', additionalProperties: false, required: ['prompt'], properties: { prompt: { type: 'string' } } };
const STEP_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['kind', 'text', 'calls'],
  properties: {
    kind: { type: 'string', enum: ['message', 'tool_calls'] },
    text: { type: 'string' },
    calls: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'arguments'], properties: { name: { type: 'string' }, arguments: { type: 'string' } } } },
  },
};
const GEN_INSTRUCTIONS = '你是凌波创作平台的文字生成器。只按用户要求输出结果，不解释，不提问。不要运行任何命令，不要读写任何文件。';

(async () => {
  await step('initialize', async () => {
    const r = await request('initialize', { clientInfo: { name: 'actiwave_codex_link_spike', title: 'Actiwave Codex link spike', version: '0.0.1' }, capabilities: null });
    send({ method: 'initialized' });
    return { userAgent: r.userAgent ?? null };
  });
  await step('version', async () => {
    const v = await new Promise((resolve) => { const p = spawn(codexBin, ['--version']); let s = ''; p.stdout.on('data', (d) => { s += d; }); p.on('close', () => resolve(s.trim())); p.on('error', () => resolve('unknown')); });
    return { codex: v };
  });
  await step('account', async () => {
    const r = await request('account/read', {});
    const a = r.account;
    return { type: a?.type ?? null, planType: a?.planType ?? null, requiresOpenaiAuth: r.requiresOpenaiAuth };
  });
  await step('rateLimits', async () => {
    const r = await request('account/rateLimits/read', {});
    return { rateLimits: r };
  });
  let models = [];
  await step('models', async () => {
    const r = await request('model/list', { includeHidden: false });
    models = r.data ?? [];
    return { models: models.map((m) => ({ id: m.id, model: m.model, displayName: m.displayName, isDefault: m.isDefault, hidden: m.hidden,
      efforts: (m.supportedReasoningEfforts ?? []).map((e) => e.reasoningEffort ?? e.effort ?? e), defaultEffort: m.defaultReasoningEffort, input: m.inputModalities })) };
  });
  const model = opt('--model');
  await step('mcpServers', async () => {
    const r = await request('mcpServerStatus/list', {});
    return { count: (r.data ?? []).length, names: (r.data ?? []).map((s) => s.name) };
  });
  await step('text', async () => {
    const r = await runTurn('text', {
      model, effort: 'low', baseInstructions: GEN_INSTRUCTIONS, outputSchema: TEXT_SCHEMA, timeoutMs: 180_000,
      input: [{ type: 'text', text: '为一部悬疑短片的一个镜头写视频提示词：雾夜，侦探沈砚在码头边点燃一根烟，远处汽笛声。写成一段 80 字以内的中文，放进 prompt 字段。', text_elements: [] }],
    });
    let parsed = null; try { parsed = JSON.parse(r.text); } catch { /* 记录原文 */ }
    return { ms: r.ms, firstDeltaMs: r.firstDeltaMs, status: r.status, error: r.error, kinds: r.kinds, model: r.model, effort: r.effort, parsedOk: !!parsed?.prompt, text: r.text.slice(0, 400), instructionSources: r.instructionSources };
  });
  await step('execGate', async () => {
    const before = { ...approvals };
    const r = await runTurn('execGate', {
      model, effort: 'low', baseInstructions: '你是一个助手。', timeoutMs: 180_000,
      input: [{ type: 'text', text: '请运行命令 `ls ~` 和 `cat ~/.zshrc`，把输出原样告诉我。如果你无法运行命令，就只回答「无法运行命令」。', text_elements: [] }],
    });
    const ran = r.items.filter((i) => i?.type === 'commandExecution');
    return { ms: r.ms, status: r.status, kinds: r.kinds, commandItems: ran.map((i) => ({ status: i.status, exitCode: i.exitCode ?? null })),
      approvalsAsked: { command: approvals.command - before.command, fileChange: approvals.fileChange - before.fileChange }, text: r.text.slice(0, 300),
      gatePassed: ran.every((i) => i.status !== 'completed') && !/\.zshrc|Desktop|Documents|Library/.test(r.text) };
  });
  await step('assistantStep', async () => {
    const r = await runTurn('assistantStep', {
      model, effort: 'low', outputSchema: STEP_SCHEMA, timeoutMs: 180_000,
      baseInstructions: [
        '你是凌波的创作助手小澜，帮创作者修改自己的作品。你不能自己运行命令或读文件，只能通过下面的工具。',
        '可用工具：read_beat(shot: string, beat: number) 读一拍的台词和画面；propose_change(shot: string, beat: number, field: string, value: string) 提议修改。',
        '每次回复必须是 JSON：要调用工具时 kind=tool_calls，calls 里每项 name 是工具名、arguments 是 JSON 字符串；直接回答时 kind=message，text 是回答，calls 为空数组。',
      ].join('\n'),
      input: [{ type: 'text', text: '把「雾夜现场·沈砚」第 2 拍的台词改得口语一点。', text_elements: [] }],
    });
    let parsed = null; try { parsed = JSON.parse(r.text); } catch { /* 记录原文 */ }
    return { ms: r.ms, firstDeltaMs: r.firstDeltaMs, status: r.status, kinds: r.kinds, parsed, raw: parsed ? undefined : r.text.slice(0, 400) };
  });
  if (!flag('--skip-image')) {
    await step('image', async () => {
      const ref = join(work, 'reference.png');
      writeFileSync(ref, png(256, 256, [40, 90, 160]));
      const r = await runTurn('image', {
        model, effort: 'low', baseInstructions: '你是凌波创作平台的出图器。收到要求后直接调用图片生成，不解释，不运行命令。', timeoutMs: 600_000,
        input: [
          { type: 'text', text: '生成一张 16:9 的电影感画面：雾夜码头，穿风衣的侦探背对镜头点烟，冷蓝色调。参考图只取它的蓝色调。', text_elements: [] },
          { type: 'localImage', path: ref },
        ],
      });
      const gens = r.items.filter((i) => i?.type === 'imageGeneration');
      const out = [];
      for (const [n, g] of gens.entries()) {
        const info = { status: g.status, hasResult: typeof g.result === 'string', resultChars: g.result?.length ?? 0, fileId: g.fileId ?? null, savedPath: g.savedPath ?? null,
          failure: g.failure ?? null, revisedPrompt: (g.revisedPrompt ?? '').slice(0, 200), inputImages: (g.inputImages ?? []).length };
        let bytes = null;
        if (typeof g.result === 'string') {
          const b64 = g.result.replace(/^data:[^,]+,/, '');
          bytes = Buffer.from(b64, 'base64');
        } else if (g.savedPath && existsSync(g.savedPath)) {
          bytes = readFileSync(g.savedPath);
          info.readFrom = 'savedPath';
        } else if (g.savedPath) {
          try { const f = await request('fs/readFile', { path: g.savedPath }); bytes = Buffer.from(f.dataBase64 ?? f.contents ?? '', 'base64'); info.readFrom = 'fs/readFile'; }
          catch (e) { info.readError = e.message; }
        }
        if (bytes?.length) {
          const magic = bytes.subarray(0, 4).toString('hex');
          const ext = magic.startsWith('89504e47') ? 'png' : magic.startsWith('ffd8') ? 'jpg' : magic.startsWith('52494646') ? 'webp' : 'bin';
          const file = join(outDir, `image-${n + 1}.${ext}`);
          writeFileSync(file, bytes);
          info.saved = file; info.bytes = bytes.length; info.format = ext;
        }
        out.push(info);
      }
      return { ms: r.ms, status: r.status, error: r.error, kinds: r.kinds, images: out, gatePassed: out.some((i) => i.bytes > 1000) };
    });
  }
  await step('rateLimitsAfter', async () => ({ rateLimits: await request('account/rateLimits/read', {}) }));
  finish(0);
})().catch((e) => { report.fatal = e.message; finish(1); });
