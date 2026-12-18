import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

/**
 * 上线演练的改名(scripts/drill/make-release.sh,ADR-079「上线演练」):演练栈和生产在同一台服务器上并排跑,
 * 编排项目、目录、端口、镜像标签、系统任务名、两条命令名都要换成演练自己的,任何一处漏改都会碰到生产。
 * 这里对着仓库里的这一版跑一遍,看改出来的副本里一个生产的名字都不剩、容器内部的地址没被改、仓库里的原件不动。
 */
const ROOT = resolve('../..');
const FILES = ['docker/docker-compose.prod.yml', 'scripts/backup.sh', 'scripts/deploy-images.sh', 'scripts/actiwave-launch.sh', 'scripts/install-deploy-commands.sh'];

async function withCopy(fn: (dir: string, run: () => { status: number | null; out: string }) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'actiwave-drill-release-'));
  try {
    await cp(join(ROOT, 'docker'), join(dir, 'docker'), { recursive: true });
    await cp(join(ROOT, 'scripts'), join(dir, 'scripts'), { recursive: true });
    const run = () => {
      const r = spawnSync('bash', [join(ROOT, 'scripts/drill/make-release.sh'), dir], { encoding: 'utf8', timeout: 20_000 });
      return { status: r.status, out: `${r.stdout}${r.stderr}` };
    };
    await fn(dir, run);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function launchScripts(dir: string) {
  return (await readdir(join(dir, 'scripts/launch'))).filter((f) => f.endsWith('.sh')).map((f) => `scripts/launch/${f}`);
}

it('改出来的副本里不剩生产的名字;容器内部的健康检查地址不动;可以重复执行', async () => {
  const originals = await Promise.all(FILES.map((f) => readFile(join(ROOT, f), 'utf8')));
  await withCopy(async (dir, run) => {
    const first = run();
    expect(first.out).toContain('已改成演练栈用的版本');
    expect(first.status).toBe(0);
    const files = [...FILES, ...(await launchScripts(dir))];
    for (const f of files) {
      const text = await readFile(join(dir, f), 'utf8');
      expect(text, f).not.toMatch(/actiwave-prod|\/home\/deploy|actiwave-(rollback|prelaunch)\/|actiwave-toolbox|actiwave-switch-|\/usr\/local\/sbin\/actiwave-(deploy-images|launch)|docker image prune/);
      expect(text, f).not.toMatch(/\/opt\/actiwave([^A-Za-z0-9_-]|$)/m);
    }
    const compose = await readFile(join(dir, 'docker/docker-compose.prod.yml'), 'utf8');
    expect(compose).toMatch(/^name: actiwave-drill$/m);
    expect(compose).toContain('"127.0.0.1:13001:3001"');
    expect(compose).toContain('"127.0.0.1:13002:3002"');
    expect(compose).toContain("fetch('http://127.0.0.1:3001/api/health')"); // 容器里的健康检查照旧
    expect(compose).toContain('/opt/actiwave-drill/backups:/backups:ro');
    expect(compose).toContain('image: actiwave-drill-toolbox:current');
    const common = await readFile(join(dir, 'scripts/launch/common.sh'), 'utf8');
    expect(common).toContain('COMPOSE_PROJECT="actiwave-drill"');
    expect(common).toContain('MIGRATION_CONTAINER="actiwave-drill-content-migration"');
    expect(common).toContain("printf 'actiwave-drill-%s:latest\\n'");
    const steps = await readFile(join(dir, 'scripts/launch/steps.sh'), 'utf8');
    expect(steps).toContain('http://127.0.0.1:13001/api/health/deep');
    expect(steps).toContain('http://127.0.0.1:18080/api/health');
    expect(steps).toContain('actiwave-drill-rollback/$svc:previous');
    const switchSh = await readFile(join(dir, 'scripts/launch/switch.sh'), 'utf8');
    expect(switchSh).toContain('UNIT="actiwave-drill-switch-$NAME"');
    expect(switchSh).toContain('"actiwave-drill-prelaunch/$svc:$NAME"');
    const deploy = await readFile(join(dir, 'scripts/deploy-images.sh'), 'utf8');
    expect(deploy).toContain('INCOMING="${ACTIWAVE_INCOMING:-/opt/actiwave-drill/incoming}"');
    expect(deploy).toContain('PROJECT=actiwave-drill');
    expect(deploy).toContain(': drill: no image prune on the shared Docker host');
    const install = await readFile(join(dir, 'scripts/install-deploy-commands.sh'), 'utf8');
    expect(install).toContain('REMOTE_DIR=/opt/actiwave-drill');
    expect(install).toContain('/usr/local/sbin/actiwave-drill-deploy-images');
    expect(install).toContain('/usr/local/sbin/actiwave-drill-launch');
    // 别的目录(/opt/actiwave-shell 这类)不动
    expect(await readFile(join(dir, 'scripts/install-apple-signing.sh'), 'utf8')).toBe(await readFile(join(ROOT, 'scripts/install-apple-signing.sh'), 'utf8'));
    const second = run();
    expect(second.status).toBe(0);
    expect(await readFile(join(dir, 'docker/docker-compose.prod.yml'), 'utf8')).toBe(compose);
  });
  // 仓库里的原件没被改
  for (const [i, f] of FILES.entries()) expect(await readFile(join(ROOT, f), 'utf8')).toBe(originals[i]);
});

it('改不干净就失败(自查兜底)', async () => {
  await withCopy(async (dir, run) => {
    // 改名规则没覆盖到的写法(别的端口)要被自查拦下来
    await writeFile(join(dir, 'scripts/launch/extra.sh'), '#!/usr/bin/env bash\ncurl http://127.0.0.1:3000/api/health\n');
    const r = run();
    expect(r.status).toBe(1);
    expect(r.out).toContain('演练改名没改干净');
    expect(r.out).toContain('scripts/launch/extra.sh');
  });
});

it('演练脚本本身语法正确', () => {
  for (const f of ['scripts/drill/drill.sh', 'scripts/drill/make-release.sh']) {
    expect(spawnSync('bash', ['-n', join(ROOT, f)]).status, f).toBe(0);
  }
});
