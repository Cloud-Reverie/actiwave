// 连接器的自动更新:对着本机的小服务器下载新版本安装包(不联网),核对摘要、切换、启动器的退回。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const NEXT = '9.9.9';
const home = mkdtempSync(join(tmpdir(), 'codex-link-update-'));
process.env.CODEX_LINK_HOME = home;
// paths.js 在加载时读 CODEX_LINK_HOME,所以先设好再加载
const { APP, LAUNCHER } = await import('../lib/paths.js');
const { confirmTrial, installApp, stageUpdate, versionLess, wantsUpdate } = await import('../lib/update.js');
const { rawApi } = await import('../lib/api.js');
const { Runner } = await import('../lib/runner.js');

let server, base, tgz, sha;

/** 把这个包改成 9.9.9 打一个安装包(npm pack 不联网) */
function packNext() {
  const work = mkdtempSync(join(tmpdir(), 'codex-link-pack-'));
  const pkg = join(work, 'pkg');
  cpSync(ROOT, pkg, { recursive: true, filter: (src) => !/[\\/](node_modules|test)([\\/]|$)/.test(src) });
  const json = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ ...json, version: NEXT }, null, 2));
  const r = spawnSync('npm', ['pack', '--silent', '--pack-destination', work], { cwd: pkg, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(join(work, `codex-link-${NEXT}.tgz`));
}

const launch = (...args) => spawnSync(process.execPath, [LAUNCHER, ...args], { encoding: 'utf8', env: { ...process.env, CODEX_LINK_HOME: home } });
const readApp = (name) => (existsSync(join(APP, name)) ? readFileSync(join(APP, name), 'utf8').trim() : '');

before(async () => {
  tgz = packNext();
  sha = createHash('sha256').update(tgz).digest('hex');
  server = createServer((req, res) => {
    if (req.url === `/api/codex-link/pkg/codex-link-${NEXT}.tgz`) {
      res.writeHead(200, { 'content-type': 'application/gzip' });
      res.end(tgz);
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"message":"没有这个安装包"}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); rmSync(home, { recursive: true, force: true }); });
beforeEach(() => { rmSync(APP, { recursive: true, force: true }); installApp(ROOT, VERSION); });

test('版本比较和要不要更新', () => {
  assert.ok(versionLess('0.1.0', '0.1.1') && versionLess('0.9.9', '0.10.0') && !versionLess('1.0.0', '1.0.0') && !versionLess('1.2.0', '1.1.9'));
  assert.ok(wantsUpdate(VERSION, { latestVersion: NEXT, latestSha256: sha }));
  assert.ok(!wantsUpdate(VERSION, { latestVersion: NEXT, latestSha256: null }), '平台上没有安装包就不更新');
  assert.ok(!wantsUpdate(NEXT, { latestVersion: VERSION, latestSha256: sha }), '不往回装');
});

test('安装:启动器跑 app/current 记的版本', () => {
  assert.equal(readApp('current'), VERSION);
  const r = launch('version');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), VERSION);
});

test('摘要对不上不装,current 不动', async () => {
  const raw = rawApi(base, 'cxl_test');
  await assert.rejects(stageUpdate({ raw, current: VERSION, version: NEXT, sha256: 'a'.repeat(64) }), /摘要对不上/);
  assert.equal(readApp('current'), VERSION);
  assert.ok(!existsSync(join(APP, NEXT)));
  assert.deepEqual(readdirSync(APP).filter((n) => n.startsWith('.staging')), [], '临时目录清掉了');
});

test('更新:换上新版本;新版本连上凌波后不再算试用', async () => {
  await stageUpdate({ raw: rawApi(base, 'cxl_test'), current: VERSION, version: NEXT, sha256: sha });
  assert.equal(readApp('current'), NEXT);
  assert.equal(readApp('previous'), VERSION);
  assert.equal(readApp('trial'), NEXT);
  assert.equal(launch('version').stdout.trim(), NEXT);
  assert.equal(readApp('trial-boots'), '1');
  assert.ok(confirmTrial(NEXT));
  assert.equal(readApp('trial'), '');
  for (let i = 0; i < 5; i++) assert.equal(launch('version').stdout.trim(), NEXT);
});

test('新版本连续 3 次没连上凌波:启动器退回上一版,不再装这个版本', async () => {
  await stageUpdate({ raw: rawApi(base, 'cxl_test'), current: VERSION, version: NEXT, sha256: sha });
  for (let i = 0; i < 3; i++) assert.equal(launch('version').stdout.trim(), NEXT);
  assert.equal(launch('version').stdout.trim(), VERSION, '第 4 次启动退回上一版');
  assert.equal(readApp('current'), VERSION);
  assert.equal(readApp('rejected'), NEXT);
  assert.ok(!wantsUpdate(VERSION, { latestVersion: NEXT, latestSha256: sha }));
});

test('后台服务:手上有任务时不领新任务、先不更新;做完后更新并重启', async () => {
  const runner = new Runner({ config: { server: base, deviceToken: 'cxl_test', codexPath: '/nonexistent' }, version: VERSION, inService: true });
  let restarted = 0;
  runner.restart = () => { restarted++; };
  runner.settings = { ...runner.settings, latestVersion: NEXT, latestSha256: sha };
  runner.running.set('job-1', { kind: 'text', abort: new AbortController() });
  await runner.maybeUpdate();
  assert.equal(runner.updating, NEXT);
  assert.deepEqual(runner.free(), { text: 0, step: 0, image: 0 });
  assert.equal(readApp('current'), VERSION, '手上的任务没做完,先不换');
  runner.running.delete('job-1');
  await runner.maybeUpdate();
  assert.equal(readApp('current'), NEXT);
  assert.equal(restarted, 1);
  assert.ok(runner.stopping.signal.aborted, '重启前停下手上的循环');
});

test('后台服务:下载失败时继续用原来的版本,过一阵再试', async () => {
  const runner = new Runner({ config: { server: base, deviceToken: 'cxl_test', codexPath: '/nonexistent' }, version: VERSION, inService: true });
  runner.restart = () => assert.fail('不该重启');
  runner.settings = { ...runner.settings, latestVersion: '9.9.8', latestSha256: sha };
  await runner.maybeUpdate();
  assert.equal(runner.updating, null);
  assert.equal(readApp('current'), VERSION);
  assert.ok(runner.free().text > 0, '继续领任务');
  await runner.maybeUpdate();
  assert.equal(runner.updating, null, '6 小时内不再试同一个版本');
});
