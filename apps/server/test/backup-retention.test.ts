import { expect, it } from 'vitest';
import { mkdtemp, mkdir, readdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { retainBackups } from '../scripts/backup-runner.mjs';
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
