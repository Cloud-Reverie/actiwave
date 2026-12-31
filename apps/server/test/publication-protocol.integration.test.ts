import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDb } from '@actiwave/db/node';
import { cAssets, cAssetFiles, cBlobs, cCodexEntities, cProjects, cProjectVersions, cShots, cStoryboardMaps, cVersionFiles } from '@actiwave/db';
import { createTestApp } from './app';
import { opsProblems, saveShot, truncateUsers } from './helpers';
import { ProjectsRepository } from '../src/modules/projects/projects.repository';
import { storage } from '../src/infra/storage';
import { backfillFiles, ensureAssetFiles, fileUrls } from '@actiwave/db/files';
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
 expect((await shotSave({beats:[{id:'beat_original',durationMs:2000,description:'@角色 发布时内容'}]})).statusCode).toBe(200);
 expect((await request('PUT','/graph',{baseVersion:0,graph:{nodes:[{id:'start',kind:'start'},{id:'end',kind:'ending',shot}],edges:[{from:'start',to:'end'}]}})).statusCode).toBe(200);
 expect((await request('PATCH','',{baseRevision:1,visibility:'public',allowRemix:true,coverAssetId:asset})).statusCode).toBe(200);
});
afterAll(async()=>{await app.close();await db.$client.end();});
function request(method:any,suffix:string,payload?:any,extra:Record<string,string>={}){return app.inject({method,url:`/api/creator/projects/${id}${suffix}`,headers:{...auth,...extra},payload});}
/** 写分镜只走操作接口(ADR-080);内容没写完整不拦保存,试玩和发布时统一检查 */
function shotSave(payload:any,opts?:{strict?:boolean}){return saveShot(app,{url:`/api/creator/projects/${id}/shots/${shot}`,headers:auth,payload},opts);}
const publish=(key=randomUUID(),changelog?:string)=>request('POST','/publish',{idempotencyKey:key,changelog});
const remix=(version=1)=>app.inject({method:'POST',url:`/api/works/${id}/remix`,headers:other,payload:{sourceVersion:version}});
it('二十个同key发布重放只生成一个版本,双快照/文件引用/指针同时存在',async()=>{
 const key=randomUUID(),responses=await Promise.all(Array.from({length:20},()=>publish(key,'first')));
 expect(responses.every(r=>r.statusCode===201)).toBe(true);expect(new Set(responses.map(r=>r.json().version))).toEqual(new Set([1]));
 const rows=await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId,id));expect(rows).toHaveLength(1);expect(rows[0]!.sourceSnapshot?.formatVersion).toBe(2);expect(rows[0]!.fileManifest).toHaveLength(1);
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
const upload=async(name:string)=>{
 const boundary=`--${name}-upload`,payload=Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}.png"\r\nContent-Type: image/png\r\n\r\n`),PNG,Buffer.from(`\r\n--${boundary}--\r\n`)]);
 const up=await request('POST','/assets/upload',payload,{'content-type':`multipart/form-data; boundary=${boundary}`});expect(up.statusCode).toBe(201);
 return up.json().files[0].assetId as string;
};
it('画布板已连线的部分随源快照进入改编:首帧口上的图当缩略图;草稿节点、不能用的图不带;改编换 id、去掉拍级模型和提示词指纹',async()=>{
 const frame=await upload('frame'),draft=await upload('draft');
 // 还在生成的 AI 图:挑中了也不进快照,节点留下(提示词还在)
 const [pending]=await db.insert(cAssets).values({projectId:id,kind:'image',status:'pending',source:'ai',provenance:{shotId:shot,nodeId:'node_ai'}}).returning();
 const board={nodes:[
  {id:'node_file',kind:'image',asset:{assetId:frame}},
  {id:'node_ai',kind:'imageAi',owner:{beatId:'beat_original',when:'start'},picked:{assetId:pending!.id},refs:[{node:'node_file'}],refsRemoved:[entity],
   prompt:{src:'ai',text:`@${entity} 站在雾里`,sourceHash:{beat:'h1',style:'h2',entities:'h3'},writtenAt:'2026-12-17T00:00:00Z'}},
  {id:'node_draft',kind:'image',asset:{assetId:draft},at:{x:10,y:20}},
 ],beats:[{beatId:'beat_original',first:{node:'node_file'},refs:[{node:'node_ai'},{entity}],gen:{modelKey:'some-model'}}]};
 await db.update(cShots).set({board}).where(and(eq(cShots.projectId,id),eq(cShots.slug,shot)));
 // 画布板上的素材(接没接线都算)不能删
 const blocked=await request('DELETE',`/assets/${draft}`);expect(blocked.statusCode).toBe(409);expect(blocked.json().message).toContain('分镜「结局」的画布板');
 expect((await publish()).statusCode).toBe(201);
 const [v1]=await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId,id));
 const thumb=(v1!.bundle as any).shots[shot].thumbUrl as string;expect(thumb).toMatch(/^\/api\/files\//);
 expect(JSON.stringify(v1!.bundle)).not.toContain('node_file');
 // 没有视频的拍带上首帧,播放时整幅显示(ADR-094);说了不放视频的也一样
 expect((v1!.bundle as any).shots[shot].beats[0].frameUrl).toBe(thumb);
 const snapShot=v1!.sourceSnapshot!.shots.find(s=>s.slug===shot)!;
 expect((snapShot.board as any).nodes.map((n:any)=>n.id)).toEqual(['node_file','node_ai']);
 expect((snapShot.board as any).nodes[1].picked).toBeUndefined();
 expect((snapShot.board as any).beats[0].gen).toEqual({modelKey:'some-model'});
 expect(v1!.sourceSnapshot!.assets.map(a=>a.id)).toEqual(expect.arrayContaining([frame]));
 expect(v1!.sourceSnapshot!.assets.map(a=>a.id)).not.toContain(draft);
 expect(v1!.sourceSnapshot!.assets.map(a=>a.id)).not.toContain(pending!.id);
 const frameFile=v1!.sourceSnapshot!.files.find(f=>f.assetId===frame)!;
 expect(v1!.fileManifest!.some(m=>m.blobId===frameFile.blobId)).toBe(true);
 const copied=await remix();expect(copied.statusCode).toBe(201);const target=copied.json().projectId as string;
 const [newShot]=await db.select().from(cShots).where(eq(cShots.projectId,target));
 const newBeat=(newShot!.doc as any).beats[0].id as string,copy=newShot!.board as any;
 const [newEntity]=await db.select().from(cCodexEntities).where(eq(cCodexEntities.projectId,target));
 const [fileNode,aiNode]=copy.nodes;
 expect(newBeat).not.toBe('beat_original');expect(fileNode.id).not.toBe('node_file');expect(aiNode.id).not.toBe('node_ai');
 expect(fileNode.asset.assetId).not.toBe(frame);
 expect((await db.select().from(cAssets).where(and(eq(cAssets.projectId,target),eq(cAssets.id,fileNode.asset.assetId)))).length).toBe(1);
 expect(aiNode).toEqual({id:aiNode.id,kind:'imageAi',owner:{beatId:newBeat,when:'start'},refs:[{node:fileNode.id}],refsRemoved:[newEntity!.slug],
  prompt:{src:'ai',text:`@${newEntity!.slug} 站在雾里`,writtenAt:'2026-12-17T00:00:00Z'}});
 expect(copy.beats).toEqual([{beatId:newBeat,first:{node:fileNode.id},refs:[{node:aiNode.id},{entity:newEntity!.slug}]}]);
 const play=await app.inject({method:'GET',url:`/api/creator/projects/${target}/playdata`,headers:other});expect(play.statusCode).toBe(200);
 expect(play.json().shots[newShot!.slug].thumbUrl).toBe(thumb);
 expect(play.json().shots[newShot!.slug].beats[0].frameUrl).toBe(thumb);
});
it('文件目录回填保留源快照引用的画布板图;回填后照样能改编',async()=>{
 const frame=await upload('frame');
 await db.update(cShots).set({board:{nodes:[{id:'node_file',kind:'image',asset:{assetId:frame}}],beats:[{beatId:'beat_original',refs:[{node:'node_file'}]}]}}).where(and(eq(cShots.projectId,id),eq(cShots.slug,shot)));
 expect((await publish()).statusCode).toBe(201);
 const [v1]=await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId,id));
 const blobId=v1!.sourceSnapshot!.files.find(f=>f.assetId===frame)!.blobId;
 // 参考图不进发布包,只在文件清单里
 expect(fileUrls(v1!.bundle).some(u=>v1!.fileManifest!.find(m=>m.blobId===blobId)!.url===u)).toBe(false);
 await backfillFiles(db,storage);
 const [after]=await db.select().from(cProjectVersions).where(eq(cProjectVersions.id,v1!.id));
 expect(after!.fileManifest!.some(m=>m.blobId===blobId)).toBe(true);
 expect((await remix()).statusCode).toBe(201);
});
it('结局信息(ADR-063)进发布包;改编后关键选择分镜指向新分镜;指向不存在的分镜发布时被拦',async()=>{
 const key=(await request('POST','/shots',{title:'关键'})).json().id as string;
 expect((await request('PUT','/graph',{baseVersion:1,graph:{nodes:[{id:'start',kind:'start'},{id:'key',kind:'shot',shot:key},{id:'end',kind:'ending',shot}],edges:[{from:'start',to:'key'},{from:'key',to:'end'}]}})).statusCode).toBe(200);
 expect((await shotSave({ending:{tone:'bad',hintShot:'shot_missing'}})).statusCode).toBe(200);
 const missing=await publish();expect(missing.statusCode).toBe(400);expect(missing.json().message).toContain('关键选择所在分镜不存在');
 expect((await shotSave({ending:{tone:'bad',hint:'回到灯楼下再想想',hintShot:key}})).statusCode).toBe(200);
 expect((await publish()).statusCode).toBe(201);
 const [v1]=await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId,id));
 expect((v1!.bundle as any).shots[shot].ending).toEqual({tone:'bad',hint:'回到灯楼下再想想',hintShot:key});
 expect((v1!.bundle as any).shots[key].ending).toBeUndefined();
 const copied=await remix();expect(copied.statusCode).toBe(201);const target=copied.json().projectId as string;
 const rows=await db.select().from(cShots).where(eq(cShots.projectId,target));
 const newKey=rows.find(r=>r.title==='关键')!.slug,newEnd=rows.find(r=>r.title==='结局')!;
 expect(newKey).not.toBe(key);expect((newEnd.doc as any).ending).toEqual({tone:'bad',hint:'回到灯楼下再想想',hintShot:newKey});
 expect((await shotSave({ending:null})).statusCode).toBe(200);
 expect(((await db.select().from(cShots).where(and(eq(cShots.projectId,id),eq(cShots.slug,shot))))[0]!.doc as any).ending).toBeUndefined();
});
it('图鉴资料(ADR-063)进发布包并补缺省;改编后相关条目指向新实体;相关条目不在设定集被拒',async()=>{
 const jade=(await request('POST','/codex',{type:'item',name:'玉佩',profile:''})).json().slug as string;
 expect((await request('PATCH',`/codex/${entity}`,{baseRevision:2,player:{related:['ent_missing']}})).statusCode).toBe(400);
 const saved=await request('PATCH',`/codex/${entity}`,{baseRevision:2,player:{title:' 主角 ',intro:'',aliases:['小角','小角'],related:[jade]}});
 expect(saved.statusCode,saved.body).toBe(200);expect(saved.json().player).toEqual({title:'主角',aliases:['小角'],related:[jade]});
 expect((await publish()).statusCode).toBe(201);
 const [v1]=await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId,id));
 const codex=(v1!.bundle as any).codex as Array<{id:string;player:unknown}>;
 expect(codex.find(e=>e.id===entity)!.player).toEqual({visible:true,announce:true,title:'主角',aliases:['小角'],related:[jade]});
 expect(codex.find(e=>e.id===jade)!.player).toEqual({visible:true,announce:true});
 const copied=await remix();expect(copied.statusCode).toBe(201);const target=copied.json().projectId as string;
 const rows=await db.select().from(cCodexEntities).where(eq(cCodexEntities.projectId,target));
 const newJade=rows.find(r=>r.name==='玉佩')!.slug,newRole=rows.find(r=>r.name==='角色')!;
 expect(newJade).not.toBe(jade);expect((newRole.doc as any).player.related).toEqual([newJade]);
 expect((await request('PATCH',`/codex/${entity}`,{baseRevision:3,player:null})).statusCode).toBe(200);
 expect(((await db.select().from(cCodexEntities).where(and(eq(cCodexEntities.projectId,id),eq(cCodexEntities.slug,entity))))[0]!.doc as any).player).toBeUndefined();
});
it('人名题卡(ADR-063 C6):只能用人物(发布时检查);进发布包;改编后指向新实体',async()=>{
 const jade=(await request('POST','/codex',{type:'item',name:'玉佩',profile:''})).json().slug as string;
 const beat=(card:unknown)=>({id:'beat_original',durationMs:2000,description:'@角色 发布时内容',card});
 for(const [card,message] of [[{entity:'ent_missing'},'人名题卡的人物不在设定集中'],[{entity:jade},'人名题卡只能用人物']] as const){
  expect((await shotSave({beats:[beat(card)]})).statusCode).toBe(200);
  const bad=await publish();expect(bad.statusCode).toBe(400);expect(bad.json().message).toContain(message);
 }
 expect(opsProblems(await shotSave({beats:[beat({entity,title:'一二三四五六七八九十一二三四五六七八九十一'})]},{strict:false}))).toEqual([expect.objectContaining({status:'rejected',rule:'shape'})]);
 const saved=await shotSave({beats:[beat({entity,title:'新任女官'})]});expect(saved.statusCode,saved.body).toBe(200);
 expect((await publish()).statusCode).toBe(201);
 const [v1]=await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId,id));
 expect((v1!.bundle as any).shots[shot].beats[0].card).toEqual({entity,title:'新任女官'});
 const copied=await remix();expect(copied.statusCode).toBe(201);const target=copied.json().projectId as string;
 const role=(await db.select().from(cCodexEntities).where(eq(cCodexEntities.projectId,target))).find(r=>r.name==='角色')!.slug;
 const [copiedShot]=await db.select().from(cShots).where(eq(cShots.projectId,target));
 expect(role).not.toBe(entity);expect((copiedShot!.doc as any).beats[0].card).toEqual({entity:role,title:'新任女官'});
});
it('回响(ADR-063 C7):说话人须是人物(发布时检查);进发布包;改编后指向新实体',async()=>{
 const jade=(await request('POST','/codex',{type:'item',name:'玉佩',profile:''})).json().slug as string;
 expect((await shotSave({echoes:[{speaker:jade,text:'……'}]})).statusCode).toBe(200);
 const bad=await publish();expect(bad.statusCode).toBe(400);expect(bad.json().message).toContain('回响只能由人物来说');
 const saved=await shotSave({echoes:[{speaker:entity,text:'灯楼下,我等过你。'}]});expect(saved.statusCode,saved.body).toBe(200);
 expect((await publish()).statusCode).toBe(201);
 const [v1]=await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId,id));
 expect((v1!.bundle as any).shots[shot].echoes).toEqual([{speaker:entity,text:'灯楼下,我等过你。'}]);
 const copied=await remix();expect(copied.statusCode).toBe(201);const target=copied.json().projectId as string;
 const role=(await db.select().from(cCodexEntities).where(eq(cCodexEntities.projectId,target))).find(r=>r.name==='角色')!.slug;
 const [copiedShot]=await db.select().from(cShots).where(eq(cShots.projectId,target));
 expect(role).not.toBe(entity);expect((copiedShot!.doc as any).echoes).toEqual([{speaker:role,text:'灯楼下,我等过你。'}]);
});
it('画卷背景(ADR-063 C9):改编后背景指向复制出的新资产',async()=>{
 expect((await request('PATCH','/storylines/main',{backdrop:{landscape:{assetId:asset}}})).statusCode).toBe(200);
 expect((await publish()).statusCode).toBe(201);
 const copied=await remix();expect(copied.statusCode).toBe(201);const target=copied.json().projectId as string;
 const [line]=await db.select().from(cStoryboardMaps).where(eq(cStoryboardMaps.projectId,target));
 const [copiedAsset]=await db.select().from(cAssets).where(eq(cAssets.projectId,target));
 expect(line!.backdrop).toEqual({landscape:{assetId:copiedAsset!.id}});expect(copiedAsset!.id).not.toBe(asset);
 const play=await app.inject({method:'GET',url:`/api/creator/projects/${target}/playdata`,headers:other});expect(play.json().storylines[0].backdrop.landscape).toEqual(expect.any(String));
});
it('待机画面(ADR-063 C8):改编后片段引用的拍与锚定拍一起指向新拍',async()=>{
 const card={id:'card_idle',anchorBeat:'beat_original',narration:'',options:[{id:'o1',label:'进',effects:[]},{id:'o2',label:'退',effects:[]}],idle:{clips:[{src:{beat:'beat_original'},from:0.5,to:2}]}};
 const saved=await shotSave({choices:[card]});expect(saved.statusCode,saved.body).toBe(200);
 expect((await publish()).statusCode).toBe(201);
 const copied=await remix();expect(copied.statusCode).toBe(201);const target=copied.json().projectId as string;
 const [copiedShot]=await db.select().from(cShots).where(eq(cShots.projectId,target));
 const c=(copiedShot!.doc as any).choices[0];
 expect(c.anchorBeat).not.toBe('beat_original');
 expect(c.idle).toEqual({clips:[{src:{beat:c.anchorBeat},from:0.5,to:2}]});
});
it('图鉴名称(ADR-063 C3)归一后保存;进发布包与源快照;改编复制;剧本往返;全空恢复默认',async()=>{
 expect((await request('PATCH','',{baseRevision:2,codexLabels:{title:'一二三四五六七八九'}})).statusCode).toBe(400);
 const saved=await request('PATCH','',{baseRevision:2,codexLabels:{title:' 风华录 ',character:'人物志',item:''}});
 expect(saved.statusCode,saved.body).toBe(200);expect(saved.json().codexLabels).toEqual({title:'风华录',character:'人物志'});
 expect((await publish()).statusCode).toBe(201);
 const [v1]=await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId,id));
 expect((v1!.bundle as any).codexLabels).toEqual({title:'风华录',character:'人物志'});
 expect(v1!.sourceSnapshot!.project.codexLabels).toEqual({title:'风华录',character:'人物志'});
 const copied=await remix();expect(copied.statusCode).toBe(201);
 const [target]=await db.select().from(cProjects).where(eq(cProjects.id,copied.json().projectId));
 expect(target!.codexLabels).toEqual({title:'风华录',character:'人物志'});
 const exported=await request('GET','/script');expect(exported.statusCode).toBe(200);
 expect(exported.json().project.codexLabels).toEqual({title:'风华录',character:'人物志'});
 expect((await request('PATCH','',{baseRevision:3,codexLabels:{title:'  '}})).statusCode).toBe(200);
 expect((await db.select().from(cProjects).where(eq(cProjects.id,id)))[0]!.codexLabels).toBeNull();
 const play=(await request('GET','/playdata')).json();expect(play).not.toHaveProperty('codexLabels');
});
it('标题图(ADR-073):校验是本作品的图片;详情回 URL;进发布包与文件清单;改编指向复制出的新资产;可清除',async()=>{
 expect((await request('PATCH','',{baseRevision:2,titleImageAssetId:randomUUID()})).statusCode).toBe(400);
 const set=await request('PATCH','',{baseRevision:2,titleImageAssetId:asset});expect(set.statusCode).toBe(200);
 expect(set.json()).toMatchObject({titleImageAssetId:asset});expect(set.json().titleImageUrl).toEqual(expect.any(String));
 expect((await publish()).statusCode).toBe(201);
 const [v]=await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId,id));
 expect((v!.bundle as any).meta.titleImageUrl).toBe(set.json().titleImageUrl);
 expect(v!.fileManifest!.some(f=>f.url===set.json().titleImageUrl)).toBe(true);expect(v!.sourceSnapshot!.project.titleImageAssetId).toBe(asset);
 const copied=await remix();expect(copied.statusCode).toBe(201);
 const [target]=await db.select().from(cProjects).where(eq(cProjects.id,copied.json().projectId));
 const [copy]=await db.select().from(cAssets).where(eq(cAssets.projectId,target!.id));
 expect(target!.titleImageAssetId).toBe(copy!.id);expect(target!.coverAssetId).toBe(copy!.id);
 const cleared=await request('PATCH','',{baseRevision:set.json().revision,titleImageAssetId:null});expect(cleared.statusCode).toBe(200);
 expect(cleared.json()).toMatchObject({titleImageAssetId:null,titleImageUrl:null});
});
it('标题画面的视频与配乐(ADR-102):校验种类与采纳;详情回 URL;进发布包、文件清单与剧本;删除被拦;改编指向新资产;可清除',async()=>{
 const add=async(kind:'video'|'audio',ext:string,adopted=true)=>{
  const assetId=randomUUID(),key=`title/${assetId}.${ext}`,bytes=Buffer.from(`${kind}-${assetId}`);await storage.put(key,bytes);
  await db.insert(cAssets).values({id:assetId,projectId:id,kind,source:'upload',backend:'local',adopted,status:'ready',storageKey:key,size:bytes.length,mime:kind==='video'?'video/mp4':'audio/mpeg',provenance:{}});
  const [row]=await db.select().from(cAssets).where(eq(cAssets.id,assetId));await ensureAssetFiles(db,storage,row!);return assetId;
 };
 const video=await add('video','mp4'),music=await add('audio','mp3'),loose=await add('video','mp4',false);
 for (const bad of [{titleVideoAssetId:randomUUID()},{titleVideoAssetId:music},{titleVideoAssetId:asset},{titleMusicAssetId:video},{titleVideoAssetId:loose}])
  expect((await request('PATCH','',{baseRevision:2,...bad})).statusCode).toBe(400);
 const set=await request('PATCH','',{baseRevision:2,titleVideoAssetId:video,titleMusicAssetId:music});expect(set.statusCode,set.body).toBe(200);
 const {titleVideoUrl,titleMusicUrl}=set.json();expect(titleVideoUrl).toContain(video);expect(titleMusicUrl).toContain(music);
 expect((await request('GET','/playdata')).json().meta).toMatchObject({titleVideoUrl,titleMusicUrl});
 expect((await publish()).statusCode).toBe(201);
 const [v]=await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId,id));
 expect((v!.bundle as any).meta).toMatchObject({titleVideoUrl,titleMusicUrl});
 for (const url of [titleVideoUrl,titleMusicUrl]) expect(v!.fileManifest!.some(f=>f.url===url)).toBe(true);
 expect(v!.sourceSnapshot!.project).toMatchObject({titleVideoAssetId:video,titleMusicAssetId:music});
 expect((await request('GET','/script')).json().project).toMatchObject({titleVideoAssetId:video,titleMusicAssetId:music});
 for (const used of [video,music]) expect((await request('DELETE',`/assets/${used}`)).statusCode).toBe(409);
 const copied=await remix();expect(copied.statusCode,copied.body).toBe(201);
 const [target]=await db.select().from(cProjects).where(eq(cProjects.id,copied.json().projectId));
 const copies=await db.select().from(cAssets).where(eq(cAssets.projectId,target!.id));
 expect(target!.titleVideoAssetId).toBe(copies.find(a=>a.kind==='video')!.id);expect(target!.titleMusicAssetId).toBe(copies.find(a=>a.kind==='audio')!.id);
 const cleared=await request('PATCH','',{baseRevision:set.json().revision,titleVideoAssetId:null,titleMusicAssetId:null});expect(cleared.statusCode).toBe(200);
 expect(cleared.json()).toMatchObject({titleVideoAssetId:null,titleVideoUrl:null,titleMusicAssetId:null,titleMusicUrl:null});
});
