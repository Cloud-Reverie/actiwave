import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDb } from '@actiwave/db/node';
import { cAssets, cAssetFiles, cBlobs, cCodexEntities, cProjects, cProjectVersions, cShots, cVersionFiles } from '@actiwave/db';
import { createTestApp } from './app';
import { truncateUsers } from './helpers';
import { ProjectsRepository } from '../src/modules/projects/projects.repository';
import { storage } from '../src/infra/storage';
const db=createDb(process.env.DATABASE_URL!,5),PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
let app:NestFastifyApplication,auth:Record<string,string>,other:Record<string,string>,id:string,shot:string,entity:string,asset:string;
beforeAll(async()=>{app=await createTestApp();});
beforeEach(async()=>{
 await truncateUsers();await db.execute(sql`delete from pgboss.job`);
 const make=async()=>{const r=await app.inject({method:'POST',url:'/api/auth/register',payload:{username:`pub_${randomUUID().slice(0,8)}`,password:'password123'}});const headers={authorization:`Bearer ${r.json().accessToken}`};await app.inject({method:'POST',url:'/api/users/me/become-creator',headers});return headers;};
 auth=await make();other=await make();const p=await app.inject({method:'POST',url:'/api/creator/projects',headers:auth,payload:{title:'已发布标题',synopsis:'已发布简介'}});id=p.json().id;
 const boundary='--publication-upload',payload=Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="p.png"\r\nContent-Type: image/png\r\n\r\n`),PNG,Buffer.from(`\r\n--${boundary}--\r\n`)]);
 const up=await request('POST','/assets/upload',payload,{'content-type':`multipart/form-data; boundary=${boundary}`});expect(up.statusCode).toBe(201);asset=up.json().files[0].assetId;
 entity=(await request('POST','/codex',{type:'character',name:'角色',profile:'发布时设定'})).json().slug;
 expect((await request('PUT',`/codex/${entity}/slots`,{baseRevision:1,slot:'portrait',assetId:asset})).statusCode).toBe(200);
 shot=(await request('POST','/shots',{title:'结局'})).json().id;
 expect((await request('PATCH',`/shots/${shot}`,{baseRevision:1,beats:[{id:'beat_original',durationMs:2000,description:'@角色 发布时内容'}]})).statusCode).toBe(200);
 expect((await request('PUT','/graph',{baseVersion:0,graph:{nodes:[{id:'start',kind:'start'},{id:'end',kind:'ending',shot}],edges:[{from:'start',to:'end'}]}})).statusCode).toBe(200);
 expect((await request('PATCH','',{baseRevision:1,visibility:'public',allowRemix:true,coverAssetId:asset})).statusCode).toBe(200);
});
afterAll(async()=>{await app.close();await db.$client.end();});
function request(method:any,suffix:string,payload?:any,extra:Record<string,string>={}){return app.inject({method,url:`/api/creator/projects/${id}${suffix}`,headers:{...auth,...extra},payload});}
const publish=(key=randomUUID(),changelog?:string)=>request('POST','/publish',{idempotencyKey:key,changelog});
const remix=(version=1)=>app.inject({method:'POST',url:`/api/works/${id}/remix`,headers:other,payload:{sourceVersion:version}});
it('二十个同key发布重放只生成一个版本,双快照/文件引用/指针同时存在',async()=>{
 const key=randomUUID(),responses=await Promise.all(Array.from({length:20},()=>publish(key,'first')));
 expect(responses.every(r=>r.statusCode===201)).toBe(true);expect(new Set(responses.map(r=>r.json().version))).toEqual(new Set([1]));
 const rows=await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId,id));expect(rows).toHaveLength(1);expect(rows[0]!.sourceSnapshot?.formatVersion).toBe(1);expect(rows[0]!.fileManifest).toHaveLength(1);
 expect(await db.select().from(cVersionFiles)).toHaveLength(1);expect((await db.select().from(cProjects).where(eq(cProjects.id,id)))[0]).toMatchObject({publishedVersion:1,status:'published'});
 expect((await publish(key,'different')).statusCode).toBe(409);
 const next=await Promise.all([publish(),publish()]);expect(next.map(r=>r.json().version).sort()).toEqual([2,3]);
});
it('版本插入后异常令所有发布状态回滚;没有半份快照或新指针',async()=>{
 const original=ProjectsRepository.prototype.insertVersion;
 const injected=vi.spyOn(ProjectsRepository.prototype,'insertVersion').mockImplementationOnce(async function(...args){await original.apply(this,args);throw new Error('after version insert');});
 expect((await publish()).statusCode).toBe(500);injected.mockRestore();
 expect(await db.select().from(cProjectVersions)).toHaveLength(0);expect(await db.select().from(cVersionFiles)).toHaveLength(0);
 expect((await db.select().from(cProjects).where(eq(cProjects.id,id)))[0]).toMatchObject({status:'draft',publishedVersion:0});
 expect((await publish()).statusCode).toBe(201);
});
it('编辑与发布并发不混合两个时刻,每次重试只做数据库工作',async()=>{
 const edit=db.transaction(async tx=>{
  await tx.select().from(cProjects).where(eq(cProjects.id,id)).for('update');
  await tx.update(cProjects).set({title:'同时编辑标题',revision:3}).where(eq(cProjects.id,id));
  const [s]=await tx.select().from(cShots).where(eq(cShots.slug,shot));const doc=structuredClone(s!.doc) as any;doc.beats[0].description='同时编辑正文';
  await tx.update(cShots).set({doc,revision:3}).where(eq(cShots.slug,shot));
 });
 const result=await publish();await edit;expect(result.statusCode).toBe(201);
 const [v]=await db.select().from(cProjectVersions);const source=v!.sourceSnapshot!;const content=(source.shots[0]!.doc as any).beats[0].description;
 expect([['已发布标题','@角色 发布时内容'],['同时编辑标题','同时编辑正文']]).toContainEqual([source.project.title,content]);
});
it('v1后秘密草稿不会进入v1改编;公开元数据不读草稿,v2不改变v1',async()=>{
 expect((await publish()).statusCode).toBe(201);const [v1]=await db.select().from(cProjectVersions);const oldBundle=structuredClone(v1!.bundle),oldSource=structuredClone(v1!.sourceSnapshot);
 await request('PATCH','',{baseRevision:2,title:'未发布秘密标题',synopsis:'秘密简介'});
 await request('POST','/codex',{type:'character',name:'秘密人物',profile:'private-draft'});await request('POST','/shots',{title:'秘密分镜'});
 const [unrelated]=await db.insert(cAssets).values({projectId:id,kind:'image',status:'ready',adopted:true,storageKey:'private-unused.png',provenance:{prompt:'secret generation input'}}).returning();
 const detail=await app.inject({method:'GET',url:`/api/works/${id}`});expect(detail.json()).toMatchObject({title:'已发布标题',synopsis:'已发布简介',remixable:true});
 const copied=await remix();expect(copied.statusCode).toBe(201);const target=copied.json().projectId;
 expect((await db.select().from(cCodexEntities).where(eq(cCodexEntities.projectId,target))).map(c=>c.name)).toEqual(['角色']);
 expect((await db.select().from(cShots).where(eq(cShots.projectId,target))).map(s=>s.title)).toEqual(['结局']);
 const assets=await db.select().from(cAssets).where(eq(cAssets.projectId,target));expect(assets).toHaveLength(1);expect(assets[0]!.id).not.toBe(asset);expect(assets[0]!.id).not.toBe(unrelated!.id);
 const sourceFile=(await db.select().from(cAssetFiles).where(eq(cAssetFiles.assetId,asset)))[0]!,targetFile=(await db.select().from(cAssetFiles).where(eq(cAssetFiles.assetId,assets[0]!.id)))[0]!;expect(targetFile.blobId).toBe(sourceFile.blobId);
 expect((await db.select().from(cProjects).where(eq(cProjects.id,target)))[0]!.remixSource).toMatchObject({projectId:id,sourceVersion:1,title:'已发布标题'});
 const forkPlay=await app.inject({method:'GET',url:`/api/creator/projects/${target}/playdata`,headers:other});expect(forkPlay.statusCode).toBe(200);expect(JSON.stringify(forkPlay.json())).not.toContain('秘密');
 expect((await publish()).statusCode).toBe(201);const [unchanged]=await db.select().from(cProjectVersions).where(and(eq(cProjectVersions.projectId,id),eq(cProjectVersions.version,1)));expect(unchanged!.bundle).toEqual(oldBundle);expect(unchanged!.sourceSnapshot).toEqual(oldSource);
 const sourceBlob=(await db.select().from(cBlobs).where(eq(cBlobs.id,sourceFile.blobId)))[0]!;expect((await request('DELETE','')).statusCode).toBe(200);
 expect(await storage.inspect(sourceBlob.storageKey)).toMatchObject({sha256:sourceBlob.sha256});expect((await app.inject({method:'GET',url:`/api/creator/projects/${target}/playdata`,headers:other})).statusCode).toBe(200);
});
it('旧Bundle继续公开播放/导出,没有源快照的指定版本明确拒绝改编',async()=>{
 const bundle=(await request('GET','/playdata')).json();
 await db.insert(cProjectVersions).values({projectId:id,version:1,bundle});await db.update(cProjects).set({status:'published',publishedVersion:1}).where(eq(cProjects.id,id));
 expect((await app.inject({method:'GET',url:`/api/works/${id}/versions/1/bundle`})).statusCode).toBe(200);expect((await remix()).statusCode).toBe(409);
 expect((await request('POST','/exports',{})).statusCode).toBe(201);
 const [version]=await db.select().from(cProjectVersions);expect(version!.sourceSnapshot).toBeNull();
});
it('文件清单损坏时改编全部回滚;builder返回选定快照标题和固定清单',async()=>{
 await publish();const [version]=await db.select().from(cProjectVersions);const original=version!.fileManifest!;
 await db.update(cProjectVersions).set({fileManifest:[]}).where(eq(cProjectVersions.id,version!.id));
 const before=await db.select().from(cProjects);expect((await remix()).statusCode).toBe(409);expect(await db.select().from(cProjects)).toHaveLength(before.length);
 await db.update(cProjectVersions).set({fileManifest:original}).where(eq(cProjectVersions.id,version!.id));
 await request('PATCH','',{baseRevision:2,title:'新草稿标题'});expect((await request('POST','/exports',{version:1})).statusCode).toBe(201);
 const headers={authorization:`Bearer ${process.env.BUILDER_TOKEN}`};const task=(await app.inject({method:'GET',url:'/api/builder/tasks/next',headers})).json().task;
 const reply=await app.inject({method:'GET',url:`/api/builder/tasks/${task.jobId}/bundle?leaseToken=${task.leaseToken}`,headers});expect(reply.json()).toMatchObject({title:'已发布标题',fileManifest:original});
});
it('各幕首帧随源快照进入改编:改编作品的试玩数据有首帧(回廊、结局卡缩略图)',async()=>{
 const boundary='--frame-upload',payload=Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="f.png"\r\nContent-Type: image/png\r\n\r\n`),PNG,Buffer.from(`\r\n--${boundary}--\r\n`)]);
 const up=await request('POST','/assets/upload',payload,{'content-type':`multipart/form-data; boundary=${boundary}`});expect(up.statusCode).toBe(201);
 const frame=up.json().files[0].assetId as string;
 // 首帧墙挑中的首帧:按 provenance 的 shotId / beatId 归到拍上,剧本里没有它的 assetId
 await db.update(cAssets).set({provenance:{shotId:shot,beatId:'beat_original'}}).where(eq(cAssets.id,frame));
 expect((await publish()).statusCode).toBe(201);
 const [v1]=await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId,id));
 const thumb=(v1!.bundle as any).shots[shot].thumbUrl as string;expect(thumb).toMatch(/^\/api\/files\//);
 expect(v1!.sourceSnapshot!.assets.find(a=>a.id===frame)).toMatchObject({kind:'image',provenance:{shotId:shot,beatId:'beat_original'}});
 const copied=await remix();expect(copied.statusCode).toBe(201);const target=copied.json().projectId as string;
 const [newShot]=await db.select().from(cShots).where(eq(cShots.projectId,target));const newBeat=(newShot!.doc as any).beats[0].id as string;
 const frames=await db.select().from(cAssets).where(and(eq(cAssets.projectId,target),eq(cAssets.kind,'image'),sql`${cAssets.provenance} ? 'beatId'`));
 expect(frames).toHaveLength(1);expect(frames[0]!.provenance).toEqual({shotId:newShot!.slug,beatId:newBeat});
 const play=await app.inject({method:'GET',url:`/api/creator/projects/${target}/playdata`,headers:other});expect(play.statusCode).toBe(200);
 expect(play.json().shots[newShot!.slug].thumbUrl).toBe(thumb);
});
it('结局信息(ADR-063)进发布包;改编后关键选择分镜指向新分镜;保存时指向不存在的分镜被拒',async()=>{
 const key=(await request('POST','/shots',{title:'关键'})).json().id as string;
 expect((await request('PUT','/graph',{baseVersion:1,graph:{nodes:[{id:'start',kind:'start'},{id:'key',kind:'shot',shot:key},{id:'end',kind:'ending',shot}],edges:[{from:'start',to:'key'},{from:'key',to:'end'}]}})).statusCode).toBe(200);
 expect((await request('PATCH',`/shots/${shot}`,{baseRevision:2,ending:{tone:'bad',hintShot:'shot_missing'}})).statusCode).toBe(400);
 expect((await request('PATCH',`/shots/${shot}`,{baseRevision:2,ending:{tone:'bad',hint:'回到灯楼下再想想',hintShot:key}})).statusCode).toBe(200);
 expect((await publish()).statusCode).toBe(201);
 const [v1]=await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId,id));
 expect((v1!.bundle as any).shots[shot].ending).toEqual({tone:'bad',hint:'回到灯楼下再想想',hintShot:key});
 expect((v1!.bundle as any).shots[key].ending).toBeUndefined();
 const copied=await remix();expect(copied.statusCode).toBe(201);const target=copied.json().projectId as string;
 const rows=await db.select().from(cShots).where(eq(cShots.projectId,target));
 const newKey=rows.find(r=>r.title==='关键')!.slug,newEnd=rows.find(r=>r.title==='结局')!;
 expect(newKey).not.toBe(key);expect((newEnd.doc as any).ending).toEqual({tone:'bad',hint:'回到灯楼下再想想',hintShot:newKey});
 expect((await request('PATCH',`/shots/${shot}`,{baseRevision:3,ending:null})).statusCode).toBe(200);
 expect(((await db.select().from(cShots).where(and(eq(cShots.projectId,id),eq(cShots.slug,shot))))[0]!.doc as any).ending).toBeUndefined();
});
