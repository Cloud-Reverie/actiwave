import { afterAll, beforeAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDb } from '@actiwave/db/node';
import { cAiAdjustments, cAiLedger, cGenerationExecutions } from '@actiwave/db';
import { FuseSchema, MyCreditsSchema } from '@actiwave/api';
import { createTestApp } from './app';
import { truncateUsers } from './helpers';
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from './ai-fixtures';
import { poolTypeId, resetControl } from './credit-fixtures';
import { UsersRepository } from '../src/modules/users/users.repository';
import { CasbinService } from '../src/common/casbin/casbin.service';
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication, admin: Record<string, string>, creator: Record<string,string>, projectId: string, userId: string;
let imageModel: string, channelId: string, chatModel: string, operationId: string, lineSlug: string, creationPool: string;
// 受理一张图走剧情线画卷背景(第 2B 期起没有任意 skill 的生成接口);技能配置各测试文件共用,结束时放回原样
const skill = 'storyline.backdrop';
let restoreSkill: () => Promise<void>;
/** 图片 100 毫元 = 0.1 元 → 按系数 1、汇率 7.000 折 1.429 点 */
const IMAGE_MPT = 1429;
beforeAll(async () => {
  await truncateUsers(); app = await createTestApp();
  restoreSkill = await snapshotSkill(db, skill);
  for (const role of ['admin', 'creator'] as const) {
    const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: `budget_${role}_${Date.now()}`, password: 'password123' } });
    const headers = { authorization: `Bearer ${r.json().accessToken}` };
    await app.get(UsersRepository).grantRole(r.json().user.id, role); await app.get(CasbinService).reload();
    if (role === 'admin') admin = headers; else { creator = headers; userId = r.json().user.id; }
  }
  const p = await app.inject({ method: 'POST', url: '/api/creator/projects', headers: creator, payload: { title: '预算 API 验收' } }); projectId = p.json().id;
  lineSlug = (await app.inject({ method: 'POST', url: `/api/creator/projects/${projectId}/storylines`, headers: creator, payload: { title: '预算线' } })).json().slug;
  channelId = await createChannel(app, admin, { protocol: 'mock', baseUrl: 'https://mock.local' });
  imageModel = await createModel(app, admin, { channelId, upstream: 'same-image', modality: 'image', cost: cost.image(100) });
  chatModel = await createModel(app, admin, { channelId, upstream: 'same-chat', modality: 'chat', cost: cost.chat(1, 1) });
  await setSkillModels(app, admin, skill, imageModel);
  await setSkillModels(app, admin, 'codex.entity.character.profile.expand', chatModel, { maxTokens: 100 });
  // 强制模式;创作者换到一个每天只有 2 点创作池的小套餐
  await resetControl(db, { mode: 'enforce' });
  creationPool = await poolTypeId(db, '创作池');
  const plan = await app.inject({ method: 'POST', url: '/api/admin/ai/plans', headers: admin,
    payload: { name: `预算小套餐 ${Date.now()}`, discountPermille: 1000, reason: '额度 API 验收', pools: [{ poolTypeId: creationPool, pointsMpt: 2000, period: 'daily', discountPermille: 1000 }] } });
  expect(plan.statusCode).toBe(201);
  const switched = await app.inject({ method: 'PUT', url: '/api/admin/ai/user-plans', headers: admin, payload: { userIds: [userId], planId: plan.json().id, reason: '额度 API 验收' } });
  expect(switched.json()).toEqual({ changed: 1 });
});
afterAll(async () => {
  await resetControl(db);
  await restoreSkill();
  await app.close(); await db.$client.end();
});
const image = () => app.inject({ method: 'POST', url: `/api/creator/projects/${projectId}/storylines/${lineSlug}/backdrop`, headers: creator, payload: { orientation: 'landscape' } });
const credits = async () => MyCreditsSchema.parse((await app.inject({ method: 'GET', url: '/api/creator/credits', headers: creator })).json());
it('价目不全的模型建不了;非管理员不能改价;受理时冻结渠道、模型、价目和售价,点数从创作池预占', async () => {
  const bad = await app.inject({ method: 'POST', url: '/api/admin/ai/models', headers: admin, payload: { key: `bad-${randomUUID().slice(0, 8)}`, name: 'bad', modality: 'image', channelId, upstream: 'bad-image', cost: [] } });
  expect(bad.statusCode).toBe(400);
  const denied = await app.inject({ method: 'PATCH', url: `/api/admin/ai/models/${imageModel}`, headers: creator, payload: { cost: cost.image(0) } }); expect(denied.statusCode).toBe(403);
  const accepted = await image(); expect(accepted.statusCode).toBe(201);
  const [op] = await db.select().from(cGenerationExecutions); operationId = op!.id;
  expect(op).toMatchObject({ channelId, modelKey: imageModel, context: { cost: cost.image(100), currency: 'CNY', upstream: 'same-image', modelKey: imageModel } });
  const [row] = await db.select().from(cAiLedger).where(eq(cAiLedger.callId, operationId));
  expect(row).toMatchObject({ status: 'held', poolTypeId: creationPool, listMpt: IMAGE_MPT, heldMpt: IMAGE_MPT, estimatedMilli: 100 });
});
it('创作端看得到套餐和每个额度池的余额(预占已扣);点数不够时 403 并说明差多少;价格变更不改已受理任务', async () => {
  const mine = await credits();
  expect(mine.plan?.name).toMatch(/^预算小套餐/);
  expect(mine.pools.find((p) => p.name === '创作池')).toMatchObject({ grantedMpt: 2000, balanceMpt: 2000 - IMAGE_MPT, source: 'plan', period: 'daily', manualRank: 0 });
  expect(mine.pools.find((p) => p.kind === 'compensation')).toMatchObject({ balanceMpt: 0, expiresAt: null });
  expect(mine.pools.some((p) => p.name === '秘书池')).toBe(false);
  expect(mine.generateMpt).toBe(2000 - IMAGE_MPT);
  expect((await app.inject({ method: 'PATCH', url: `/api/admin/ai/models/${imageModel}`, headers: admin, payload: { cost: cost.image(999) } })).statusCode).toBe(200);
  const denied = await image(); expect(denied.statusCode).toBe(403);
  expect(denied.json()).toMatchObject({ code: 'credits', message: expect.stringContaining('点') });
  expect(denied.json().shortMpt).toBeGreaterThan(0);
  expect((await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, operationId)))[0]!.context!.cost).toEqual(cost.image(100));
  expect((await credits()).generateMpt).toBe(2000 - IMAGE_MPT);
});
it('普通 SSE skill 也通过预占并同步结算,从创作池扣点', async () => {
  const before = (await credits()).generateMpt;
  const r = await app.inject({ method: 'POST', url: `/api/creator/projects/${projectId}/ai/codex.entity.character.profile.expand`, headers: creator, payload: { input: { name: 'fixture', profile: 'fictional profile' } } });
  expect(r.statusCode).toBe(200); expect(r.body).toContain('"type":"done"');
  const usage = await db.select().from(cAiLedger).where(eq(cAiLedger.kind, 'chat')); expect(usage).toHaveLength(1);
  expect(usage[0]).toMatchObject({ status: 'settled', payerId: userId, projectId, skill: 'codex.entity.character.profile.expand', origin: 'manual', poolTypeId: creationPool });
  expect(usage[0]!.callId).toBeTruthy();
  expect((await credits()).generateMpt).toBe(before - usage[0]!.chargedMpt!);
});
it('管理员核对未决费用,点数按同样比例结算;重复回执只追加一条调整;普通用户不能读取待核对列表', async () => {
  await db.update(cAiLedger).set({ status: 'needs_reconciliation', reason: '响应丢失,请核对' }).where(eq(cAiLedger.callId, operationId));
  const list = await app.inject({ method: 'GET', url: '/api/admin/ai/usage/pending', headers: admin }); expect(list.statusCode).toBe(200); expect(list.json().items.some((r: { callId: string }) => r.callId === operationId)).toBe(true);
  expect((await app.inject({ method: 'GET', url: '/api/admin/ai/usage/pending', headers: creator })).statusCode).toBe(403);
  const before = (await credits()).generateMpt;
  const payload = { outcome: 'settled', costMilli: 77, reason: '已核对渠道账单,费用77毫元', idempotencyKey: randomUUID() };
  for (let i = 0; i < 2; i++) expect((await app.inject({ method: 'POST', url: `/api/admin/ai/usage/pending/${operationId}`, headers: admin, payload })).statusCode).toBe(200);
  expect(await db.select().from(cAiAdjustments)).toHaveLength(1);
  // 1.429 点 × 77 / 100 = 1.101 点;预占的 1.429 点退回差额
  expect((await db.select().from(cAiLedger).where(eq(cAiLedger.callId, operationId)))[0]).toMatchObject({ status: 'settled', costMilli: 77, listMpt: 1101, chargedMpt: 1101 });
  expect((await credits()).generateMpt).toBe(before + IMAGE_MPT - 1101);
});
it('平台保险丝:非管理员 403、负数 400;管理员改了立即生效,超了 503 并记下触发和改动', async () => {
  const put = (headers: Record<string, string>, payload: object) => app.inject({ method: 'PUT', url: '/api/admin/ai/fuse', headers, payload });
  const fuse = { mode: 'enforce', manualDailyLimitMilli: 50, assistantDailyLimitMilli: 200_000, inflightLimitMilli: 50_000, alertNearLimit: true };
  expect((await put(creator, fuse)).statusCode).toBe(403);
  expect((await put(admin, { ...fuse, manualDailyLimitMilli: -1 })).statusCode).toBe(400);
  expect((await put(admin, fuse)).statusCode).toBe(200);
  // 今天手动发起已结算 77 毫元 + 文本,超过 50 毫元的上限
  const denied = await image(); expect(denied.statusCode).toBe(503);
  expect(denied.json()).toMatchObject({ code: 'fuse' });
  let state = FuseSchema.parse((await app.inject({ method: 'GET', url: '/api/admin/ai/fuse', headers: admin })).json());
  for (let i = 0; i < 20 && !state.trips.length; i++) {
    await new Promise((r) => setTimeout(r, 50));
    state = FuseSchema.parse((await app.inject({ method: 'GET', url: '/api/admin/ai/fuse', headers: admin })).json());
  }
  expect(state.items.find((i) => i.initiator === 'manual')).toMatchObject({ limitMilli: 50 });
  expect(state.items.find((i) => i.initiator === 'manual')!.spentMilli).toBeGreaterThanOrEqual(77);
  expect(state.trips).toEqual([expect.objectContaining({ fuse: 'manual', limitMilli: 50, count: 1 })]);
  expect(state.changes[0]).toMatchObject({ target: 'fuse' });
  expect((await app.inject({ method: 'GET', url: '/api/admin/ai/fuse', headers: creator })).statusCode).toBe(403);
});
