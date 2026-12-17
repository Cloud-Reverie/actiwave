import { mkdir, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

/**
 * 手动部署 scripts/deploy.sh 的命令先后(ADR-079):用替身 ssh / rsync / gh 记下它要在服务器上执行的命令,不访问任何服务器。
 * 切换段本身(备份 → SQL 迁移 → seed → 重建容器,以及上线流程)在 launch-switch.integration.test.ts 里对着真实数据库测。
 */
async function runDeploy(args: string[], sshScript: string) {
  const dir = await mkdtemp(join(tmpdir(), 'actiwave-deploy-test-'));
  const log = join(dir, 'commands.log');
  await writeFile(join(dir, 'ssh'), `#!/bin/sh\nprintf "ssh %s\\n" "$*" >> "$DEPLOY_PROBE_LOG"\n${sshScript}\nexit 0\n`, { mode: 0o755 });
  await writeFile(join(dir, 'rsync'), '#!/bin/sh\nprintf "local-rsync %s %s\\n" "$RSYNC_RSH" "$*" >> "$DEPLOY_PROBE_LOG"\nexit 0\n', { mode: 0o755 });
  await writeFile(join(dir, 'gh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 }); // 通用壳下载(ADR-048)不访问网络
  await writeFile(join(dir, 'curl'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  try {
    const result = spawnSync('bash', [resolve('../../scripts/deploy.sh'), '--server=test.invalid', ...args], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, DEPLOY_PROBE_LOG: log }, encoding: 'utf8', timeout: 10_000,
    });
    const commands = (await readFile(log, 'utf8').catch(() => '')).trim().split('\n');
    return { status: result.status, commands, index: (needle: string) => commands.findIndex((c) => c.includes(needle)) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

it('先上传到暂存目录,开头的检查通过后才同步进源码目录;切换段在构建之后,失败就不装 nginx、不清镜像', async () => {
  const r = await runDeploy([], 'case "$*" in *switch.sh*--manual*) exit 9 ;; esac');
  expect(r.status).toBe(9);
  const upload = r.index('local-rsync');
  const check = r.index('scripts/launch/precheck.sh --manual');
  const sync = r.index('/opt/actiwave/manual-release/src/ /opt/actiwave/src/');
  const build = r.index(' build');
  const sw = r.index('bash scripts/launch/switch.sh --manual');
  expect(r.commands[upload]).toContain('/opt/actiwave/manual-release/src/');
  expect(upload).toBeLessThan(check);
  expect(check).toBeLessThan(sync);
  expect(sync).toBeLessThan(build);
  expect(build).toBeLessThan(sw);
  expect(r.commands.join('\n')).not.toContain('nginx');
  expect(r.commands.join('\n')).not.toContain('prune');
  expect(r.commands.join('\n')).not.toContain('scripts/migrate.mjs');
});

it('开头的检查没过:不同步进源码目录、不构建、不切换', async () => {
  const r = await runDeploy([], 'case "$*" in *precheck.sh*) exit 1 ;; esac');
  expect(r.status).toBe(1);
  expect(r.index('/opt/actiwave/src/')).toBe(-1);
  expect(r.index(' build')).toBe(-1);
  expect(r.index('switch.sh')).toBe(-1);
});

it('切换段成功后才装 nginx 和部署命令,最后验证、清悬空镜像', async () => {
  const r = await runDeploy([], '');
  expect(r.status).toBe(0);
  expect(r.index('switch.sh --manual')).toBeLessThan(r.index('nginx-actiwave.conf'));
  expect(r.index('nginx-actiwave.conf')).toBeLessThan(r.index('install-deploy-commands.sh'));
  expect(r.index('install-deploy-commands.sh')).toBeLessThan(r.index('prune'));
});

it('首次部署:确认数据库卷不存在,不跑检查脚本;迁移带 --content(SQL 迁移 + 内容迁移并开放)', async () => {
  const r = await runDeploy(['--initial-deployment'], '');
  expect(r.status).toBe(0);
  expect(r.index('precheck.sh')).toBe(-1);
  expect(r.index('actiwave-prod_pgdata')).toBeLessThan(r.index('/opt/actiwave/manual-release/src/ /opt/actiwave/src/'));
  expect(r.commands[r.index('scripts/migrate.mjs')]).toContain('scripts/migrate.mjs --content');
  expect(r.index('switch.sh')).toBe(-1);
});

it('本机发布对 SSH 和 rsync 使用指定端口', async () => {
  const r = await runDeploy(['--port=2222'], '');
  expect(r.commands.join('\n')).toContain('ssh -p 2222 test.invalid');
  expect(r.commands[r.index('local-rsync')]).toContain('local-rsync ssh -p 2222');
});

/** 装在服务器上的两条命令:查状态排在最前面,不拿锁;只认固定的词(ADR-079) */
async function withOpt(fn: (opt: string, run: (script: string, args: string[]) => { status: number | null; out: string }) => Promise<void>) {
  const opt = await mkdtemp(join(tmpdir(), 'actiwave-commands-'));
  const run = (script: string, args: string[]) => {
    const r = spawnSync('bash', [resolve(`../../scripts/${script}`), ...args], {
      env: { ...process.env, ACTIWAVE_DIR: opt, ACTIWAVE_INCOMING: join(opt, 'incoming') }, encoding: 'utf8', timeout: 10_000,
    });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  try { await fn(opt, run); } finally { await rm(opt, { recursive: true, force: true }); }
}

it('部署脚本的 status:部署锁被占着也照答;参数多一个或差一个字都按提交号处理', async () => {
  await withOpt(async (opt, run) => {
    // 拿着部署锁的同时查状态
    const holder = spawnSync('flock', ['-n', join(opt, 'ci-deploy.lock'), 'bash', resolve('../../scripts/deploy-images.sh'), 'status'], {
      env: { ...process.env, ACTIWAVE_DIR: opt }, encoding: 'utf8', timeout: 10_000,
    });
    expect(holder.stdout).toContain('没有进行中的上线');
    expect(holder.status).toBe(0);
    expect(run('deploy-images.sh', ['status', 'x']).status).toBe(2);
    expect(run('deploy-images.sh', ['Status']).status).toBe(2);
    // 重装后(安装脚本建好空目录)、清理后,以及只剩复制到一半的临时目录:都算没有记录
    await mkdir(join(opt, 'launches'));
    for (const script of ['deploy-images.sh', 'actiwave-launch.sh']) {
      const empty = run(script, ['status']);
      expect(empty.out).toContain('没有进行中的上线');
      expect(empty.status).toBe(0);
    }
    await mkdir(join(opt, 'launches/.tmp-20261220T010203Z-bbbbbbb.x1'));
    for (const script of ['deploy-images.sh', 'actiwave-launch.sh']) {
      const temp = run(script, ['status']);
      expect(temp.out).toContain('没有进行中的上线');
      expect(temp.status).toBe(0);
    }
    expect(run('actiwave-launch.sh', ['recover']).status).toBe(4);
    await mkdir(join(opt, 'launches/20261220T010203Z-bbbbbbb/src'), { recursive: true });
    const missing = run('deploy-images.sh', ['status']);
    expect(missing.status).toBe(5);
    expect(missing.out).toContain('没有状态脚本');
  });
});

it('actiwave-launch 只认四个动作词;没有上线记录时只有 status 能答', async () => {
  await withOpt(async (_opt, run) => {
    expect(run('actiwave-launch.sh', ['../../etc/passwd']).status).toBe(2);
    expect(run('actiwave-launch.sh', []).status).toBe(2);
    const status = run('actiwave-launch.sh', ['status']);
    expect(status.status).toBe(0);
    expect(status.out).toContain('没有进行中的上线');
    for (const word of ['recover', 'rollback', 'cleanup']) expect(run('actiwave-launch.sh', [word]).status).toBe(4);
  });
});

/**
 * 在自己电脑上执行的重装脚本:只装 origin 上 integration/storyboard-rework 那一版;装完核对服务器上的指纹;
 * 两条查状态哪条没答上来都算失败。替身 ssh / scp 模拟服务器,不访问任何服务器。
 */
it('重装脚本:本地三份和 origin 上的分支不一样就拒绝;装完核对指纹;两条查状态有一条失败就失败', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'actiwave-reinstall-'));
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  try {
    const origin = join(dir, 'origin.git'), local = join(dir, 'local'), stub = join(dir, 'stub');
    git(dir, 'init', '-q', '--bare', origin);
    git(dir, 'init', '-q', local);
    await mkdir(join(local, 'scripts'));
    for (const f of ['deploy-images.sh', 'actiwave-launch.sh', 'install-deploy-commands.sh', 'reinstall-deploy-commands.sh']) {
      await writeFile(join(local, 'scripts', f), await readFile(resolve(`../../scripts/${f}`)), { mode: 0o755 });
    }
    git(local, 'checkout', '-q', '-b', 'integration/storyboard-rework');
    git(local, 'add', '.');
    git(local, 'commit', '-q', '-m', 'deploy commands');
    git(local, 'remote', 'add', 'origin', origin);
    git(local, 'push', '-q', 'origin', 'integration/storyboard-rework');

    // 替身服务器:scp 收到的文件放在 stub/server,装好的两份放在 stub/sbin(装的就是收到的那份)
    await mkdir(join(stub, 'server'), { recursive: true });
    await mkdir(join(stub, 'sbin'));
    await writeFile(join(stub, 'scp'), `#!/usr/bin/env bash
args=(); while (($#)); do case "$1" in -q) shift ;; -P) shift 2 ;; *) args+=("$1"); shift ;; esac; done
unset 'args[\${#args[@]}-1]'; cp "\${args[@]}" "$STUB/server/"
`, { mode: 0o755 });
    await writeFile(join(stub, 'ssh'), `#!/usr/bin/env bash
cmd="\${*: -1}"; echo "$cmd" >>"$STUB/ssh.log"
case "$cmd" in
  *mktemp*) echo /root/actiwave-deploy-commands.Ab12cd ;;
  *install-deploy-commands.sh*)
    cp "$STUB/server/deploy-images.sh" "$STUB/sbin/actiwave-deploy-images"; cp "$STUB/server/actiwave-launch.sh" "$STUB/sbin/actiwave-launch"
    [[ -n "\${STUB_TAMPER:-}" ]] && echo '# 改过' >>"$STUB/sbin/actiwave-launch"
    echo installed ;;
  *sha256sum*) cd "$STUB/sbin" && for f in actiwave-deploy-images actiwave-launch; do echo "$(sha256sum "$f" | cut -d' ' -f1)  /usr/local/sbin/$f"; done ;;
  *status*) bash -c "\${cmd//\\/usr\\/local\\/sbin\\//$STUB/fake-}" ;;
  *) echo "替身 ssh 不认识:$cmd" >&2; exit 9 ;;
esac
`, { mode: 0o755 });
    const fake = (name: string, rcVar: string) =>
      writeFile(join(stub, `fake-${name}`), `#!/usr/bin/env bash\necho "${name} $*: 没有进行中的上线"\nexit \${${rcVar}:-0}\n`, { mode: 0o755 });
    await fake('actiwave-deploy-images', 'STUB_DEPLOY_STATUS_RC');
    await fake('actiwave-launch', 'STUB_LAUNCH_STATUS_RC');
    const run = (extra: NodeJS.ProcessEnv = {}) => {
      const r = spawnSync('bash', [join(local, 'scripts/reinstall-deploy-commands.sh'), '--server=root@test.invalid', '--port=2222'], {
        env: { ...process.env, PATH: `${stub}:${process.env.PATH}`, STUB: stub, ...extra }, encoding: 'utf8', timeout: 20_000,
      });
      return { status: r.status, out: `${r.stdout}${r.stderr}` };
    };
    const head = git(local, 'rev-parse', '--short=7', 'HEAD');

    const ok = run();
    expect(ok.out).toContain(`要装的是 ${head}`);
    expect(ok.out).toContain('/usr/local/sbin/actiwave-launch 一致');
    expect(ok.out).toContain(`重装完成(${head})`);
    expect(ok.status).toBe(0);

    // 两条查状态,哪一条没答上来都算失败
    expect(run({ STUB_DEPLOY_STATUS_RC: '1' }).status).toBe(1);
    expect(run({ STUB_LAUNCH_STATUS_RC: '1' }).status).toBe(1);
    // 服务器上装好的和本地的不一样
    const tampered = run({ STUB_TAMPER: '1' });
    expect(tampered.out).toContain('和本地的 scripts/actiwave-launch.sh 不一样');
    expect(tampered.status).toBe(1);

    // 本地改过(没提交)或者落后于 origin:什么都不传
    await rm(join(stub, 'ssh.log'));
    await writeFile(join(local, 'scripts/deploy-images.sh'), '# 本地改过\n', { flag: 'a' });
    const dirty = run();
    expect(dirty.out).toContain('本地的 scripts/deploy-images.sh 和 origin 上的 integration/storyboard-rework');
    expect(dirty.status).toBe(1);
    git(local, 'commit', '-q', '-am', 'newer');
    git(local, 'push', '-q', 'origin', 'integration/storyboard-rework');
    git(local, 'reset', '-q', '--hard', 'HEAD~1');
    expect(run().status).toBe(1);
    expect(await readFile(join(stub, 'ssh.log'), 'utf8').catch(() => '')).toBe('');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
