import { mkdtemp, writeFile, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('启用备份但失败时阻断迁移/up/prune,不访问任何服务器', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'actiwave-deploy-test-'));
  try {
    await writeFile(join(dir, 'ssh'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$DEPLOY_PROBE_LOG"\ncase "$*" in *backup.sh*predeploy*) exit 9 ;; esac\n', { mode: 0o755 });
    await writeFile(join(dir, 'rsync'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    await writeFile(join(dir, 'gh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 }); // 通用壳下载(ADR-048)不访问网络
    const log = join(dir, 'commands.log');
    const result = spawnSync('bash', [resolve('../../scripts/deploy.sh'), '--server=test.invalid'], {
      env: { ...process.env, BACKUP_ENABLED: '1', PATH: `${dir}:${process.env.PATH}`, DEPLOY_PROBE_LOG: log }, encoding: 'utf8',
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

it.each([0,13])('备份关闭仍自动迁移;迁移退出%s决定是否升级服务(无网络)',async(migrationCode)=>{
  const dir=await mkdtemp(join(tmpdir(),'actiwave-deploy-no-backup-'));
  try{
    await writeFile(join(dir,'ssh'),'#!/bin/sh\nprintf "%s\\n" "$*" >> "$DEPLOY_PROBE_LOG"\ncase "$*" in\n *backup.sh*predeploy*) exec bash "$DEPLOY_BACKUP_SCRIPT" predeploy ;;\n *scripts/migrate.mjs*) exit "$DEPLOY_MIGRATION_CODE" ;;\nesac\nexit 0\n',{mode:0o755});
    for(const name of ['rsync','curl','gh'])await writeFile(join(dir,name),'#!/bin/sh\nexit 0\n',{mode:0o755});
    await writeFile(join(dir,'docker'),'#!/bin/sh\nprintf unexpected-docker >> "$DEPLOY_PROBE_LOG"\nexit 99\n',{mode:0o755});
    const log=join(dir,'commands.log');
    const testEnv:NodeJS.ProcessEnv={...process.env,PATH:`${dir}:${process.env.PATH}`,ACTIWAVE_DIR:dir,BACKUP_DIR:join(dir,'backups'),DEPLOY_PROBE_LOG:log,DEPLOY_BACKUP_SCRIPT:resolve('../../scripts/backup.sh'),DEPLOY_MIGRATION_CODE:String(migrationCode)};
    delete testEnv.BACKUP_ENABLED;
    const result=spawnSync('bash',[resolve('../../scripts/deploy.sh'),'--server=test.invalid'],{env:testEnv,encoding:'utf8',timeout:5000});
    expect(result.status).toBe(migrationCode);
    expect(result.stdout).toContain('备份已暂缓,按配置跳过');
    const commands=await readFile(log,'utf8');
    expect(commands).toContain('scripts/migrate.mjs');
    expect(commands).not.toContain('unexpected-docker');
    expect(commands.indexOf('backup.sh predeploy')).toBeLessThan(commands.indexOf('scripts/migrate.mjs'));
    if(migrationCode===0){
      expect(commands).toContain(' up -d');
      expect(commands.indexOf('scripts/migrate.mjs')).toBeLessThan(commands.indexOf(' up -d'));
      expect(commands).toContain('prune');
    }else{
      expect(commands).not.toContain(' up -d');
      expect(commands).not.toContain('prune');
    }
    await expect(access(join(dir,'backups'))).rejects.toThrow();
  }finally{await rm(dir,{recursive:true,force:true});}
});

it('本机发布对 SSH 和 rsync 使用指定端口', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'actiwave-deploy-port-'));
  try {
    const log = join(dir, 'commands.log');
    const mocks = {
      gh: 'exit 0',
      ssh: 'echo "ssh $*" >> "$DEPLOY_PROBE_LOG"',
      rsync: 'echo "rsync $RSYNC_RSH" >> "$DEPLOY_PROBE_LOG"; exit 17',
    };
    for (const [command, script] of Object.entries(mocks)) {
      await writeFile(join(dir, command), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    }
    const result = spawnSync('bash', [resolve('../../scripts/deploy.sh'), '--server=test.invalid', '--port=2222'], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, DEPLOY_PROBE_LOG: log },
      encoding: 'utf8',
    });
    expect(result.status).toBe(17);
    const commands = await readFile(log, 'utf8');
    expect(commands).toContain('ssh -p 2222 test.invalid');
    expect(commands).toContain('rsync ssh -p 2222');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
