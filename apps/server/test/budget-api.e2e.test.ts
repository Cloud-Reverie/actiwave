import { afterAll, beforeAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDb } from '@actiwave/db/node';
import { cBudgetControl, cBudgetReservations, cBudgetAdjustments, cGenerationExecutions, cLlmBudgets, cLlmRoutes, cLlmUsage } from '@actiwave/db';
import { BudgetSnapshotSchema } from '@actiwave/api';
import { createTestApp } from './app';
import { truncateUsers } from './helpers';
import { UsersRepository } from '../src/modules/users/users.repository';
import { CasbinService } from '../src/common/casbin/casbin.service';
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication, admin: Record<string, string>, creator: Record<string,string>, projectId: string, userId: string;
let imageModel: string, providerId: string, chatModel: string, operationId: string, lineSlug: string;
// 受理一张图走剧情线画卷背景(第 2B 期起没有任意 skill 的生成接口);路由表各测试文件共用,结束时放回原样
const skill = 'storyline.backdrop';
let savedRoute: typeof cLlmRoutes.$inferSelect | undefined;
beforeAll(async () => {
  await truncateUsers(); app = await createTestApp();
  [savedRoute] = await db.select().from(cLlmRoutes).where(eq(cLlmRoutes.skill, skill));
  for (const role of ['admin', 'creator'] as const) {
    const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: `budget_${role}_${Date.now()}`, password: 'password123' } });
    const headers = { authorization: `Bearer ${r.json().accessToken}` };
    await app.get(UsersRepository).grantRole(r.json().user.id, role); await app.get(CasbinService).reload();
    if (role === 'admin') admin = headers; else { creator = headers; userId = r.json().user.id; }
  }
  const p = await app.inject({ method: 'POST', url: '/api/creator/projects', headers: creator, payload: { title: '预算 API 验收' } }); projectId = p.json().id;
  lineSlug = (await app.inject({ method: 'POST', url: `/api/creator/projects/${projectId}/storylines`, headers: creator, payload: { title: '预算线' } })).json().slug;
  const provider = await app.inject({ method: 'POST', url: '/api/admin/llm/providers', headers: admin, payload: { name: randomUUID(), type: 'mock', baseUrl: 'https://mock.local', apiKey: 'mock-only' } }); providerId = provider.json().id;
  for (const modality of ['image', 'chat']) {
    const m = await app.inject({ method: 'POST', url: '/api/admin/llm/models', headers: admin, payload: { providerId, model: `same-${modality}`, modality } });
    if (modality === 'image') imageModel = m.json().id; else chatModel = m.json().id;
  }
  await app.inject({ method: 'PUT', url: '/api/admin/llm/routes', headers: admin, payload: { skill, modelId: imageModel } });
  await app.inject({ method: 'PUT', url: '/api/admin/llm/routes', headers: admin, payload: { skill: 'codex.entity.character.profile.expand', modelId: chatModel, maxTokens: 100 } });
  await app.inject({ method: 'PUT', url: '/api/admin/llm/budget-control', headers: admin, payload: { mode: 'enforce', inflightLimitMilli: 1000 } });
  await db.insert(cLlmBudgets).values({ scope: 'user', scopeKey: userId, period: 'daily', limitMilli: 500 });
});
afterAll(async () => {
  await db.update(cBudgetControl).set({ mode: 'shadow', inflightLimitMilli: 50_000 });
  await db.delete(cLlmRoutes).where(eq(cLlmRoutes.skill, skill));
  if (savedRoute) await db.insert(cLlmRoutes).values(savedRoute);
  await app.close(); await db.$client.end();
});
const image = () => app.inject({ method: 'POST', url: `/api/creator/projects/${projectId}/storylines/${lineSlug}/backdrop`, headers: creator, payload: { orientation: 'landscape' } });
it('未配置价格拒绝受理,管理员可配置;非管理员不能改价/核账', async () => {
  const r = await image(); expect(r.statusCode).toBe(503); expect(r.json().message).toMatch(/价格/);
  expect(await db.select().from(cBudgetReservations)).toHaveLength(0);
  const denied = await app.inject({ method: 'PATCH', url: `/api/admin/llm/models/${imageModel}/pricing`, headers: creator, payload: { pricePerImageMilli: 0 } }); expect(denied.statusCode).toBe(403);
  const price = await app.inject({ method: 'PATCH', url: `/api/admin/llm/models/${imageModel}/pricing`, headers: admin, payload: { pricePerImageMilli: 100 } }); expect(price.statusCode).toBe(200);
  const accepted = await image(); expect(accepted.statusCode).toBe(201);
  const [op] = await db.select().from(cGenerationExecutions); operationId = op!.id;
  expect(op).toMatchObject({ providerId, modelId: imageModel, context: { pricePerImageMilli: 100 } });
});
it('创作端可见规则来源/结算/预占/余额;价格变更不改已受理任务', async () => {
  const r = await app.inject({ method: 'GET', url: '/api/creator/tasks/quota', headers: creator }); expect(r.statusCode).toBe(200);
  const snapshot = BudgetSnapshotSchema.parse(r.json());
  expect(snapshot.items.find(r => r.scope === 'user')).toMatchObject({ spentMilli: 0, heldMilli: 100, availableMilli: 400 });
  await app.inject({ method: 'PATCH', url: `/api/admin/llm/models/${imageModel}/pricing`, headers: admin, payload: { pricePerImageMilli: 999 } });
  const denied = await image(); expect(denied.statusCode).toBe(403);
  expect((await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, operationId)))[0]!.context!.pricePerImageMilli).toBe(100);
});
it('普通 SSE skill 也通过预占并同步结算,不是旁路异步 usage', async () => {
  await app.inject({ method: 'PATCH', url: `/api/admin/llm/models/${chatModel}/pricing`, headers: admin, payload: { pricePromptMilli: 1, priceCompletionMilli: 1 } });
  const r = await app.inject({ method: 'POST', url: `/api/creator/projects/${projectId}/ai/codex.entity.character.profile.expand`, headers: creator, payload: { input: { name: 'fixture', profile: 'fictional profile' } } });
  expect(r.statusCode).toBe(200); expect(r.body).toContain('"type":"done"');
  const usage = await db.select().from(cLlmUsage); expect(usage).toHaveLength(1); expect(usage[0]!.operationId).toBeTruthy();
});
it('管理员核对未决费用,重复回执只追加一条调整;普通用户不能读取待核对列表', async () => {
  await db.update(cBudgetReservations).set({ status: 'needs_reconciliation', reason: '响应丢失,请核对' }).where(eq(cBudgetReservations.operationId, operationId));
  const list = await app.inject({ method: 'GET', url: '/api/admin/llm/reconciliation', headers: admin }); expect(list.statusCode).toBe(200); expect(list.json().items.some((r: { operationId: string }) => r.operationId === operationId)).toBe(true);
  expect((await app.inject({ method: 'GET', url: '/api/admin/llm/reconciliation', headers: creator })).statusCode).toBe(403);
  const payload = { actualMilli: 77, reason: '已核对渠道账单,费用77毫元', idempotencyKey: randomUUID() };
  for (let i = 0; i < 2; i++) expect((await app.inject({ method: 'POST', url: `/api/admin/llm/reconciliation/${operationId}`, headers: admin, payload })).statusCode).toBe(200);
  expect(await db.select().from(cBudgetAdjustments)).toHaveLength(1);
  expect((await db.select().from(cLlmUsage).where(eq(cLlmUsage.operationId, operationId)))[0]!.costMilli).toBe(77);
});
it('管理员可改窗口限额(已有则更新、没有则新建);非管理员 403;platform 不能带 scopeKey', async () => {
  const put = (headers: Record<string, string>, payload: object) => app.inject({ method: 'PUT', url: '/api/admin/llm/budgets', headers, payload });
  expect((await put(creator, { scope: 'user', scopeKey: userId, period: 'daily', limitMilli: 9000 })).statusCode).toBe(403);
  expect((await put(admin, { scope: 'platform', scopeKey: 'x', period: 'daily', limitMilli: 9000 })).statusCode).toBe(400);
  expect((await put(admin, { scope: 'user', scopeKey: userId, period: 'daily', limitMilli: 9000 })).statusCode).toBe(200);
  const rows = await db.select().from(cLlmBudgets).where(eq(cLlmBudgets.scopeKey, userId));
  expect(rows).toHaveLength(1); expect(rows[0]!.limitMilli).toBe(9000);
  expect((await put(admin, { scope: 'user', scopeKey: userId, period: 'weekly', limitMilli: 20000 })).statusCode).toBe(200);
  const snap = BudgetSnapshotSchema.parse((await app.inject({ method: 'GET', url: '/api/creator/tasks/quota', headers: creator })).json());
  expect(snap.items.filter(r => r.scope === 'user').map(r => [r.period, r.limitMilli])).toEqual(expect.arrayContaining([['daily', 9000], ['weekly', 20000]]));
});
