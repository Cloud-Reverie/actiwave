import { expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, chmod, rm, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';

// docker 替身:模拟备份协调器、pg_dump 和 rclone 容器,调用参数逐行记到 MOCK_LOG。
const FAKE_DOCKER=`#!${process.execPath}
const fs=require('node:fs'),path=require('node:path');const args=process.argv.slice(2);fs.appendFileSync(process.env.MOCK_LOG,JSON.stringify(args)+'\\n');
if(args.some(a=>a.startsWith('rclone/rclone:'))){if(args.includes('lsf'))process.stdout.write(process.env.MOCK_MODE==='rclone-foreign-target'?'someone-else.txt\\n':'');process.exit(0);}
if(args.includes('pg_dump')){if(process.env.MOCK_MODE==='dump-failed')process.exit(42);process.stdout.write('test-sql');process.exit(0);}
const action=args.indexOf('scripts/backup-runner.mjs');if(action<0)process.exit(2);
if(args[action+1]==='offsite')process.exit(0);
const id=args.find(a=>a.startsWith('BACKUP_RUN_ID=')).slice(14),root=process.env.MOCK_BACKUP,stage=path.join(root,'.partial',id);fs.mkdirSync(stage,{recursive:true});fs.writeFileSync(path.join(stage,'dump.snapshot'),'00000001-00000002-1');
const timer=setInterval(()=>{if(fs.existsSync(path.join(stage,'dump.failed')))process.exit(1);if(fs.existsSync(path.join(stage,'dump.complete'))){clearInterval(timer);fs.mkdirSync(path.join(root,'snapshots'),{recursive:true});fs.renameSync(stage,path.join(root,'snapshots',id));process.exit(0);}},10);
`;

it.each(['success','dump-failed','offsite-failed','rclone-success','rclone-foreign-target','rclone-and-ssh'])('备份生产包装脚本:%s(全部外部命令为本地替身)',async(mode)=>{
 const root=await mkdtemp(join(tmpdir(),'aw-backup-shell-')),bin=join(root,'bin'),backup=join(root,'backups'),log=join(root,'calls.log');
 try{
  await mkdir(bin);await mkdir(join(root,'src'),{recursive:true});await writeFile(join(root,'.env'),'TEST_FIXTURE=1');
  if(mode==='offsite-failed')await writeFile(join(root,'backup.env'),'BACKUP_SSH_HOST=test-host\nBACKUP_SSH_PATH=/dedicated/actiwave-backup\n');
  if(mode.startsWith('rclone')){await mkdir(join(root,'rclone'));await writeFile(join(root,'rclone','rclone.conf'),'[r2]\ntype = s3\n');await writeFile(join(root,'backup.env'),'BACKUP_RCLONE_REMOTE=r2:actiwave-backups/prod\n'+(mode==='rclone-and-ssh'?'BACKUP_SSH_HOST=test-host\nBACKUP_SSH_PATH=/dedicated/actiwave-backup\n':''));}
  await writeFile(join(bin,'docker'),FAKE_DOCKER);await chmod(join(bin,'docker'),0o755);
  for(const name of ['ssh','rsync']){await writeFile(join(bin,name),`#!/bin/sh\nprintf '%s\\n' '${name}' >> "$MOCK_LOG"\n${name==='rsync'?'exit 1':'exit 0'}\n`);await chmod(join(bin,name),0o755);}
  const child=spawn('bash',[resolve(import.meta.dirname,'../../../scripts/backup.sh'),'predeploy'],{env:{...process.env,PATH:`${bin}:${process.env.PATH}`,ACTIWAVE_DIR:root,BACKUP_DIR:backup,BACKUP_ENABLED:'1',MOCK_BACKUP:backup,MOCK_LOG:log,MOCK_MODE:mode},stdio:'ignore',timeout:10_000});
  const code=await new Promise<number|null>((done,fail)=>{child.once('error',fail);child.once('close',done);});
  expect(code===0).toBe(mode==='success'||mode==='rclone-success');const calls=await readFile(log,'utf8');
  expect(calls).toContain('pg_dump');expect(calls).toContain('--snapshot=00000001-00000002-1');
  if(mode==='success')expect(calls).toContain('unconfigured');
  if(mode==='dump-failed')expect(calls).not.toContain('"offsite"');
  if(mode==='rclone-success'){expect(calls).toContain('"rclone/rclone:1.76","touch","r2:actiwave-backups/prod/.actiwave-backup-target"');expect(calls).toContain('"sync"');expect(calls).toContain('"offsite","ok"');expect(calls).not.toContain('rsync');}
  if(mode==='rclone-foreign-target'){expect(calls).toContain('"lsf"');expect(calls).not.toContain('"touch"');expect(calls).not.toContain('"sync"');expect(calls).toContain('"failed"');}
  if(mode==='rclone-and-ssh'){expect(calls).not.toContain('rclone/rclone');expect(calls).not.toContain('rsync');expect(calls).toContain('"failed"');}
  if(mode==='offsite-failed'){expect(calls).toContain('rsync');expect(calls).toContain('"failed"');}
 }finally{await rm(root,{recursive:true,force:true});}
});

it.each(['daily','weekly','predeploy'])('备份默认暂缓:%s不创建备份或执行外部命令',async(mode)=>{
 const root=await mkdtemp(join(tmpdir(),'aw-backup-paused-')),bin=join(root,'bin'),log=join(root,'external-calls.log');
 try{
  await mkdir(bin);
  for(const name of ['docker','ssh','rsync'])await writeFile(join(bin,name),'#!/bin/sh\nprintf called >> "$MOCK_LOG"\nexit 99\n',{mode:0o755});
  const testEnv:NodeJS.ProcessEnv={...process.env,PATH:`${bin}:${process.env.PATH}`,ACTIWAVE_DIR:root,BACKUP_DIR:join(root,'backups'),MOCK_LOG:log};
  delete testEnv.BACKUP_ENABLED;delete testEnv.BACKUP_PUSH_URL;
  const child=spawn('bash',[resolve(import.meta.dirname,'../../../scripts/backup.sh'),mode],{env:testEnv,stdio:'ignore',timeout:5000});
  const code=await new Promise<number|null>((done,fail)=>{child.once('error',fail);child.once('close',done);});
  expect(code).toBe(0);
  await expect(access(log)).rejects.toThrow();
  await expect(access(join(root,'backups'))).rejects.toThrow();
 }finally{await rm(root,{recursive:true,force:true});}
});

// 心跳(Moonwell 等推送式监控):只有 daily 上报;地址是半密钥,不能出现在 curl 参数或脚本输出里。
const PUSH_TOKEN='SECRET-PUSH-TOKEN-7f3a';
it.each([
 {name:'每日成功上报 ok',mode:'daily',scenario:'success',url:`https://moonwell.example/api/push/${PUSH_TOKEN}`,expectCode:0,expectPing:'ok'},
 {name:'每日失败上报 fail 并带退出码',mode:'daily',scenario:'dump-failed',url:`https://moonwell.example/api/push/${PUSH_TOKEN}/`,expectCode:'nonzero',expectPing:'fail'},
 {name:'备份关闭时报 fail',mode:'daily',scenario:'disabled',url:`https://moonwell.example/api/push/${PUSH_TOKEN}`,expectCode:0,expectPing:'disabled'},
 {name:'部署前备份不上报',mode:'predeploy',scenario:'success',url:`https://moonwell.example/api/push/${PUSH_TOKEN}`,expectCode:0,expectPing:'none'},
 {name:'没配地址就跳过',mode:'daily',scenario:'success',url:'',expectCode:0,expectPing:'none'},
 {name:'地址格式不对就跳过且不打印',mode:'daily',scenario:'success',url:`https://moonwell.example/api/push/${PUSH_TOKEN} x`,expectCode:0,expectPing:'none'},
 {name:'上报失败不影响备份结果',mode:'daily',scenario:'success',url:`https://moonwell.example/api/push/${PUSH_TOKEN}`,curlExit:22,expectCode:0,expectPing:'ok'},
])('备份心跳:$name',async({mode,scenario,url,curlExit,expectCode,expectPing})=>{
 const root=await mkdtemp(join(tmpdir(),'aw-backup-heartbeat-')),bin=join(root,'bin'),backup=join(root,'backups'),log=join(root,'calls.log'),curlLog=join(root,'curl.log');
 try{
  await mkdir(bin);await mkdir(join(root,'src'),{recursive:true});await writeFile(join(root,'.env'),'TEST_FIXTURE=1');
  await writeFile(join(root,'backup.env'),(scenario==='disabled'?'':'BACKUP_ENABLED=1\n')+`BACKUP_PUSH_URL='${url}'\n`);
  await writeFile(join(bin,'docker'),FAKE_DOCKER);await chmod(join(bin,'docker'),0o755);
  await writeFile(join(bin,'curl'),`#!${process.execPath}
const fs=require('node:fs');const stdin=fs.readFileSync(0,'utf8');fs.appendFileSync(process.env.CURL_LOG,JSON.stringify({args:process.argv.slice(2),stdin})+'\\n');
process.exit(Number(process.env.MOCK_CURL_EXIT||0));
`);await chmod(join(bin,'curl'),0o755);
  const env:NodeJS.ProcessEnv={...process.env,PATH:`${bin}:${process.env.PATH}`,ACTIWAVE_DIR:root,BACKUP_DIR:backup,MOCK_BACKUP:backup,MOCK_LOG:log,MOCK_MODE:scenario,CURL_LOG:curlLog,MOCK_CURL_EXIT:String(curlExit??0)};
  delete env.BACKUP_ENABLED;delete env.BACKUP_PUSH_URL;
  const child=spawn('bash',[resolve(import.meta.dirname,'../../../scripts/backup.sh'),mode],{env,stdio:['ignore','pipe','pipe'],timeout:10_000});
  let output='';child.stdout.on('data',d=>{output+=d;});child.stderr.on('data',d=>{output+=d;});
  const code=await new Promise<number|null>((done,fail)=>{child.once('error',fail);child.once('close',done);});
  if(expectCode===0)expect(code).toBe(0);else expect(code).not.toBe(0);
  expect(output).not.toContain(PUSH_TOKEN);
  const pings=(await readFile(curlLog,'utf8').catch(()=>'')).split('\n').filter(Boolean).map(l=>JSON.parse(l) as {args:string[];stdin:string});
  for(const ping of pings)expect(ping.args.join(' ')).not.toContain(PUSH_TOKEN);
  if(expectPing==='none'){expect(pings).toHaveLength(0);return;}
  expect(pings).toHaveLength(1);const [ping]=pings;
  if(expectPing==='ok'){
   expect(ping.stdin).toBe(`url = "https://moonwell.example/api/push/${PUSH_TOKEN}"\n`);expect(ping.args).not.toContain('--data-urlencode');
   expect(output).toContain(curlExit?`curl 退出码 ${curlExit}`:'心跳已上报: ok');
  }else{
   expect(ping.stdin).toBe(`url = "https://moonwell.example/api/push/${PUSH_TOKEN}/fail"\n`);expect(ping.args).toContain('--get');
   const msg=ping.args[ping.args.indexOf('--data-urlencode')+1];
   if(expectPing==='disabled'){expect(msg).toBe('msg=backup disabled: BACKUP_ENABLED is not 1');await expect(access(log)).rejects.toThrow();}
   else expect(msg).toBe(`msg=daily backup failed: exit ${code}`);
  }
 }finally{await rm(root,{recursive:true,force:true});}
});
