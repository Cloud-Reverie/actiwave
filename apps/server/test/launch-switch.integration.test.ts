/**
 * 上线切换脚本(ADR-079):装在服务器上的部署脚本、切换脚本、恢复、回滚、清理、查状态,对着真实的 PostgreSQL 跑各条路径。
 * docker、systemd-run、systemctl、curl 换成 test/fixtures/launch-stubs 下的替身:容器和镜像标签记在临时目录里,
 * docker exec … psql 转成对测试库的真实查询,compose run … node scripts/… 跑仓库里真实的迁移脚本(要先 build)。
 * 留底(整库复制)、两次改库名、断开连接、迁移事务都是真的;Docker、Compose、systemd、nginx 的行为不在这里验证,靠上线演练。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { testAdminUrl } from './database-safety';
import { PRE_LAUNCH_IDX, migrateUpTo, seedPreLaunch } from './pre-launch-db';

const REPO = join(import.meta.dirname, '../../..');
const STUBS = join(import.meta.dirname, 'fixtures/launch-stubs');
const SERVICES = ['server', 'web', 'agent', 'builder'] as const;
const OLD = 'aaaaaaa1111111111111111111111111111111111'.slice(0, 40);
const NEW = 'bbbbbbb2222222222222222222222222222222222'.slice(0, 40);
const NEXT = 'ccccccc3333333333333333333333333333333333'.slice(0, 40);
const MID = 'ddddddd4444444444444444444444444444444444'.slice(0, 40);

function whichSync(cmd: string): string | undefined {
  const r = spawnSync('bash', ['-c', `command -v ${cmd}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : undefined;
}
/** CI 里数据库在服务容器里,经真 docker exec 跑 psql;本机有 psql 就直接连 */
const pgMode = process.env.TEST_POSTGRES_CONTAINER && whichSync('docker') ? 'container' : whichSync('psql') ? 'url' : undefined;

interface World {
  root: string; opt: string; incoming: string; state: string; db: string; dbUrl: string;
  env: NodeJS.ProcessEnv;
  run(script: string, args?: string[], input?: string): { status: number | null; out: string };
  q<T = Record<string, unknown>>(sql: string): Promise<T[]>;
  dbExists(name: string): Promise<boolean>;
  images(): Promise<Record<string, string>>;
  containers(): Promise<Record<string, { image: string; running: boolean }>>;
  setLoad(commit: string, flavor: string): Promise<void>;
  record(): Promise<{ dir: string; fields: Record<string, string>; phase: string; marker: boolean }>;
}
const worlds: Array<() => Promise<void>> = [];
afterEach(async () => { while (worlds.length) await worlds.pop()!(); });

/** 编排文件只写脚本看的部分:项目名和 services 下的服务名(小秘书 worker 在 ADR-090 之后才有) */
async function tree(dir: string, flavor: 'old' | 'new', assistant = flavor === 'new') {
  await mkdir(join(dir, 'docker'), { recursive: true });
  await mkdir(join(dir, 'apps/toolbox'), { recursive: true });
  const services = ['server', 'web', 'agent', 'builder', ...(assistant ? ['assistant'] : []), 'toolbox'];
  await writeFile(join(dir, 'docker/docker-compose.prod.yml'), `name: actiwave-prod # ${flavor}\nservices:\n${services.map((x) => `  ${x}:\n    init: true\n`).join('')}`);
  await writeFile(join(dir, 'apps/toolbox/VERSION'), '1\n');
  await writeFile(join(dir, 'VERSION_MARK'), flavor);
  await mkdir(join(dir, 'scripts'), { recursive: true });
  await cp(join(REPO, 'scripts/backup.sh'), join(dir, 'scripts/backup.sh'));
  if (flavor === 'new') {
    await cp(join(REPO, 'scripts/launch'), join(dir, 'scripts/launch'), { recursive: true });
    await mkdir(join(dir, 'packages/db/src'), { recursive: true });
    await cp(join(REPO, 'packages/db/src/content-gate.ts'), join(dir, 'packages/db/src/content-gate.ts'));
  }
}

/** oldHasAssistant:上线前那一版已经有小秘书 worker(ADR-090 之后的上线) */
async function makeWorld(opts: { oldHasAssistant?: boolean } = {}): Promise<World> {
  const adminUrl = testAdminUrl(process.env.TEST_DATABASE_ADMIN_URL);
  const admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => {} });
  const db = `lt_${randomBytes(6).toString('hex')}`;
  await admin.unsafe(`create database ${db}`);
  const target = new URL(adminUrl); target.pathname = `/${db}`;
  const dbUrl = target.toString();
  const pg = postgres(dbUrl, { max: 1, onnotice: () => {} });
  await migrateUpTo(pg, PRE_LAUNCH_IDX);
  await seedPreLaunch(pg);
  await pg.end();

  const root = await mkdtemp(join(tmpdir(), 'aw-launch-'));
  const opt = join(root, 'opt'), incoming = join(root, 'incoming'), state = join(root, 'state');
  await mkdir(join(state, 'containers'), { recursive: true });
  await tree(join(opt, 'src'), 'old', opts.oldHasAssistant);
  await writeFile(join(opt, '.env'), '');
  await writeFile(join(opt, 'launch-switch.lock'), '');
  await mkdir(join(opt, 'launches')); // 安装脚本建好的空目录
  const running = join(opt, 'running', `20261201T000000Z-${OLD.slice(0, 7)}`);
  await tree(join(running, 'src'), 'old', opts.oldHasAssistant);
  await writeFile(join(running, 'COMMIT'), `${OLD}\n`);
  await writeFile(join(opt, 'running/current'), `${running}\n`);
  const lines: string[] = ['actiwave-toolbox:v1 sha256:toolbox', 'actiwave-toolbox:current sha256:toolbox'];
  for (const s of SERVICES) lines.push(`actiwave-prod-${s}:latest sha256:old-${s}`, `actiwave-prod-${s}:${OLD.slice(0, 7)} sha256:old-${s}`);
  await writeFile(join(state, 'images'), `${lines.join('\n')}\n`);
  for (const s of SERVICES) await writeFile(join(state, 'containers', s), `c-old-${s} sha256:old-${s} true\n`);
  await writeFile(join(state, 'containers/toolbox'), 'c-toolbox sha256:toolbox true\n');
  if (opts.oldHasAssistant) await writeFile(join(state, 'containers/assistant'), 'c-old-assistant sha256:old-server true\n');

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${STUBS}:${process.env.PATH}`, ACTIWAVE_PATH_PREFIX: STUBS,
    ACTIWAVE_DIR: opt, ACTIWAVE_INCOMING: incoming, ACTIWAVE_DB_NAME: db,
    ACTIWAVE_LIMIT_IN_FLIGHT: '5', ACTIWAVE_LIMIT_SERVER: '4', ACTIWAVE_LIMIT_WORKERS: '4', ACTIWAVE_LIMIT_OPENED: '4',
    ACTIWAVE_POLL_SEC: '0.2', ACTIWAVE_LAUNCH_MIN_FREE_BYTES: '1',
    STUB_STATE: state, STUB_DB: db, STUB_DB_ALIAS_ACTIWAVE: db, STUB_DATABASE_URL: dbUrl, STUB_REPO: REPO, STUB_NODE: process.execPath,
  };
  delete env.BACKUP_ENABLED;
  if (pgMode === 'container') {
    Object.assign(env, { STUB_PG_CONTAINER: process.env.TEST_POSTGRES_CONTAINER, STUB_REAL_DOCKER: whichSync('docker'), STUB_PG_USER: adminUrl.username });
  } else {
    const prefix = new URL(adminUrl); prefix.pathname = '/';
    env.STUB_PG_URL_PREFIX = prefix.toString();
  }

  const q = async <T,>(sql: string): Promise<T[]> => {
    const c = postgres(dbUrl, { max: 1, onnotice: () => {} });
    try { return (await c.unsafe(sql)) as unknown as T[]; } finally { await c.end(); }
  };
  const world: World = {
    root, opt, incoming, state, db, dbUrl, env, q,
    run(script, args = [], input) {
      const r = spawnSync('bash', [script, ...args], { env, input: input ?? '', encoding: 'utf8', timeout: 180_000 });
      return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
    },
    async dbExists(name) {
      return (await admin`select 1 from pg_database where datname = ${name}`).length === 1;
    },
    async images() {
      return Object.fromEntries((await readFile(join(state, 'images'), 'utf8')).trim().split('\n').map((l) => l.split(' ') as [string, string]));
    },
    async containers() {
      const out: Record<string, { image: string; running: boolean }> = {};
      for (const s of await readdir(join(state, 'containers'))) {
        const [, image, r] = (await readFile(join(state, 'containers', s), 'utf8')).trim().split(' ');
        out[s] = { image: image!, running: r === 'true' };
      }
      return out;
    },
    async setLoad(commit, flavor) {
      await rm(incoming, { recursive: true, force: true });
      await tree(join(incoming, 'src'), 'new', !flavor.startsWith('old'));
      await writeFile(join(incoming, 'src/VERSION_MARK'), flavor);
      execFileSync('bash', ['-c', `echo images | gzip > ${join(incoming, 'images.tar.gz')}`]);
      const lines = SERVICES.flatMap((s) => [`actiwave-prod-${s}:latest sha256:${flavor}-${s}`, `actiwave-prod-${s}:${commit.slice(0, 7)} sha256:${flavor}-${s}`]);
      await writeFile(join(state, 'load'), `${lines.join('\n')}\n`);
    },
    async record() {
      const names = (await readdir(join(opt, 'launches'))).filter((n) => /^\d{8}T\d{6}Z/.test(n)).sort();
      const dir = join(opt, 'launches', names.at(-1)!);
      const fields = Object.fromEntries((await readFile(join(dir, 'record'), 'utf8')).trim().split('\n').map((l) => {
        const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)];
      }));
      return { dir, fields, phase: (await readFile(join(dir, 'phase'), 'utf8')).trim(), marker: existsSync(join(dir, 'switch-unfinished')) };
    },
  };
  worlds.push(async () => {
    const left = await admin`select datname from pg_database where datname like ${`${db}%`}`;
    for (const { datname } of left) await admin.unsafe(`drop database if exists ${datname} with (force)`);
    await admin.end();
    await rm(root, { recursive: true, force: true });
  });
  return world;
}

const DEPLOY = join(REPO, 'scripts/deploy-images.sh');
const LAUNCH = join(REPO, 'scripts/actiwave-launch.sh');
const gate = async (w: World) => w.q<{ id: string; opened: boolean }>(
  `select id, opened_at is not null as opened from content_migrations order by id`);
const shotsColumn = async (w: World) =>
  (await w.q<{ c: string }>(`select column_name as c from information_schema.columns where table_name = 'c_shots' and column_name in ('doc', 'content')`))[0]?.c;
const mark = (w: World) => readFile(join(w.opt, 'src/VERSION_MARK'), 'utf8');

describe.runIf(pgMode)('上线切换脚本(ADR-079)', () => {
  it('Deploy 上线成功:停服、留底、迁移、确认后开放;查状态;回滚换回留底库;回滚后清理拒绝动手', async () => {
    const w = await makeWorld();
    await w.setLoad(NEW, 'new');
    const r = w.run(DEPLOY, [NEW]);
    expect(r.out).toContain('上线完成');
    expect(r.out).toContain('部署前备份(launch)');
    expect(r.status).toBe(0);

    expect(await gate(w)).toEqual([{ id: '2026-12-billing-layers', opened: true }, { id: '2026-12-storyboard-rework', opened: true }]);
    expect(await shotsColumn(w)).toBe('content');
    const rec = await w.record();
    expect(rec.phase).toBe('done');
    expect(rec.marker).toBe(false);
    expect(await w.dbExists(rec.fields.keep_db!)).toBe(true);
    expect(rec.fields.previous_commit).toBe(OLD);
    const containers = await w.containers();
    for (const s of SERVICES) expect(containers[s]).toEqual({ image: `sha256:new-${s}`, running: true });
    expect(containers.assistant).toEqual({ image: 'sha256:new-server', running: true });
    expect(containers.toolbox).toEqual({ image: 'sha256:toolbox', running: true });
    const images = await w.images();
    for (const s of SERVICES) {
      expect(images[`actiwave-prelaunch/${s}:${rec.fields.name}`]).toBe(`sha256:old-${s}`);
      expect(images[`actiwave-rollback/${s}:previous`]).toBeUndefined();
    }
    const pointer = (await readFile(join(w.opt, 'running/current'), 'utf8')).trim();
    expect((await readFile(join(pointer, 'COMMIT'), 'utf8')).trim()).toBe(NEW);
    expect((await readFile(join(w.opt, 'RELEASE_COMMIT'), 'utf8')).trim()).toBe(NEW);
    expect(await readFile(join(rec.dir, 'previous/src/VERSION_MARK'), 'utf8')).toBe('old');
    // 先停 server 和小秘书 worker、再停 agent 和导出服务,迁移之后才启动新服务
    const compose = (await readFile(join(w.state, 'compose.log'), 'utf8')).trim().split('\n');
    const at = (re: RegExp) => compose.findIndex((l) => re.test(l));
    expect(at(/^compose stop .* server assistant$/)).toBeGreaterThan(-1);
    const lastWait = compose.map((l, i) => (/wait-in-flight/.test(l) ? i : -1)).filter((i) => i >= 0).at(-1)!;
    expect(at(/^compose stop .* server assistant$/)).toBeLessThan(lastWait);
    expect(lastWait).toBeLessThan(at(/^compose stop .* agent builder$/));
    expect(at(/^compose stop .* agent builder$/)).toBeLessThan(at(/content-migrate\.mjs run$/));
    expect(at(/content-migrate\.mjs run$/)).toBeLessThan(at(/^compose up .* server web$/));
    expect(at(/^compose up .* server web$/)).toBeLessThan(at(/^compose up .* agent builder assistant$/));
    expect(at(/^compose up .* agent builder assistant$/)).toBeLessThan(at(/content-migrate\.mjs open$/));
    // 停服之后的 compose 都从这次上线的副本执行
    const afterStop = compose.slice(at(/^compose stop .* server assistant$/));
    expect(afterStop.every((l) => l.includes(join(rec.dir, 'src')))).toBe(true);

    const status = w.run(DEPLOY, ['status']);
    expect(status.status).toBe(0);
    expect(status.out).toContain(`用的是上线记录 ${rec.fields.name}`);
    expect(status.out).toContain('已开放,四个服务都在接活');
    expect(status.out).not.toContain(w.dbUrl);

    const rollback = w.run(LAUNCH, ['rollback'], 'rollback\n');
    expect(rollback.out).toContain('完成:已回滚');
    expect(rollback.status).toBe(0);
    const after = await w.record();
    expect(after.fields.swapped_outcome).toBe('rollback');
    expect(await w.dbExists(after.fields.swapped_db!)).toBe(true);
    expect(await w.dbExists(after.fields.keep_db!)).toBe(false);
    expect(await gate(w)).toEqual([]);
    expect(await shotsColumn(w)).toBe('doc');
    for (const s of SERVICES) expect((await w.containers())[s]).toEqual({ image: `sha256:old-${s}`, running: true });
    // 上线前那一版没有小秘书 worker:回滚时停掉,不再起来
    expect((await w.containers()).assistant).toEqual({ image: 'sha256:new-server', running: false });
    expect(await mark(w)).toBe('old');
    expect((await readFile(join(w.opt, 'running/current'), 'utf8')).trim()).toBe(join(after.dir, 'previous'));

    const cleanup = w.run(LAUNCH, ['cleanup'], 'cleanup\n');
    expect(cleanup.status).toBe(1);
    expect(cleanup.out).toContain('「正在运行的这一版」指向上线记录里面');
  }, 180_000);

  it.each([false, true])('迁移任务没通过:旧服务原样回来,库没动,留底库删掉,镜像标签和源码目录换回上线前(上线前已有小秘书 worker:%s)', async (oldHasAssistant) => {
    const w = await makeWorld({ oldHasAssistant });
    await w.setLoad(NEW, 'new');
    await mkdir(join(w.state, 'fail'), { recursive: true });
    await writeFile(join(w.state, 'fail/run-run'), '');
    const r = w.run(DEPLOY, [NEW]);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('库没有动过,旧服务已恢复');
    const rec = await w.record();
    expect(rec.phase).toBe('restored-old');
    expect(rec.marker).toBe(false);
    expect(await w.dbExists(rec.fields.keep_db!)).toBe(false);
    expect(await gate(w)).toEqual([]);
    expect(await shotsColumn(w)).toBe('doc');
    const images = await w.images();
    for (const s of SERVICES) {
      expect(images[`actiwave-prod-${s}:latest`]).toBe(`sha256:old-${s}`);
      expect((await w.containers())[s]).toEqual({ image: `sha256:old-${s}`, running: true });
    }
    // 小秘书 worker 和 server 一起停;上线前那一版有它才按那一版起回来
    const compose = (await readFile(join(w.state, 'compose.log'), 'utf8')).trim().split('\n');
    expect(compose.some((l) => /^compose stop .* server assistant$/.test(l))).toBe(true);
    if (oldHasAssistant) {
      expect((await w.containers()).assistant).toEqual({ image: 'sha256:old-server', running: true });
      expect(compose.some((l) => /^compose up .*previous\/src -d --no-build --no-deps server web agent builder assistant$/.test(l))).toBe(true);
    } else {
      expect((await w.containers()).assistant).toBeUndefined();
      expect(compose.some((l) => /^compose up .*previous\/src -d --no-build --no-deps server web agent builder$/.test(l))).toBe(true);
    }
    expect(await mark(w)).toBe('old');
  }, 180_000);

  it('迁移提交之后新 server 没通过健康检查:自动换回留底库和上线前的版本,被换下的库留着', async () => {
    const w = await makeWorld();
    await w.setLoad(NEW, 'new');
    await mkdir(join(w.state, 'fail'), { recursive: true });
    await writeFile(join(w.state, 'fail/server-unhealthy'), '');
    const r = w.run(DEPLOY, [NEW]);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('已自动换回');
    const rec = await w.record();
    expect(rec.phase).toBe('swapped-back');
    expect(rec.marker).toBe(false);
    expect(rec.fields.swapped_outcome).toBe('before-open');
    expect(await gate(w)).toEqual([]);
    expect(await shotsColumn(w)).toBe('doc');
    const swapped = postgres(w.dbUrl.replace(`/${w.db}`, `/${rec.fields.swapped_db}`), { max: 1 });
    try {
      expect(await swapped`select id, opened_at from content_migrations order by id`).toEqual([{ id: '2026-12-billing-layers', opened_at: null }, { id: '2026-12-storyboard-rework', opened_at: null }]);
    } finally { await swapped.end(); }
    for (const s of SERVICES) expect((await w.containers())[s]).toEqual({ image: `sha256:old-${s}`, running: true });
    expect(await mark(w)).toBe('old');
  }, 180_000);

  it('停服之前试转没过:一个服务都没停,记录收场,退出时恢复镜像标签和源码目录', async () => {
    const w = await makeWorld();
    await w.setLoad(NEW, 'new');
    await mkdir(join(w.state, 'fail'), { recursive: true });
    await writeFile(join(w.state, 'fail/run-dry-run'), '');
    const r = w.run(DEPLOY, [NEW]);
    expect(r.status).not.toBe(0);
    expect(existsSync(join(w.opt, 'launches')) ? (await readdir(join(w.opt, 'launches'))).length : 0).toBe(0);
    for (const s of SERVICES) {
      expect((await w.containers())[s]).toEqual({ image: `sha256:old-${s}`, running: true });
      expect((await w.images())[`actiwave-prod-${s}:latest`]).toBe(`sha256:old-${s}`);
    }
    expect(await mark(w)).toBe('old');
    expect(await readFile(join(w.opt, 'deploy-restore.log'), 'utf8')).toContain('源码目录已恢复成');
  }, 180_000);

  it('开头的检查:没有收场的记号且库没开放、库里有不认识的迁移、旧版本兜底遇到完成记录,都在同步之前拒绝', async () => {
    const w = await makeWorld();
    await w.setLoad(NEW, 'new');
    await mkdir(join(w.opt, 'launches/20261210T000000Z-bbbbbbb'), { recursive: true });
    await writeFile(join(w.opt, 'launches/20261210T000000Z-bbbbbbb/switch-unfinished'), '');
    let r = w.run(DEPLOY, [NEW]);
    expect(r.status).toBe(6);
    expect(r.out).toContain('切换没有收场');
    expect(await mark(w)).toBe('old');
    await rm(join(w.opt, 'launches/20261210T000000Z-bbbbbbb'), { recursive: true });

    await w.q(`create table content_migrations (id text primary key, completed_at timestamptz not null default now(), opened_at timestamptz)`);
    await w.q(`insert into content_migrations (id, opened_at) values ('2027-01-something-newer', now())`);
    r = w.run(DEPLOY, [NEW]);
    expect(r.status).toBe(6);
    expect(r.out).toContain('不认识的已完成内容迁移');

    await w.setLoad(NEW, 'old');
    await rm(join(w.incoming, 'src/scripts/launch'), { recursive: true });
    r = w.run(DEPLOY, [NEW]);
    expect(r.status).toBe(6);
    expect(r.out).toContain('首批上线之前的旧版本');
    expect(await mark(w)).toBe('old');

    await w.q(`delete from content_migrations`);
    await mkdir(join(w.state, 'fail'), { recursive: true });
    await writeFile(join(w.state, 'fail/pg-down'), '');
    r = w.run(DEPLOY, [NEW]);
    expect(r.status).toBe(6);
    expect(r.out).toContain('先把数据库恢复再重试');
    expect(await mark(w)).toBe('old');
  }, 180_000);

  it('切换在迁移提交后被强行杀掉:记号留着,再 Deploy 被拒;recover 默认换回,选继续确认并开放就开放', async () => {
    for (const choice of ['default', 'open'] as const) {
      const w = await makeWorld();
      await w.setLoad(NEW, 'new');
      // 替身在迁移提交后把切换进程强行杀掉
      const stub = join(w.root, 'kill-stub');
      await mkdir(stub);
      await writeFile(join(stub, 'docker'), `#!/usr/bin/env bash\n"${STUBS}/docker" "$@"; rc=$?\nif [[ "$*" == *"content-migrate.mjs run"* && $rc == 0 ]]; then kill -KILL $PPID; fi\nexit $rc\n`);
      await chmod(join(stub, 'docker'), 0o755);
      w.env.ACTIWAVE_PATH_PREFIX = `${stub}:${STUBS}`;
      w.env.PATH = `${stub}:${w.env.PATH}`;
      const r = w.run(DEPLOY, [NEW]);
      expect(r.status).toBe(7);
      expect(r.out).toContain('没有写下结果');
      let rec = await w.record();
      expect(rec.marker).toBe(true);
      expect(await gate(w)).toEqual([{ id: '2026-12-billing-layers', opened: false }, { id: '2026-12-storyboard-rework', opened: false }]);
      w.env.ACTIWAVE_PATH_PREFIX = STUBS;
      w.env.PATH = `${STUBS}:${process.env.PATH}`;
      const again = w.run(DEPLOY, [NEW]);
      expect(again.status).toBe(6);

      const recover = w.run(LAUNCH, choice === 'open' ? ['recover', '--confirm-and-open'] : ['recover']);
      rec = await w.record();
      expect(rec.marker).toBe(false);
      if (choice === 'default') {
        expect(recover.out).toContain('完成:已换回');
        expect(await gate(w)).toEqual([]);
        for (const s of SERVICES) expect((await w.containers())[s]).toEqual({ image: `sha256:old-${s}`, running: true });
      } else {
        expect(recover.status).toBe(0);
        expect(await gate(w)).toEqual([{ id: '2026-12-billing-layers', opened: true }, { id: '2026-12-storyboard-rework', opened: true }]);
        for (const s of SERVICES) expect((await w.containers())[s]).toEqual({ image: `sha256:new-${s}`, running: true });
        expect((await w.containers()).assistant).toEqual({ image: 'sha256:new-server', running: true });
        expect(rec.phase).toBe('done');
      }
      await worlds.pop()!();
    }
  }, 360_000);

  it('重装之后、上线之前的平常 Deploy(源码里还没有切换脚本):兜底检查放行、走老流程、存下「正在运行的这一版」,接着上线能过停服前的核对', async () => {
    const w = await makeWorld();
    // 刚重装完:服务器上还没有「正在运行的这一版」
    await rm(join(w.opt, 'running'), { recursive: true });
    await w.setLoad(MID, 'old2');
    await rm(join(w.incoming, 'src/scripts/launch'), { recursive: true });
    const r = w.run(DEPLOY, [MID]);
    expect(r.out).toContain('兜底检查通过');
    expect(r.out).toContain('源站 80 OK(deep)');
    expect(r.status).toBe(0);
    for (const s of SERVICES) expect((await w.containers())[s]).toEqual({ image: `sha256:old2-${s}`, running: true });
    expect((await w.containers()).assistant).toBeUndefined();
    const pointer = (await readFile(join(w.opt, 'running/current'), 'utf8')).trim();
    expect((await readFile(join(pointer, 'COMMIT'), 'utf8')).trim()).toBe(MID);
    expect(existsSync(join(pointer, 'src/docker/docker-compose.prod.yml'))).toBe(true);
    expect((await readFile(join(w.opt, 'RELEASE_COMMIT'), 'utf8')).trim()).toBe(MID);
    expect(existsSync(join(w.opt, 'deploy-restore-pending'))).toBe(false);
    expect(await readdir(join(w.opt, 'launches'))).toEqual([]);
    expect(await gate(w).catch(() => 'no table')).toBe('no table');

    await w.setLoad(NEW, 'new');
    const launch = w.run(DEPLOY, [NEW]);
    expect(launch.out).toContain('上线完成');
    expect(launch.status).toBe(0);
    const rec = await w.record();
    expect(rec.fields.previous_commit).toBe(MID);
    expect(await gate(w)).toEqual([{ id: '2026-12-billing-layers', opened: true }, { id: '2026-12-storyboard-rework', opened: true }]);
  }, 240_000);

  it('上线之后平常的 Deploy 不建记录;观察期后清理删留底库、上线标签和记录', async () => {
    const w = await makeWorld();
    await w.setLoad(NEW, 'new');
    expect(w.run(DEPLOY, [NEW]).status).toBe(0);
    const rec = await w.record();

    await w.setLoad(NEXT, 'new2');
    const r = w.run(DEPLOY, [NEXT]);
    expect(r.out).toContain('源站 80 OK');
    expect(r.out).toContain('部署前备份(predeploy)');
    expect(r.out).toContain('备份已暂缓,按配置跳过');
    expect(r.status).toBe(0);
    expect((await readdir(join(w.opt, 'launches'))).filter((n) => !n.startsWith('.'))).toHaveLength(1);
    const pointer = (await readFile(join(w.opt, 'running/current'), 'utf8')).trim();
    expect((await readFile(join(pointer, 'COMMIT'), 'utf8')).trim()).toBe(NEXT);
    for (const s of SERVICES) expect((await w.containers())[s]).toEqual({ image: `sha256:new2-${s}`, running: true });
    expect((await w.containers()).assistant).toEqual({ image: 'sha256:new2-server', running: true });

    expect(w.run(LAUNCH, ['cleanup'], 'no\n').status).toBe(1);
    expect(await w.dbExists(rec.fields.keep_db!)).toBe(true);
    const cleanup = w.run(LAUNCH, ['cleanup'], 'cleanup\n');
    expect(cleanup.out).toContain('清理完成');
    expect(cleanup.status).toBe(0);
    expect(await w.dbExists(rec.fields.keep_db!)).toBe(false);
    expect(existsSync(rec.dir)).toBe(false);
    const images = await w.images();
    for (const s of SERVICES) expect(images[`actiwave-prelaunch/${s}:${rec.fields.name}`]).toBeUndefined();
    expect(w.run(LAUNCH, ['recover']).status).toBe(4);
  }, 240_000);
});
