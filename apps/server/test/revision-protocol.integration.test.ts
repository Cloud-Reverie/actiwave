import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDb } from '@actiwave/db/node';
import { cAssets, cCodexEntities, cProjectHistory, cShots, cStoryboardMaps } from '@actiwave/db';
import { createTestApp } from './app';
import { truncateUsers } from './helpers';
import { storage } from '../src/infra/storage';
import { ProjectsRepository } from '../src/modules/projects/projects.repository';
const db = createDb(process.env.DATABASE_URL!, 3);
let app: NestFastifyApplication, headers: Record<string,string>, id: string;
beforeAll(async () => { app = await createTestApp(); });
beforeEach(async () => {
  await truncateUsers();
  const r = await app.inject({ method:'POST',url:'/api/auth/register',payload:{username:`rev_${randomUUID().slice(0,8)}`,password:'password123'} });
  headers={authorization:`Bearer ${r.json().accessToken}`};
  await app.inject({method:'POST',url:'/api/users/me/become-creator',headers});
  const p=await app.inject({method:'POST',url:'/api/creator/projects',headers,payload:{title:'revision'}});id=p.json().id;
});
afterAll(async()=>{await app.close();await db.$client.end();});
const call=(method:any,suffix:string,payload?:any)=>app.inject({method,url:`/api/creator/projects/${id}${suffix}`,headers,payload});
it('同一作品版本并发修改恰好一个成功;旧客户端缺版本得到明确400',async()=>{
  const replies=await Promise.all(['one','two'].map(title=>call('PATCH','',{title,baseRevision:1})));
  expect(replies.map(r=>r.statusCode).sort()).toEqual([200,409]);
  expect(replies.find(r=>r.statusCode===409)!.json().currentRevision).toBe(2);
  const missing=await call('PATCH','',{title:'old-client'});expect(missing.statusCode).toBe(400);expect(missing.body).toContain('基础版本');
  expect((await call('GET','')).json().revision).toBe(2);
});
it('整体分镜与单拍提示词竞争受同一版本保护,错误beatId不能按行号误写',async()=>{
  const shot=(await call('POST','/shots',{title:'shot'})).json();
  const doc=(await call('GET',`/shots/${shot.id}`)).json();
  const beats=[{...doc.shot.beats[0],id:'beat_shared'}];
  expect((await call('PATCH',`/shots/${shot.id}`,{baseRevision:1,beats})).statusCode).toBe(200);
  const vp={shotPrompt:'server-prompt',motionPrompt:'motion',origin:'template',edited:false};
  const responses=await Promise.all([
    call('PATCH',`/shots/${shot.id}`,{baseRevision:2,beats:[{...beats[0],description:'whole-doc'}]}),
    call('PUT',`/shots/${shot.id}/beats/beat_shared/videoprompt`,{baseRevision:2,videoprompt:vp}),
  ]);
  expect(responses.map(r=>r.statusCode).sort()).toEqual([200,409]);
  const current=(await call('GET',`/shots/${shot.id}`)).json();expect(current.revision).toBe(3);
  if(responses[0]!.statusCode===200)expect(current.shot.beats[0].description).toBe('whole-doc');else expect(current.shot.beats[0].videoprompt.shotPrompt).toBe('server-prompt');
  expect((await call('PUT',`/shots/${shot.id}/beats/nonexistent/videoprompt?beatIndex=0`,{baseRevision:3,videoprompt:vp})).statusCode).toBe(404);
});
it('采纳槽位与简介更新竞争不会丢字段,旧实体版本不能覆盖采纳引用',async()=>{
  const entity=(await call('POST','/codex',{type:'character',name:'角色',profile:'original'})).json();
  const assetId=randomUUID(),key=`${id}/tmp/${assetId}.png`;
  await storage.put(key,new Uint8Array([1,2,3]));
  await db.insert(cAssets).values({id:assetId,projectId:id,kind:'image',status:'ready',storageKey:key,provenance:{entitySlug:entity.slug,slot:'portrait'}});
  const responses=await Promise.all([call('POST',`/assets/${assetId}/adopt`),call('PATCH',`/codex/${entity.slug}`,{baseRevision:1,profile:'new-profile'})]);
  expect(responses[0]!.statusCode).toBe(200);expect([200,409]).toContain(responses[1]!.statusCode);
  const [row]=await db.select().from(cCodexEntities).where(eq(cCodexEntities.projectId,id));
  const doc=row!.doc as any;expect(doc.visual.slots[0].asset.assetId).toBe(assetId);
  expect(doc.profile).toBe(responses[1]!.statusCode===200?'new-profile':'original');expect(row!.revision).toBeGreaterThan(1);
});
it('图保存失败不留幽灵历史,过期请求不增加历史行',async()=>{
  const end=(await call('POST','/shots',{title:'end'})).json().id;
  const graph={nodes:[{id:'start',kind:'start'},{id:'ending',kind:'ending',shot:end}],edges:[{from:'start',to:'ending'}]};
  expect((await call('PUT','/graph',{graph,baseVersion:0})).statusCode).toBe(200);
  const failed=vi.spyOn(ProjectsRepository.prototype,'saveGraph').mockResolvedValueOnce(undefined);
  expect((await call('PUT','/graph',{graph,baseVersion:1})).statusCode).toBe(409);failed.mockRestore();
  expect(await db.select().from(cProjectHistory)).toHaveLength(0);
  const outcomes=await Promise.all([call('PUT','/graph',{graph,baseVersion:1}),call('PUT','/graph',{graph,baseVersion:1})]);
  expect(outcomes.map(r=>r.statusCode).sort()).toEqual([200,409]);expect(await db.select().from(cProjectHistory)).toHaveLength(1);
});
it('两条剧情流并发删除至少保留一条;读不过严格校验的分镜GET报错且不改数据,显式迁移不碰分镜',async()=>{
  const a=(await call('POST','/storylines',{title:'a'})).json(),b=(await call('POST','/storylines',{title:'b'})).json();
  const deletes=await Promise.all([call('DELETE',`/storylines/${a.slug}`),call('DELETE',`/storylines/${b.slug}`)]);
  expect(deletes.map(r=>r.statusCode).sort()).toEqual([200,400]);expect(await db.select().from(cStoryboardMaps)).toHaveLength(1);
  const shot=(await call('POST','/shots',{title:'legacy'})).json();
  const legacy={id:shot.id,intent:'legacy',beats:[{kind:'narration',text:'old narration'}]};
  await db.update(cShots).set({doc:legacy}).where(eq(cShots.slug,shot.id));
  // 旧版分镜只由一次性内容迁移转换(ADR-079,见 content-migration.integration.test.ts);读取时不再兜底重建
  const read=await call('GET',`/shots/${shot.id}`);
  expect(read.statusCode).toBe(422);expect(read.json().message).toContain('没有做任何改动');
  expect((await db.select().from(cShots))[0]!.doc).toEqual(legacy);
  for(let i=0;i<2;i++)expect((await call('POST','/migrate-content')).statusCode).toBe(200);
  expect((await db.select().from(cShots))[0]).toMatchObject({doc:legacy,revision:1});
});

it('主角编排新线与绑定一起提交;后续候选校验失败整笔回滚',async()=>{
  const entity=(await call('POST','/codex',{type:'character',name:'人物'})).json();
  const failed=await call('POST','/cast',{baseRevision:1,candidates:[{character:entity.slug},{character:'missing_character'}]});
  expect(failed.statusCode).toBe(400);expect(await db.select().from(cStoryboardMaps)).toHaveLength(0);
  const saved=await call('POST','/cast',{baseRevision:1,candidates:[{character:entity.slug}]});
  expect(saved.statusCode).toBe(200);expect(saved.json().revision).toBe(2);expect(saved.json().selection.candidates[0].storyline).toBe(saved.json().storylines[0].slug);
});
