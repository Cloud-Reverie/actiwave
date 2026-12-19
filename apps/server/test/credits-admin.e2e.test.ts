/**
 * 后台的套餐与额度池(ADR-085):新用户默认套餐、换套餐、改套餐(预览 + 按差额加减)、赠送与收回、补偿、
 * 额度池类型与挑池顺序、归档规则、售价设置。测试库各文件共用,改过的全局配置在结束时放回原样。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDb } from '@actiwave/db/node';
import { cAiCreditMoves, cAiPlans, cAiPools, cAiPoolTypes } from '@actiwave/db';
import { GiftListSchema, MyCreditsSchema, NewUserConfigSchema, PlanDetailSchema, PlanPreviewSchema, PoolTypesSchema, UserCreditsSchema, UserPlanPreviewSchema } from '@actiwave/api';
import { createTestApp } from './app';
import { truncateUsers, uniqueUsername } from './helpers';
import { cost, createChannel, createModel } from './ai-fixtures';
import { planId, poolTypeId, resetControl } from './credit-fixtures';
import { UsersRepository } from '../src/modules/users/users.repository';
import { CasbinService } from '../src/common/casbin/casbin.service';

const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>;
type Person = { id: string; username: string; headers: Record<string, string> };
let a: Person, b: Person, reader: Person;
let creationPool: string, assistantPool: string, betaPlan: string, plan: string;
let savedOrders: { manual: string[]; assistant: string[] };
const createdTypes: string[] = [];
const createdPlans: string[] = [];

async function register(prefix: string, creator: boolean): Promise<Person> {
  const username = uniqueUsername(prefix);
  const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, password: 'password123' } });
  const headers = { authorization: `Bearer ${r.json().accessToken}` };
  if (creator) expect((await app.inject({ method: 'POST', url: '/api/users/me/become-creator', headers, payload: {} })).statusCode).toBe(201);
  return { id: r.json().user.id, username, headers };
}
const get = (url: string, headers = admin) => app.inject({ method: 'GET', url, headers });
const send = (method: 'POST' | 'PUT' | 'PATCH', url: string, payload: object, headers = admin) => app.inject({ method, url, headers, payload });
const credits = async (p: Person) => MyCreditsSchema.parse((await get('/api/creator/credits', p.headers)).json());
const userCredits = async (p: Person) => UserCreditsSchema.parse((await get(`/api/admin/ai/users/${p.id}/credits`)).json());
const balance = async (p: Person, name: string) => (await credits(p)).pools.filter((x) => x.name === name && x.source === 'plan').reduce((n, x) => n + x.balanceMpt, 0);
/** 模拟花掉一些点数(直接记一笔变动) */
async function spend(p: Person, typeId: string, amountMpt: number, source: 'plan' | 'gift' = 'plan') {
  const [pool] = await db.select().from(cAiPools).where(and(eq(cAiPools.userId, p.id), eq(cAiPools.poolTypeId, typeId), eq(cAiPools.source, source), isNull(cAiPools.revokedAt)));
  await db.insert(cAiCreditMoves).values({ poolId: pool!.id, kind: 'adjust', amountMpt: -amountMpt, note: '测试:模拟用掉' });
}

beforeAll(async () => {
  await truncateUsers(); app = await createTestApp();
  await resetControl(db);
  const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: uniqueUsername('credits_admin'), password: 'password123' } });
  admin = { authorization: `Bearer ${r.json().accessToken}` };
  await app.get(UsersRepository).grantRole(r.json().user.id, 'admin'); await app.get(CasbinService).reload();
  a = await register('credits_a', true); b = await register('credits_b', true); reader = await register('credits_reader', false);
  [creationPool, assistantPool, betaPlan] = [await poolTypeId(db, '创作池'), await poolTypeId(db, '秘书池'), await planId(db, '内测创作者')];
  savedOrders = PoolTypesSchema.parse((await get('/api/admin/ai/pool-types')).json()).pickOrders;
});
afterAll(async () => {
  await send('PUT', '/api/admin/ai/new-user', { planId: betaPlan, reason: '测试结束放回' });
  for (const initiator of ['manual', 'assistant'] as const) await send('PUT', `/api/admin/ai/pick-orders/${initiator}`, { poolTypeIds: savedOrders[initiator] });
  await send('PUT', '/api/admin/ai/price-settings', { saleCoefficientPermille: 1000, usdRatePermille: 7000 });
  await truncateUsers();
  await resetControl(db);
  if (createdPlans.length) await db.delete(cAiPlans).where(inArray(cAiPlans.id, createdPlans));
  if (createdTypes.length) await db.delete(cAiPoolTypes).where(inArray(cAiPoolTypes.id, createdTypes));
  await app.close(); await db.$client.end();
});

describe('套餐与额度池(后台)', () => {
  it('开通创作者时加入新用户默认套餐;没开通的没有套餐;创作端看得到每个额度池和能用的点数', async () => {
    const mine = await credits(a);
    expect(mine.plan?.name).toBe('内测创作者');
    expect(mine.pools.find((p) => p.name === '创作池')).toMatchObject({ source: 'plan', grantedMpt: 715_000, balanceMpt: 715_000, period: 'daily', manualRank: 0, assistantRank: 0 });
    expect(mine.pools.find((p) => p.name === '秘书池')).toMatchObject({ balanceMpt: 715_000, manualRank: null, assistantRank: 1 });
    expect(mine.pools.find((p) => p.kind === 'compensation')).toMatchObject({ name: '常驻补偿池', balanceMpt: 0, expiresAt: null });
    expect(mine).toMatchObject({ generateMpt: 715_000, assistantMpt: 1_430_000 });
    expect(mine.nextResetAt).not.toBeNull();
    const detail = await userCredits(a);
    expect(detail.user).toMatchObject({ id: a.id, creator: true });
    expect(detail.changes[0]!.summary).toContain('加入新用户默认套餐「内测创作者」');
    expect(await userCredits(reader)).toMatchObject({ plan: null, pools: [], user: { creator: false } });
    expect((await get('/api/creator/credits', reader.headers)).statusCode).toBe(403);
    const config = NewUserConfigSchema.parse((await get('/api/admin/ai/new-user')).json());
    expect(config).toMatchObject({ planId: betaPlan, creators: 2, others: 2, recentCreators: 2 });
    for (const url of ['/api/admin/ai/plans', '/api/admin/ai/pool-types', '/api/admin/ai/gifts', `/api/admin/ai/users/${a.id}/credits`]) {
      expect((await get(url, a.headers)).statusCode).toBe(403);
    }
  });

  it('换套餐:预览写清两边都有、作废和新发的池子;执行后按新套餐的点数补发或扣减差额,常驻补偿池不变', async () => {
    await credits(b);
    const created = await send('POST', '/api/admin/ai/plans', { name: `测试套餐-${Date.now()}`, discountPermille: 1000, reason: '后台验收',
      pools: [{ poolTypeId: creationPool, pointsMpt: 10_000, period: 'daily', discountPermille: 1000 }] });
    expect(created.statusCode).toBe(201);
    plan = created.json().id; createdPlans.push(plan);
    const preview = UserPlanPreviewSchema.parse((await send('POST', '/api/admin/ai/user-plans/preview', { userIds: [a.id, b.id], planId: plan })).json());
    expect(preview).toMatchObject({ users: 2, unchanged: 0 });
    expect(preview.rows.map((r) => [r.name, r.change, r.deltaMpt])).toEqual([
      ['创作池', 'both', 2 * (10_000 - 715_000)], ['秘书池', 'removed', -2 * 715_000], ['常驻补偿池', 'kept', 0],
    ]);
    expect((await send('PUT', '/api/admin/ai/user-plans', { userIds: [a.id, b.id], planId: plan, reason: '后台验收' })).json()).toEqual({ changed: 2 });
    const mine = await credits(a);
    expect(mine.plan?.id).toBe(plan);
    expect(mine.pools.map((p) => [p.name, p.balanceMpt])).toEqual(expect.arrayContaining([['创作池', 10_000], ['常驻补偿池', 0]]));
    expect(mine.pools).toHaveLength(2);
    expect((await userCredits(a)).changes[0]!.summary).toMatch(/^换套餐：「内测创作者」 → 「测试套餐-/);
    // 已经在这个套餐里的人不动
    expect((await send('PUT', '/api/admin/ai/user-plans', { userIds: [a.id], planId: plan, reason: '后台验收' })).json()).toEqual({ changed: 0 });
  });

  it('改套餐:预览写清每人怎么变;保存后本期已发的按差额加减(减到 0 为止),额度池折扣立刻改,记一条改动', async () => {
    await spend(a, creationPool, 8000); // a 剩 2 点,b 还有 10 点
    const input = { name: `测试套餐-改-${Date.now()}`, note: '验收用', discountPermille: 900, pools: [
      { poolTypeId: creationPool, pointsMpt: 4000, period: 'daily', discountPermille: 800 },
      { poolTypeId: assistantPool, pointsMpt: 3000, period: 'weekly', discountPermille: 1000 },
    ] };
    const preview = PlanPreviewSchema.parse((await send('POST', `/api/admin/ai/plans/${plan}/preview`, input)).json());
    expect(preview.members).toBe(2);
    expect(preview.rows.map((r) => [r.name, r.change, r.issued, r.perUserMpt, r.totalMpt])).toEqual([
      ['创作池', 'decrease', 2, -6000, -2000 - 6000], ['秘书池', 'add', 0, 3000, 6000],
    ]);
    expect(preview.other).toEqual(expect.arrayContaining([expect.stringContaining('名称'), '备注已修改', expect.stringContaining('套餐折扣')]));
    // 原因必填;同一个额度池只能出现一次;常驻补偿池不能放进套餐
    expect((await send('PUT', `/api/admin/ai/plans/${plan}`, input)).statusCode).toBe(400);
    expect((await send('PUT', `/api/admin/ai/plans/${plan}`, { ...input, reason: '验收', pools: [input.pools[0], input.pools[0]] })).statusCode).toBe(400);
    const comp = (await db.select().from(cAiPoolTypes).where(eq(cAiPoolTypes.kind, 'compensation')))[0]!.id;
    expect((await send('PUT', `/api/admin/ai/plans/${plan}`, { ...input, reason: '验收', pools: [{ ...input.pools[0], poolTypeId: comp }] })).statusCode).toBe(400);
    expect((await send('PUT', `/api/admin/ai/plans/${plan}`, { ...input, reason: '验收' }, a.headers)).statusCode).toBe(403);

    expect((await send('PUT', `/api/admin/ai/plans/${plan}`, { ...input, reason: '验收' })).statusCode).toBe(200);
    expect(await balance(a, '创作池')).toBe(0);
    expect(await balance(b, '创作池')).toBe(4000);
    // 新加的秘书池本期就发(按周)
    expect((await credits(b)).pools.find((p) => p.name === '秘书池')).toMatchObject({ grantedMpt: 3000, period: 'weekly' });
    expect((await credits(b)).pools.find((p) => p.name === '创作池')).toMatchObject({ discountPermille: 800 });
    const detail = PlanDetailSchema.parse((await get(`/api/admin/ai/plans/${plan}`)).json());
    expect(detail).toMatchObject({ name: input.name, note: '验收用', discountPermille: 900, members: 2 });
    expect(detail.memberPage.items.map((m) => m.user.id).sort()).toEqual([a.id, b.id].sort());
    expect(detail.changes[0]).toMatchObject({ target: 'plan', reason: '验收', affectedUsers: 2, affectedMpt: -8000 });
    expect(detail.changes[0]!.summary).toContain('「创作池」10.0 点 → 4.0 点');
    // 加点:每人加差额
    expect((await send('PUT', `/api/admin/ai/plans/${plan}`, { ...input, reason: '验收加点', pools: [{ ...input.pools[0], pointsMpt: 9000 }, input.pools[1]] })).statusCode).toBe(200);
    expect(await balance(a, '创作池')).toBe(5000);
    expect(await balance(b, '创作池')).toBe(9000);
  });

  it('赠送:预览认出用户名、算出最高成本;发放后每人一个独立池,立刻能用;收回只收没花的,不能收两次', async () => {
    const payload = { poolTypeId: creationPool, target: { kind: 'users', usernames: [a.username, 'nobody_here'] }, pointsMpt: 3000, expiresDays: 7, discountPermille: 500 };
    const preview = (await send('POST', '/api/admin/ai/gifts/preview', payload)).json();
    // 3 点 = 0.03 美元 = 0.21 元;五折时用满要花两倍
    expect(preview).toMatchObject({ unknown: ['nobody_here'], totalMpt: 3000, maxCostMilli: 420, users: [{ id: a.id }] });
    expect((await send('POST', '/api/admin/ai/gifts', { ...payload, reason: '新春活动' })).statusCode).toBe(400);
    const sent = await send('POST', '/api/admin/ai/gifts', { ...payload, target: { kind: 'users', usernames: [`@${a.username}`] }, reason: '新春活动' });
    expect(sent.statusCode).toBe(201);
    expect(sent.json()).toMatchObject({ users: 1 });
    const giftPool = (await credits(a)).pools.find((p) => p.source === 'gift');
    expect(giftPool).toMatchObject({ name: '创作池', balanceMpt: 3000, discountPermille: 500, reason: '新春活动' });
    expect((await credits(a)).generateMpt).toBe(5000 + 3000);
    await spend(a, creationPool, 1000, 'gift');
    let list = GiftListSchema.parse((await get('/api/admin/ai/gifts')).json());
    expect(list.items.find((g) => g.changeId === sent.json().changeId)).toMatchObject({ kind: 'gift', users: 1, perUserMpt: 3000, usedMpt: 1000, remainingMpt: 2000,
      userName: expect.any(String), revokedAt: null });
    expect((await send('POST', `/api/admin/ai/gifts/${sent.json().changeId}/revoke`, { reason: '发错了' })).statusCode).toBe(200);
    expect((await credits(a)).pools.some((p) => p.source === 'gift')).toBe(false);
    list = GiftListSchema.parse((await get('/api/admin/ai/gifts')).json());
    expect(list.items.find((g) => g.changeId === sent.json().changeId)!.revokedAt).not.toBeNull();
    expect((await send('POST', `/api/admin/ai/gifts/${sent.json().changeId}/revoke`, { reason: '再收一次' })).statusCode).toBe(400);
    // 按套餐发:套餐里的每个人一份
    const byPlan = await send('POST', '/api/admin/ai/gifts', { ...payload, target: { kind: 'plan', planId: plan }, expiresDays: null, discountPermille: 1000, reason: '全员补贴' });
    expect(byPlan.json()).toMatchObject({ users: 2 });
  });

  it('补偿:加到用户的常驻补偿池,记在用户详情和赠送与补偿里', async () => {
    expect((await send('POST', `/api/admin/ai/users/${b.id}/compensation`, { pointsMpt: 2500, reason: '生成失败补偿' })).statusCode).toBe(200);
    expect((await send('POST', `/api/admin/ai/users/${b.id}/compensation`, { pointsMpt: 0, reason: '零点' })).statusCode).toBe(400);
    expect((await credits(b)).pools.find((p) => p.kind === 'compensation')).toMatchObject({ balanceMpt: 2500 });
    expect((await userCredits(b)).changes[0]).toMatchObject({ target: 'compensation', reason: '生成失败补偿', affectedMpt: 2500 });
    const list = GiftListSchema.parse((await get('/api/admin/ai/gifts')).json());
    expect(list.items[0]).toMatchObject({ kind: 'compensation', perUserMpt: 2500, users: 1 });
  });

  it('额度池类型:新建自动排进两张挑池顺序;能改挑池顺序;被套餐包含的不能归档;常驻补偿池不能改', async () => {
    expect((await send('POST', '/api/admin/ai/pool-types', { name: '不存在的技能池', skills: ['no.such.skill'], models: null })).statusCode).toBe(400);
    const created = await send('POST', '/api/admin/ai/pool-types', { name: `活动池-${Date.now()}`, skills: ['shot.beat.frame', 'video.beat'], models: null });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string; createdTypes.push(id);
    let types = PoolTypesSchema.parse((await get('/api/admin/ai/pool-types')).json());
    expect(types.pickOrders.manual.at(-1)).toBe(id);
    expect(types.pickOrders.assistant.at(-1)).toBe(id);
    const reordered = [id, ...types.pickOrders.manual.filter((x) => x !== id)];
    expect((await send('PUT', '/api/admin/ai/pick-orders/manual', { poolTypeIds: reordered })).statusCode).toBe(200);
    expect((await send('PUT', '/api/admin/ai/pick-orders/manual', { poolTypeIds: [id, id] })).statusCode).toBe(400);
    types = PoolTypesSchema.parse((await get('/api/admin/ai/pool-types')).json());
    expect(types.pickOrders.manual[0]).toBe(id);
    expect(types.items.find((t) => t.name === '创作池')!.plans.map((p) => p.id)).toEqual(expect.arrayContaining([betaPlan, plan]));
    expect((await send('POST', `/api/admin/ai/pool-types/${creationPool}/archive`, {})).statusCode).toBe(400);
    const comp = types.items.find((t) => t.kind === 'compensation')!;
    expect((await send('PATCH', `/api/admin/ai/pool-types/${comp.id}`, { name: '改名', skills: ['shot.beat.frame'], models: null })).statusCode).toBe(400);
    expect((await send('PATCH', `/api/admin/ai/pool-types/${id}`, { name: `活动池-改-${Date.now()}`, skills: ['shot.beat.frame'], models: null })).statusCode).toBe(200);
    expect((await send('POST', `/api/admin/ai/pool-types/${id}/archive`, {})).statusCode).toBe(200);
    types = PoolTypesSchema.parse((await get('/api/admin/ai/pool-types')).json());
    expect(types.items.find((t) => t.id === id)).toMatchObject({ skills: ['shot.beat.frame'], archivedAt: expect.any(String) });
    expect(types.pickOrders.manual).not.toContain(id);
    expect((await send('POST', `/api/admin/ai/pool-types/${id}/restore`, {})).statusCode).toBe(200);
    types = PoolTypesSchema.parse((await get('/api/admin/ai/pool-types')).json());
    expect(types.pickOrders.manual).toContain(id);
  });

  it('新用户配置与归档:改默认套餐只影响之后开通的;默认套餐和有人在用的套餐不能归档;归档的不能换进去', async () => {
    expect((await send('PUT', '/api/admin/ai/new-user', { planId: plan, reason: '验收' })).statusCode).toBe(200);
    const late = await register('credits_late', true);
    expect((await credits(late)).plan?.id).toBe(plan);
    expect((await credits(a)).plan?.id).toBe(plan);
    expect(NewUserConfigSchema.parse((await get('/api/admin/ai/new-user')).json()).changes[0]!.summary).toContain('只影响之后开通的创作者');
    expect((await send('POST', `/api/admin/ai/plans/${plan}/archive`, {})).json().message).toContain('新用户默认套餐');
    expect((await send('PUT', '/api/admin/ai/new-user', { planId: betaPlan, reason: '放回' })).statusCode).toBe(200);
    const busy = await send('POST', `/api/admin/ai/plans/${plan}/archive`, {});
    expect(busy.statusCode).toBe(400);
    expect(busy.json().message).toContain('还有 3 人');
    const emptyName = `空套餐-${Date.now()}`;
    const empty = await send('POST', '/api/admin/ai/plans', { name: emptyName, discountPermille: 1000, reason: '验收', pools: [] });
    const emptyId = empty.json().id as string; createdPlans.push(emptyId);
    expect((await send('POST', `/api/admin/ai/plans/${emptyId}/archive`, {})).statusCode).toBe(200);
    expect((await send('PUT', '/api/admin/ai/user-plans', { userIds: [a.id], planId: emptyId, reason: '验收' })).statusCode).toBe(400);
    expect((await send('PUT', '/api/admin/ai/new-user', { planId: emptyId, reason: '验收' })).statusCode).toBe(400);
    expect((await send('POST', `/api/admin/ai/plans/${emptyId}/restore`, {})).statusCode).toBe(200);
    expect((await send('POST', '/api/admin/ai/plans', { name: emptyName, discountPermille: 1000, reason: '验收', pools: [] })).statusCode).toBe(409);
  });

  it('售价设置:改默认售价系数后按系数定价的模型出新版售价;非管理员 403', async () => {
    const channelId = await createChannel(app, admin, { protocol: 'mock', baseUrl: 'https://mock.local' });
    const key = await createModel(app, admin, { channelId, upstream: 'price-image', modality: 'image', cost: cost.image(70) });
    const model = async () => ((await get('/api/admin/ai/models')).json().items as Array<{ key: string; sale: unknown; saleVersion: string }>).find((m) => m.key === key)!;
    const before = await model();
    expect((await send('PUT', '/api/admin/ai/price-settings', { saleCoefficientPermille: 1500, usdRatePermille: 7000 }, a.headers)).statusCode).toBe(403);
    const r = await send('PUT', '/api/admin/ai/price-settings', { saleCoefficientPermille: 1500, usdRatePermille: 7000 });
    expect(r.statusCode).toBe(200);
    expect(r.json().repriced).toBeGreaterThan(0);
    const after = await model();
    expect(after.saleVersion).not.toBe(before.saleVersion);
    expect(after.sale).not.toEqual(before.sale);
    expect((await get('/api/admin/ai/price-settings')).json()).toEqual({ saleCoefficientPermille: 1500, usdRatePermille: 7000 });
  });

  it('模型售价:手填出新版,价目版本倒序带改动人;折扣有效期能存能清;对照渠道账单没有接口时只有平台记录', async () => {
    const channelId = await createChannel(app, admin, { protocol: 'mock', baseUrl: 'https://mock.local' });
    const key = await createModel(app, admin, { channelId, upstream: 'price-chat', modality: 'chat', cost: cost.chat(2, 8) });
    const sale = [{ unit: 'input_mtok', price: 40_000 }, { unit: 'output_mtok', price: 150_000 }];
    const until = '2027-01-31T05:00:00.000Z';
    expect((await send('PATCH', `/api/admin/ai/models/${key}`, { priceMode: 'manual', sale, discountPermille: 800, discountUntil: until })).statusCode).toBe(200);
    const listed = async () => ((await get('/api/admin/ai/models')).json().items as Array<{ key: string; discountPermille: number; discountUntil: string | null }>).find((m) => m.key === key)!;
    expect(await listed()).toMatchObject({ discountPermille: 800, discountUntil: until });
    const versions = (await get(`/api/admin/ai/models/${key}/prices`)).json().items as Array<{ mode: string; table: unknown; coefficientPermille: number | null; createdBy: string | null }>;
    expect(versions[0]).toMatchObject({ mode: 'manual', table: sale, coefficientPermille: null });
    expect(versions[0]!.createdBy).not.toBeNull();
    expect(versions.at(-1)).toMatchObject({ mode: 'coefficient' });
    expect((await get(`/api/admin/ai/models/${key}/prices`, a.headers)).statusCode).toBe(403);
    expect((await send('PATCH', `/api/admin/ai/models/${key}`, { discountUntil: null })).statusCode).toBe(200);
    expect((await listed()).discountUntil).toBeNull();
    const month = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 7);
    const bill = (await get(`/api/admin/ai/usage/bills/models/${key}?month=${month}`)).json();
    expect(bill).toMatchObject({ month, billApi: false, bill: null, recorded: { calls: 0, costMicro: 0 } });
    expect((await get(`/api/admin/ai/usage/bills/models/no-such-model?month=${month}`)).statusCode).toBe(404);
  });
});
