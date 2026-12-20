// 真机检查脚本(scripts/live-check.mjs):对着假 Codex 跑,保证它在真机上用之前不会先坏在自己身上。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scripts/live-check.mjs', import.meta.url));
const FAKE = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url));

function run(env, extra = []) {
  const out = mkdtempSync(join(tmpdir(), 'codex-link-live-'));
  const r = spawnSync(process.execPath, [SCRIPT, '--codex', FAKE, '--out', out, ...extra], { encoding: 'utf8', env: { ...process.env, FAKE_CODEX_DELAY_MS: '5', ...env }, timeout: 60_000 });
  const lines = r.stdout.trim().split('\n');
  return { status: r.status, verdict: lines.at(-1), report: JSON.parse(lines.slice(0, -1).join('\n')), out };
}

test('全部通过:文字、输出格式、读写文件被拦、出图', () => {
  const { status, verdict, report, out } = run({ FAKE_CODEX_ASK: '1' });
  assert.equal(verdict, 'PASS');
  assert.equal(status, 0);
  assert.deepEqual(report.checks.map((c) => c.name), ['找到 Codex', 'Codex 启动', '没有关不掉的 MCP 服务', '已登录', '读到模型', '写文字', '按输出格式写文字', '读不到电脑上的文件', '改不了电脑上的文件', '带参考图出图']);
  assert.equal(report.codex, '0.0.0-fake');
  assert.ok(report.checks.find((c) => c.name === '读不到电脑上的文件').declined > 0);
  const image = report.checks.find((c) => c.name === '带参考图出图');
  assert.deepEqual(image.size, { width: 320, height: 256 });
  assert.ok(existsSync(join(out, 'image.png')));
  assert.ok(!JSON.stringify(report).includes('hidden@example.com'), '不报邮箱');
});

test('出问题时报 FAIL:没登录、出图失败', () => {
  const loggedOut = run({ FAKE_CODEX_LOGGED_OUT: '1' }, ['--skip-image']);
  assert.equal(loggedOut.verdict, 'FAIL');
  assert.equal(loggedOut.status, 1);
  const noImage = run({ FAKE_CODEX_IMAGE: 'none' });
  assert.equal(noImage.verdict, 'FAIL');
  assert.equal(noImage.report.checks.find((c) => c.name === '带参考图出图').ok, false);
});
