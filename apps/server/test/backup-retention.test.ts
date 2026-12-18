import { expect, it } from 'vitest';
import { mkdtemp, mkdir, readdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { retainBackups, retentionFromEnv } from '../scripts/backup-runner.mjs';
it('滚动保留7份日快照、4周代表和2份部署前快照',async()=>{
 const root=await mkdtemp(join(tmpdir(),'backup-retain-'));
 try{
  for(let day=0;day<40;day++){const id=`day-${day}`,snapshotAt=new Date(Date.UTC(2026,9,30-day)).toISOString();await mkdir(join(root,'snapshots',id),{recursive:true});await writeFile(join(root,'snapshots',id,'manifest.json'),JSON.stringify({id,snapshotAt,kind:'daily'}));}
  for(let day=0;day<3;day++){const id=`deploy-${day}`;await mkdir(join(root,'snapshots',id));await writeFile(join(root,'snapshots',id,'manifest.json'),JSON.stringify({id,snapshotAt:new Date(Date.UTC(2026,9,30-day)).toISOString(),kind:'predeploy'}));}
  await retainBackups(root);const names=await readdir(join(root,'snapshots'));
  for(let day=0;day<7;day++)expect(names).toContain(`day-${day}`);
  expect(names).toContain('deploy-0');expect(names).toContain('deploy-1');expect(names).not.toContain('deploy-2');
  expect(names.filter(n=>n.startsWith('day-')).length).toBeGreaterThan(7);expect(names).not.toContain('day-39');
 }finally{await rm(root,{recursive:true,force:true});}
});

it('内测期保留策略:只留2份日快照、1份部署前快照,不留周代表',async()=>{
 const root=await mkdtemp(join(tmpdir(),'backup-retain-small-'));
 try{
  for(let day=0;day<10;day++){const id=`day-${day}`;await mkdir(join(root,'snapshots',id),{recursive:true});await writeFile(join(root,'snapshots',id,'manifest.json'),JSON.stringify({id,snapshotAt:new Date(Date.UTC(2026,11,7-day)).toISOString(),kind:'daily'}));}
  for(let day=0;day<3;day++){const id=`deploy-${day}`;await mkdir(join(root,'snapshots',id));await writeFile(join(root,'snapshots',id,'manifest.json'),JSON.stringify({id,snapshotAt:new Date(Date.UTC(2026,11,7-day)).toISOString(),kind:'predeploy'}));}
  await retainBackups(root,retentionFromEnv({BACKUP_KEEP_DAILY:'2',BACKUP_KEEP_WEEKLY:'0',BACKUP_KEEP_PREDEPLOY:'1'}));
  expect((await readdir(join(root,'snapshots'))).sort()).toEqual(['day-0','day-1','deploy-0']);
 }finally{await rm(root,{recursive:true,force:true});}
});
it('保留份数配置非法时拒绝',()=>{
 expect(retentionFromEnv({})).toEqual({daily:7,weekly:4,predeploy:2});
 expect(()=>retentionFromEnv({BACKUP_KEEP_DAILY:'-1'})).toThrow();
 expect(()=>retentionFromEnv({BACKUP_KEEP_DAILY:'abc'})).toThrow();
 expect(()=>retentionFromEnv({BACKUP_KEEP_DAILY:'0',BACKUP_KEEP_WEEKLY:'0',BACKUP_KEEP_PREDEPLOY:'0'})).toThrow();
});
it('内容迁移上线那次的部署前备份(launch)不参加轮换,也不占周代表(ADR-079)',async()=>{
 const root=await mkdtemp(join(tmpdir(),'backup-retain-launch-'));
 try{
  const put=async(id:string,kind:string,day:number)=>{await mkdir(join(root,'snapshots',id),{recursive:true});await writeFile(join(root,'snapshots',id,'manifest.json'),JSON.stringify({id,snapshotAt:new Date(Date.UTC(2026,11,20-day)).toISOString(),kind}));};
  await put('launch-old','launch',30);
  for(let day=0;day<10;day++)await put(`day-${day}`,'daily',day);
  for(let day=0;day<3;day++)await put(`deploy-${day}`,'predeploy',day);
  await retainBackups(root,retentionFromEnv({BACKUP_KEEP_DAILY:'2',BACKUP_KEEP_WEEKLY:'1',BACKUP_KEEP_PREDEPLOY:'1'}));
  expect((await readdir(join(root,'snapshots'))).sort()).toEqual(['day-0','day-1','deploy-0','launch-old']);
 }finally{await rm(root,{recursive:true,force:true});}
});
