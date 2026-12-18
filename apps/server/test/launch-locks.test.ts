import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

/**
 * 部署锁和切换锁「有没有人占着」的判断(scripts/launch/common.sh lock_held、status.sh held,ADR-079)。
 * 两处都按 /proc/locks 的「主设备号:次设备号:inode」认锁文件。原来用 stat 的 %Hd / %Ld 取设备号,
 * 那要 coreutils 9;生产服务器(Rocky 9)是 8.32,不认,锁永远判成没人占:部署前检查拦不住还在跑的切换,
 * 查状态会在切换中连数据库(2026-12-18 演练发现)。这里用真的 flock 和 /proc/locks 测,stat 换成 8.32 的样子。
 */
const LAUNCH = resolve('../../scripts/launch');
const REAL_STAT = spawnSync('sh', ['-c', 'command -v stat'], { encoding: 'utf8' }).stdout.trim();
let dir: string, opt: string, stubs: string, holder: ChildProcess | undefined;

async function stub(name: string, body: string) {
  await writeFile(join(stubs, name), `#!/bin/sh\n${body}\n`);
  await chmod(join(stubs, name), 0o755);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'actiwave-launch-locks-'));
  opt = join(dir, 'opt'); stubs = join(dir, 'stubs');
  spawnSync('mkdir', ['-p', opt, stubs]);
  await writeFile(join(opt, 'ci-deploy.lock'), '');
  await writeFile(join(opt, 'launch-switch.lock'), '');
  // coreutils 8.32:不认 %H / %L,原样输出 ?d;别的格式交给真的 stat
  await stub('stat', `case "$*" in *%H*|*%L*) echo "?d ?d 1"; exit 0;; esac\nexec ${REAL_STAT} "$@"`);
  await stub('docker', 'exit 0');
  await stub('systemctl', 'exit 0');
  await stub('curl', 'exit 0');
});
afterEach(async () => {
  holder?.kill('SIGKILL'); holder = undefined;
  await rm(dir, { recursive: true, force: true });
});

/** 另起一个进程拿住锁,等它出现在 /proc/locks 里 */
async function hold(file: string) {
  holder = spawn('flock', ['-n', file, 'sleep', '30'], { stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    const locks = await readFile('/proc/locks', 'utf8');
    const line = locks.split('\n').find((l) => l.includes(` ${holder!.pid} `));
    if (line) return line.trim().split(/\s+/)[5];
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error('flock 没拿到锁');
}

function common(snippet: string, file: string) {
  return spawnSync('bash', ['-c', `source "${LAUNCH}/common.sh"; ${snippet}`, '_', file], {
    env: { ...process.env, ACTIWAVE_DIR: opt, ACTIWAVE_PATH_PREFIX: stubs }, encoding: 'utf8', timeout: 10_000,
  });
}
function status() {
  const r = spawnSync('bash', [join(LAUNCH, 'status.sh')], {
    env: { ...process.env, ACTIWAVE_DIR: opt, ACTIWAVE_PATH_PREFIX: stubs }, encoding: 'utf8', timeout: 10_000,
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

it('lock_held finds a held lock the way /proc/locks names it, without stat %Hd / %Ld', async () => {
  const lock = join(opt, 'launch-switch.lock');
  expect(common('lock_held "$1"; echo "rc=$?"', lock).stdout.trim()).toBe('rc=1');
  const key = await hold(lock);
  expect(common('lock_key "$1"', lock).stdout.trim()).toBe(key);
  expect(common('lock_held "$1"; echo "rc=$?"', lock).stdout.trim()).toBe('rc=0');
  expect(common('lock_held "$1"; echo "rc=$?"', join(opt, 'ci-deploy.lock')).stdout.trim()).toBe('rc=1');
  expect(common('lock_held "$1"; echo "rc=$?"', join(opt, 'missing.lock')).stdout.trim()).toBe('rc=1');
  // stat 读不出来:返回 2,调用方当成占着
  await stub('stat', 'exit 1');
  expect(common('lock_held "$1"; echo "rc=$?"', lock).stdout.trim()).toBe('rc=2');
});

it('precheck refuses while the switch lock is held, and when the lock cannot be read', async () => {
  await hold(join(opt, 'launch-switch.lock'));
  const run = () => spawnSync('bash', [join(LAUNCH, 'precheck.sh')], {
    env: { ...process.env, ACTIWAVE_DIR: opt, ACTIWAVE_PATH_PREFIX: stubs }, encoding: 'utf8', timeout: 10_000,
  });
  const held = run();
  expect(held.status).toBe(1);
  expect(held.stderr).toContain('上一次切换还在跑');
  holder?.kill('SIGKILL'); holder = undefined;
  await stub('stat', 'exit 1');
  const unknown = run();
  expect(unknown.status).toBe(1);
  expect(unknown.stderr).toContain('读不出切换锁的状态');
});

it('status names a held switch lock and then stays off the database', async () => {
  const free = status();
  expect(free.out).toContain('== 锁:没有部署或切换在进行');
  expect(free.out).toContain('数据库容器没在运行');
  await hold(join(opt, 'launch-switch.lock'));
  const busy = status();
  expect(busy.status).toBe(0);
  expect(busy.out).toContain('== 锁:有切换正在进行;');
  expect(busy.out).toContain('不连数据库');
  expect(busy.out).not.toContain('invalid number');
  holder?.kill('SIGKILL'); holder = undefined;
  await stub('stat', 'exit 1');
  const unknown = status();
  expect(unknown.out).toContain('切换锁读不出来(当成有切换在进行)');
  expect(unknown.out).toContain('不连数据库');
});

it('status indents every row and tells an old server apart from no answer', async () => {
  await stub('docker', [
    'case "$1" in ps) case "$*" in *service=postgres*) echo pg1;; esac; exit 0;; exec) ;; *) exit 0;; esac',
    'for a; do last=$a; done',
    'case "$last" in',
    '  *to_regclass*) echo t;;',
    "  *'count(*)'*) echo 2;;",
    "  *'from content_migrations'*) printf '%s\\n' 'a  完成于 x  已开放' 'b  完成于 y  已开放';;",
    "  *service_heartbeats*) printf '%s\\n' 'agent  (旧版本不写)  3 秒前' 'builder  (旧版本不写)  4 秒前';;",
    'esac',
  ].join('\n'));
  await stub('curl', `echo '{"ok":true,"service":"actiwave-server","schemaVersion":1}'`);
  const old = status();
  expect(old.out).toContain('   a  完成于 x  已开放\n   b  完成于 y  已开放\n');
  expect(old.out).toContain('   agent  (旧版本不写)  3 秒前\n   builder  (旧版本不写)  4 秒前\n');
  expect(old.out).toContain('== server:回答了,但不报开放状态(上线前的旧版本)');
  expect(old.out).not.toContain('结论');
  await stub('curl', 'exit 7');
  expect(status().out).toContain('== server:没有回答');
});
