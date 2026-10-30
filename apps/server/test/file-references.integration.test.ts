import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createDb } from '@actiwave/db/node';
import { cAssetFiles, cAssets, cBlobs, cFileControl, cProjects, cProjectVersions, cVersionFiles, users } from '@actiwave/db';
import { backfillFiles, bindAssetFile, collectFiles, registerBlob, hydrateAssetFiles } from '@actiwave/db/files';
import { FakeStorage } from '@actiwave/storage';
import { truncateUsers } from './helpers';
const db=createDb(process.env.DATABASE_URL!,5);
let storage:FakeStorage,first:string,second:string;
beforeAll(async()=>{});
beforeEach(async()=>{
 await truncateUsers(); await db.delete(cBlobs); await db.delete(cFileControl); storage=new FakeStorage();
 const [u]=await db.insert(users).values({username:randomUUID(),nickname:'refs',passwordHash:'fixture'}).returning();
 const p=await db.insert(cProjects).values([{ownerId:u!.id,title:'original'},{ownerId:u!.id,title:'remix'}]).returning();first=p[0]!.id;second=p[1]!.id;
});
afterAll(async()=>{await db.$client.end();});
const oldDate=new Date(Date.now()-8*86400_000);
async function enableGC(){await db.insert(cFileControl).values({id:'global',gcEnabled:true,backfillCompletedAt:oldDate,restoreVerifiedAt:new Date()}).onConflictDoUpdate({target:cFileControl.id,set:{gcEnabled:true,backfillCompletedAt:oldDate,restoreVerifiedAt:new Date()}});}
async function orphan(key='orphan.png'){
 await storage.put(key,new Uint8Array([7]));const meta=await storage.inspect(key);
 return db.transaction(async tx=>{const b=await registerBlob(tx,{backend:'local',storageKey:key,...meta});await tx.update(cBlobs).set({unreferencedAt:oldDate}).where(eq(cBlobs.id,b.id));return b;});
}
it('回填共享文件/所有历史Bundle幂等,删任一项目引用不破坏另一方或旧版本',async()=>{
 await storage.put('shared.png',new Uint8Array([1,2,3]));
 const assets=await db.insert(cAssets).values([{projectId:first,kind:'image',status:'ready',storageKey:'shared.png',adopted:true},{projectId:second,kind:'image',status:'ready',storageKey:'shared.png',adopted:true}]).returning();
 const [version]=await db.insert(cProjectVersions).values({projectId:first,version:1,bundle:{meta:{coverUrl:'/api/files/shared.png'}}}).returning();
 expect((await backfillFiles(db,storage)).issues).toEqual([]);expect((await backfillFiles(db,storage)).issues).toEqual([]);
 expect(await db.select().from(cBlobs)).toHaveLength(1);expect(await db.select().from(cAssetFiles)).toHaveLength(2);expect(await db.select().from(cVersionFiles)).toHaveLength(1);
 const sha=(await db.select().from(cBlobs))[0]!.sha256;
 await db.delete(cAssets).where(eq(cAssets.id,assets[0]!.id));await db.delete(cAssets).where(eq(cAssets.id,assets[1]!.id));
 await enableGC();expect(await collectFiles(db,storage)).toEqual([]);expect((await storage.inspect('shared.png')).sha256).toBe(sha);
 await db.delete(cProjectVersions).where(eq(cProjectVersions.id,version!.id));
 expect(await collectFiles(db,storage)).toEqual([]); // 最后引用移除后重新计七日保留
 await db.update(cBlobs).set({unreferencedAt:oldDate});expect(await collectFiles(db,storage)).toHaveLength(1);expect(storage.has('shared.png')).toBe(false);
});
it('组图槽位通过blob身份读取非目录文件;采纳状态与tmp字串无关',async()=>{
 const [asset]=await db.insert(cAssets).values({projectId:first,kind:'image',status:'ready',storageKey:'old-directory',provenance:{items:[{slot:'front',ext:'png'},{slot:'back',ext:'png'}]}}).returning();
 for(const slot of ['front','back']){const key=`arbitrary-${slot}.png`;await storage.put(key,new Uint8Array([1]));const meta=await storage.inspect(key);await db.transaction(async tx=>{const b=await registerBlob(tx,{backend:'local',storageKey:key,...meta});await bindAssetFile(tx,asset!.id,slot,b.id);});}
 const [view]=await hydrateAssetFiles(db,[asset!]);expect((view!.provenance as any).items.map((i:any)=>i.storageKey)).toEqual(['arbitrary-front.png','arbitrary-back.png']);
 await db.update(cAssets).set({adopted:true}).where(eq(cAssets.id,asset!.id));expect((await db.select().from(cAssets))[0]!.storageKey).toBe('old-directory');
});
it('W1遗留副本也登记;缺文件列出项目/版本且保持GC关闭,不伪造校验值',async()=>{
 await storage.put('leftover-copy.png',new Uint8Array([9]));
 const [asset]=await db.insert(cAssets).values({projectId:first,kind:'image',status:'ready',storageKey:'missing.png'}).returning();
 const [version]=await db.insert(cProjectVersions).values({projectId:first,version:1,bundle:{meta:{coverUrl:'/api/files/missing.png'}}}).returning();
 const report=await backfillFiles(db,storage);expect(report.issues).toEqual(expect.arrayContaining([expect.objectContaining({kind:'asset',id:asset!.id,key:'missing.png'}),expect.objectContaining({kind:'version',id:version!.id,key:'missing.png'})]));
 expect((await db.select().from(cBlobs)).map(b=>b.storageKey)).toEqual(['leftover-copy.png']);expect((await db.select().from(cFileControl))[0]).toMatchObject({gcEnabled:false,backfillCompletedAt:null});
});
it('GC默认关闭/备份租约生效;有新引用时不删除,标记删除后拒绝迟到引用',async()=>{
 const blob=await orphan();expect(await collectFiles(db,storage)).toEqual([]);
 await enableGC();await db.update(cFileControl).set({backupLeaseUntil:new Date(Date.now()+60000)});expect(await collectFiles(db,storage)).toEqual([]);
 await db.update(cFileControl).set({backupLeaseUntil:null});
 const [asset]=await db.insert(cAssets).values({projectId:first,kind:'image'}).returning();
 await db.transaction(tx=>bindAssetFile(tx,asset!.id,'',blob.id));expect(await collectFiles(db,storage)).toEqual([]);expect(storage.has(blob.storageKey)).toBe(true);
 const doomed=await orphan('doomed.png');let started!:()=>void,release!:()=>void;const waiting=new Promise<void>(r=>{release=r;}),signal=new Promise<void>(r=>{started=r;});
 const normal=storage.delete.bind(storage);const remove=vi.spyOn(storage,'delete').mockImplementationOnce(async key=>{started();await waiting;await normal(key);});
 const gc=collectFiles(db,storage);await signal;
 await expect(db.transaction(tx=>bindAssetFile(tx,asset!.id,'late',doomed.id))).rejects.toThrow(/回收/);
 release();expect(await gc).toEqual([doomed.id]);remove.mockRestore();expect(await db.select().from(cAssetFiles)).toHaveLength(1);
});
it('同locator不同内容不能登记为新版本,不可变put拒绝覆盖',async()=>{
 const blob=await orphan();await expect(storage.put(blob.storageKey,new Uint8Array([8]))).rejects.toThrow(/不可变/);
 await expect(db.transaction(tx=>registerBlob(tx,{backend:'local',storageKey:blob.storageKey,sha256:'0'.repeat(64),size:1,mime:'image/png'}))).rejects.toThrow(/校验冲突/);
});
