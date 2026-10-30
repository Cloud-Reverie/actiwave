import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('部署备份失败时阻断迁移/up/prune,不访问任何服务器', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'actiwave-deploy-test-'));
  try {
    await writeFile(join(dir, 'ssh'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$DEPLOY_PROBE_LOG"\ncase "$*" in *backup.sh*predeploy*) exit 9 ;; esac\n', { mode: 0o755 });
    await writeFile(join(dir, 'rsync'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const log = join(dir, 'commands.log');
    const result = spawnSync('bash', [resolve('../../scripts/deploy.sh'), '--server=test.invalid'], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, DEPLOY_PROBE_LOG: log }, encoding: 'utf8',
    });
    expect(result.status).toBe(9);
    const commands = await readFile(log, 'utf8');
    expect(commands).toContain('backup.sh predeploy');
    expect(commands).not.toContain('scripts/migrate.mjs');
    expect(commands).not.toContain(' up -d');
    expect(commands).not.toContain('prune');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
