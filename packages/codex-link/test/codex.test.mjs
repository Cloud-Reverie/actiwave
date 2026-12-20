// 连接器的 Codex 驱动:对着假 Codex 跑(不联网)。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Codex, configuredMcpServers } from '../lib/codex.js';

const FAKE = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url));
const cwd = mkdtempSync(join(tmpdir(), 'codex-link-test-'));

async function withCodex(env, fn) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  const codex = await new Codex({ bin: FAKE, cwd, clientVersion: '0.0.0-test' }).start();
  try { await fn(codex); } finally { codex.stop(); process.env = saved; }
}

test('读账号和模型:隐藏的模型和 ultra 这类强度不报', async () => {
  await withCodex({}, async (codex) => {
    assert.deepEqual(await codex.account(), { type: 'chatgpt', planType: 'plus' });
    const models = await codex.models();
    assert.deepEqual(models.map((m) => m.id), ['gpt-6.3-astra', 'gpt-6.2-sol']);
    assert.deepEqual(models[0].efforts, ['low', 'medium', 'high']);
    assert.deepEqual(models[1].efforts, ['low', 'medium']);
  });
});

test('写文字:按输出格式返回,带用量;对话开在空目录、只读沙箱', async () => {
  const argsFile = join(cwd, 'args.json');
  await withCodex({ FAKE_CODEX_ARGS_FILE: argsFile }, async (codex) => {
    const r = await codex.runText({ instructions: '你是生成器', input: '雾夜', outputSchema: { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] }, timeoutMs: 5_000 });
    assert.deepEqual(JSON.parse(r.text), { prompt: 'fake prompt: 雾夜' });
    assert.deepEqual(r.usage, { inputTokens: 20, cachedInputTokens: 5, outputTokens: 10, reasoningTokens: 2 });
  });
  const args = JSON.parse(readFileSync(argsFile, 'utf8'));
  assert.ok(args.includes('shell_tool') && args.includes('shell_snapshot'), '关掉命令执行和环境快照');
  assert.ok(!args.includes('code_mode_host'), 'Code Mode 宿主要留着(出图经过它)');
  assert.ok(args.includes('notify=[]'), '关掉使用者配的回合结束通知程序');
});

test('Codex 要执行命令:一律拒绝', async () => {
  await withCodex({ FAKE_CODEX_ASK: '1' }, async (codex) => {
    const r = await codex.runText({ instructions: 'x', input: 'y', outputSchema: null, timeoutMs: 5_000 });
    assert.equal(r.text, 'fake reply: y');
    assert.equal(codex.approvalsDeclined, 1);
  });
});

test('额度用完:报 quota', async () => {
  await withCodex({ FAKE_CODEX_FAIL: '1' }, async (codex) => {
    await assert.rejects(codex.runText({ instructions: 'x', input: 'y', outputSchema: null, timeoutMs: 5_000 }), (e) => e.code === 'quota');
  });
});

test('超时和取消:中断这一轮', async () => {
  await withCodex({ FAKE_CODEX_DELAY_MS: '2000' }, async (codex) => {
    await assert.rejects(codex.runText({ instructions: 'x', input: 'y', outputSchema: null, timeoutMs: 200 }), (e) => e.code === 'timeout');
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 100);
    await assert.rejects(codex.runText({ instructions: 'x', input: 'y', outputSchema: null, timeoutMs: 5_000, signal: ctl.signal }), (e) => e.code === 'cancelled');
  });
});

test('有关不掉的 MCP 服务:不接任务', async () => {
  await withCodex({ FAKE_CODEX_MCP: 'node_repl' }, async (codex) => {
    await assert.rejects(codex.runText({ instructions: 'x', input: 'y', outputSchema: null, timeoutMs: 5_000 }), (e) => e.code === 'unsupported');
  });
});

test('查不到 MCP 服务的状态:也不接任务', async () => {
  await withCodex({ FAKE_CODEX_MCP: 'fail' }, async (codex) => {
    assert.match(codex.blocked, /查不到/);
    await assert.rejects(codex.runText({ instructions: 'x', input: 'y', outputSchema: null, timeoutMs: 5_000 }), (e) => e.code === 'unsupported');
  });
});

test('从 config.toml 读 MCP 服务名(带引号的也认)', () => {
  const home = mkdtempSync(join(tmpdir(), 'codex-home-'));
  writeFileSync(join(home, 'config.toml'), '[mcp_servers.node_repl]\ncommand = "x"\n\n[mcp_servers."computer-use"]\n[mcp_servers.a.env]\n[profiles.x]\n');
  const saved = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  try { assert.deepEqual(configuredMcpServers(), ['node_repl', 'computer-use']); } finally { process.env.CODEX_HOME = saved; }
});

test('出图:让 Codex 出一张,按比例说尺寸,参考图按本机文件附上', async () => {
  const turnFile = join(cwd, 'turn.json');
  const ref = join(cwd, 'ref.png');
  writeFileSync(ref, 'x');
  await withCodex({ FAKE_CODEX_TURN_FILE: turnFile }, async (codex) => {
    const r = await codex.runImage({ prompt: '雾夜码头', width: 1536, height: 1024, refPaths: [ref], timeoutMs: 5_000 });
    assert.equal(r.mime, 'image/png');
    assert.ok(r.bytes.length > 100);
  });
  const turn = JSON.parse(readFileSync(turnFile, 'utf8'));
  assert.match(turn.input[0].text, /雾夜码头/);
  assert.match(turn.input[0].text, /3:2（横幅）/);
  assert.deepEqual(turn.input[1], { type: 'localImage', path: ref });
});

test('出图:图放在 savedPath 也能取到;没出图报错', async () => {
  await withCodex({ FAKE_CODEX_IMAGE: 'saved' }, async (codex) => {
    const r = await codex.runImage({ prompt: 'x', width: 1024, height: 1024, timeoutMs: 5_000 });
    assert.equal(r.mime, 'image/png');
  });
  await withCodex({ FAKE_CODEX_IMAGE: 'none' }, async (codex) => {
    await assert.rejects(codex.runImage({ prompt: 'x', width: 1024, height: 1024, timeoutMs: 5_000 }), (e) => e.code === 'codex' && /没有出图/.test(e.message));
  });
});
