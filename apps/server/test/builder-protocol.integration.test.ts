import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { cAiChannels, cAiModels, cLlmRoutes, cBudgetReservations, cAssets, cProjects, cExportJobs, cGenerationExecutions, cProjectVersions } from '@actiwave/db';
import { createDb } from '@actiwave/db/node';
import { queue } from '../src/infra/queue';
import { storage } from '../src/infra/storage';
import { createTestApp } from './app';
import { truncateUsers } from './helpers';
import { recoverJobs } from '../../agent/src/jobs/recovery';

let app: NestFastifyApplication;
const db = createDb(process.env.DATABASE_URL!, 3);
const builder = { authorization: `Bearer ${process.env.BUILDER_TOKEN}` };
beforeAll(async () => { app = await createTestApp(); });
beforeEach(async () => {
  await truncateUsers();
  await db.execute(sql`delete from pgboss.job`);
});
afterAll(async () => { await app.close(); await db.$client.end(); });

async function fixture() {
  const reg = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: `u_${randomUUID().replaceAll("-", "").slice(0, 12)}`, password: 'password123' } });
  expect(reg.statusCode).toBe(201);
  const auth = { authorization: `Bearer ${reg.json().accessToken}` };
  await app.inject({ method: 'POST', url: '/api/users/me/become-creator', headers: auth });
  const p = await app.inject({ method: 'POST', url: '/api/creator/projects', headers: auth, payload: { title: '新草稿标题' } });
  expect(p.statusCode).toBe(201);
  const projectId = p.json().id as string;
  await db.insert(cProjectVersions).values({ projectId, version: 1, bundle: { meta: { title: '发布快照标题' } } });
  await db.update(cProjects).set({ publishedVersion: 1 }).where(eq(cProjects.id, projectId));
  return { projectId, auth };
}
async function create(projectId: string, headers: Record<string, string>) {
  return app.inject({ method: 'POST', url: `/api/creator/projects/${projectId}/exports`, headers, payload: {} });
}
async function claim() {
  const res = await app.inject({ method: 'GET', url: '/api/builder/tasks/next', headers: builder });
  expect(res.statusCode).toBe(200);
  return res.json().task as { jobId: string; projectId: string; version: number; leaseToken: string };
}
function result(jobId: string, leaseToken: string, status: 'done' | 'failed', bytes = Buffer.from('zip-one')) {
  const boundary = '---hardening-protocol';
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries({ jobId, leaseToken, status })) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  if (status === 'done') parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="app.zip"\r\nContent-Type: application/zip\r\n\r\n`), bytes, Buffer.from('\r\n'));
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return app.inject({ method: 'POST', url: '/api/builder/tasks/result', headers: { ...builder, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat(parts) });
}

it('二十次并发导出受理只有一个任务,其余明确 409', async () => {
  const f = await fixture();
  const responses = await Promise.all(Array.from({ length: 20 }, () => create(f.projectId, f.auth)));
  expect(responses.filter(r => r.statusCode === 201)).toHaveLength(1);
  expect(responses.filter(r => r.statusCode === 409)).toHaveLength(19);
  expect(await db.select().from(cExportJobs).where(eq(cExportJobs.projectId, f.projectId))).toHaveLength(1);
});

it('资产/执行记录/导出记录在入队异常或 null 时全部回滚', async () => {
  const f = await fixture();
  const [channel] = await db.insert(cAiChannels).values({ name: randomUUID(), protocol: 'mock', baseUrl: 'https://mock.local', apiKeyEnc: 'unused-before-call' }).returning();
  const [model] = await db.insert(cAiModels).values({ key: `builder-${randomUUID().slice(0, 8)}`, name: 'builder-image', modality: 'image', channelId: channel!.id,
    upstream: randomUUID(), cost: [{ unit: 'image', price: 0 }], costVersion: 'v0' }).returning();
  // 受理一张图走剧情线画卷背景;路由表各测试文件共用,这一条用完放回原样
  const skill = 'storyline.backdrop';
  const [saved] = await db.select().from(cLlmRoutes).where(eq(cLlmRoutes.skill, skill));
  await db.insert(cLlmRoutes).values({ skill, modelKey: model!.key }).onConflictDoUpdate({ target: cLlmRoutes.skill, set: { modelKey: model!.key } });
  const line = (await app.inject({ method: 'POST', url: `/api/creator/projects/${f.projectId}/storylines`, headers: f.auth, payload: { title: '回滚线' } })).json().slug;
  const send = vi.spyOn(queue, 'send').mockRejectedValueOnce(new Error('injected queue outage'));
  const image = await app.inject({ method: 'POST', url: `/api/creator/projects/${f.projectId}/storylines/${line}/backdrop`, headers: f.auth,
    payload: { orientation: 'landscape' } });
  await db.delete(cLlmRoutes).where(eq(cLlmRoutes.skill, skill));
  if (saved) await db.insert(cLlmRoutes).values(saved);
  expect(image.statusCode).toBe(503);
  expect(send).toHaveBeenCalledTimes(1);
  expect(await db.select().from(cBudgetReservations)).toHaveLength(0);
  expect(await db.select().from(cAssets).where(eq(cAssets.projectId, f.projectId))).toHaveLength(0);
  expect(await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.projectId, f.projectId))).toHaveLength(0);
  send.mockResolvedValueOnce(null);
  const exp = await create(f.projectId, f.auth);
  expect(exp.statusCode).toBe(503);
  expect(await db.select().from(cExportJobs).where(eq(cExportJobs.projectId, f.projectId))).toHaveLength(0);
  send.mockRestore();
});

it('租约过期重领后旧心跳/旧产物被拒绝,新回执幂等且不能 done→failed', async () => {
  const f = await fixture();
  await create(f.projectId, f.auth);
  const first = await claim();
  expect(first.leaseToken).toBeTruthy();
  const bundle = await app.inject({ method: 'GET', url: `/api/builder/tasks/${first.jobId}/bundle?leaseToken=${first.leaseToken}`, headers: builder });
  expect(bundle.json().title).toBe('发布快照标题');
  await db.update(cExportJobs).set({ leaseExpiresAt: new Date(0) }).where(eq(cExportJobs.id, first.jobId));
  await recoverJobs({ db, queue });
  const second = await claim();
  expect(second.jobId).toBe(first.jobId);
  expect(second.leaseToken).not.toBe(first.leaseToken);
  expect((await app.inject({ method: 'POST', url: '/api/builder/tasks/heartbeat', headers: builder, payload: first })).statusCode).toBe(409);
  expect((await result(first.jobId, first.leaseToken, 'done')).statusCode).toBe(409);
  const done = await result(second.jobId, second.leaseToken, 'done');
  expect(done.statusCode).toBe(200);
  const key = done.json().storageKey;
  const duplicate = await result(second.jobId, second.leaseToken, 'done', Buffer.from('must-not-overwrite'));
  expect(duplicate.statusCode).toBe(200);
  expect(duplicate.json().storageKey).toBe(key);
  expect(Buffer.from(await storage.get(key)).toString()).toBe('zip-one');
  expect((await result(second.jobId, second.leaseToken, 'failed')).statusCode).toBe(409);
  const check = await app.inject({ method: 'GET', url: `/api/builder/tasks/${second.jobId}/status?leaseToken=${second.leaseToken}`, headers: builder });
  expect(check.json()).toMatchObject({ status: 'done', storageKey: key });
});

it('构建机离线时保留已有投递,仅在投递丢失时并发恢复一次', async () => {
  const f = await fixture();
  const accepted = await create(f.projectId, f.auth);
  expect(accepted.statusCode).toBe(201);
  const id = accepted.json().id;
  const where = eq(cExportJobs.id, id);
  const [original] = await db.select().from(cExportJobs).where(where);
  await db.update(cExportJobs).set({ updatedAt: new Date(0) }).where(where);

  await Promise.all([recoverJobs({ db, queue }), recoverJobs({ db, queue })]);
  const [waiting] = await db.select().from(cExportJobs).where(where);
  expect(waiting?.queueJobId).toBe(original?.queueJobId);
  expect(waiting?.updatedAt.getTime()).toBe(0);
  const jobs = () => db.execute(sql`select id from pgboss.job where name='export.macos-app' and data->>'jobId'=${id}`);
  expect(await jobs()).toHaveLength(1);

  await db.execute(sql`delete from pgboss.job where name='export.macos-app' and id=${original!.queueJobId}`);
  await Promise.all([recoverJobs({ db, queue }), recoverJobs({ db, queue })]);
  const [recovered] = await db.select().from(cExportJobs).where(where);
  expect(recovered?.queueJobId).not.toBe(original?.queueJobId);
  expect(await jobs()).toEqual([{ id: recovered!.queueJobId }]);
  expect((await claim()).jobId).toBe(id);
});
