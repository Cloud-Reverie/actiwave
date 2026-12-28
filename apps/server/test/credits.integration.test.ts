/**
 * 点数与额度池(ADR-085):挑池顺序、一笔不拆、指定额度池、两种发起方、限定模型、扣成负数、未交付退还、套餐池懒发放、
 * 跟着默认走的生成点数不够换下一个模型。直接调 @actiwave/db 的受理与挑池,不经 HTTP。
 */
import { afterAll, beforeEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { createDb } from '@actiwave/db/node';
import { cAiChannels, cAiCreditMoves, cAiLedger, cAiModels, cAiPickOrders, cAiPlanPools, cAiPlans, cAiPools, cAiPoolTypes, cAiUserPlans,
  cGenerationExecutions, cProjects, users, type GenerationContext } from '@actiwave/db';
import type { PriceTable } from '@actiwave/db/price';
import { BudgetError, markReservation, recordCost, reserve, reserveGeneration, settle, type CallOrigin } from '@actiwave/db/budget';
import { compensationPool, ensurePlanPools, moveCredits, periodWindow, pickPool } from '@actiwave/db/credits';
import { truncateUsers } from './helpers';
import { joinPlan, poolBalance, poolTypeId, resetControl } from './credit-fixtures';
import { snapshotSkill, writeSkillModels } from './ai-fixtures';
import { SKILL_CATALOG } from '@actiwave/db/skills';

const db = createDb(process.env.DATABASE_URL!, 10);
const DAY = 86_400_000;
/** 出首帧:在创作池里;写视频提示词:文本技能,在创作池和秘书池里 */
const IMAGE = 'shot.beat.frame', TEXT = 'shot.beat.videoprompt';
const mpt = (milli: number) => Math.ceil((milli * 100_000) / 7000);
const created = { plans: [] as string[], types: [] as string[] };
let userId: string, projectId: string, context: GenerationContext;

async function channelWithModel(modality: 'chat' | 'image', cost: PriceTable) {
  const [channel] = await db.insert(cAiChannels).values({ name: `点数-${randomUUID()}`, protocol: 'mock', baseUrl: '', apiKeyEnc: 'fixture' }).returning();
  const key = `credits-${randomUUID().slice(0, 8)}`;
  await db.insert(cAiModels).values({ key, name: key, modality, channelId: channel!.id, upstream: key, cost, costVersion: JSON.stringify(cost) });
  return { channelId: channel!.id, modelKey: key };
}
/** 建一个套餐(名字带随机尾巴,测试库各文件共用) */
async function makePlan(pools: Array<{ type: string; points: number; period?: 'daily' | 'weekly' | 'monthly'; discount?: number }>, discountPermille = 1000) {
  const [plan] = await db.insert(cAiPlans).values({ name: `点数测试-${randomUUID().slice(0, 8)}`, discountPermille }).returning();
  created.plans.push(plan!.id);
  for (const [position, p] of pools.entries()) {
    await db.insert(cAiPlanPools).values({ planId: plan!.id, poolTypeId: await poolTypeId(db, p.type), pointsMpt: p.points, period: p.period ?? 'daily',
      discountPermille: p.discount ?? 1000, position });
  }
  await db.insert(cAiUserPlans).values({ userId, planId: plan!.id }).onConflictDoUpdate({ target: cAiUserPlans.userId, set: { planId: plan!.id } });
  return plan!.id;
}
/** 建一个独立池用的额度池类型,加到手动发起挑池顺序的末尾(常驻补偿池之前) */
async function makeGiftType(skills: string[]) {
  const [type] = await db.insert(cAiPoolTypes).values({ name: `活动池-${randomUUID().slice(0, 6)}`, skills }).returning();
  created.types.push(type!.id);
  const [last] = await db.select({ n: sql<number>`coalesce(max(${cAiPickOrders.position}), -1)::int` }).from(cAiPickOrders).where(eq(cAiPickOrders.initiator, 'manual'));
  await db.insert(cAiPickOrders).values({ initiator: 'manual', poolTypeId: type!.id, position: last!.n + 1 });
  return type!;
}
async function gift(typeId: string, points: number, discountPermille = 1000) {
  const [pool] = await db.insert(cAiPools).values({ userId, poolTypeId: typeId, source: 'gift', grantedMpt: points, discountPermille,
    expiresAt: new Date(Date.now() + 7 * DAY), reason: '测试赠送' }).returning();
  return pool!;
}
async function compensate(points: number) {
  await db.transaction(async (tx) => moveCredits(tx, { poolId: (await compensationPool(tx, userId)).id, kind: 'adjust', amountMpt: points, note: '测试补偿' }));
}
async function accept(input: { quote?: number; skill?: string; origin?: CallOrigin; poolTypeId?: string; at?: Date } = {}) {
  const skill = input.skill ?? IMAGE;
  return db.transaction(async (tx) => {
    const [op] = await tx.insert(cGenerationExecutions).values({ projectId, input: { skill } }).returning();
    return reserve(tx, { callId: op!.id, payerId: userId, projectId, skill, kind: skill === IMAGE ? 'image' : 'chat', quote: input.quote ?? 100, context,
      origin: input.origin ?? 'manual', poolTypeId: input.poolTypeId, acceptedAt: input.at });
  });
}
const rejected = (p: Promise<unknown>) => p.then(() => { throw new Error('应当被拒绝'); }, (e: unknown) => { expect(e).toBeInstanceOf(BudgetError); return e as BudgetError; });
const typeName = async (id: string | null) => id ? (await db.select({ name: cAiPoolTypes.name }).from(cAiPoolTypes).where(eq(cAiPoolTypes.id, id)))[0]!.name : null;

beforeEach(async () => {
  await truncateUsers();
  await resetControl(db, { mode: 'enforce' });
  const [u] = await db.insert(users).values({ username: randomUUID(), nickname: 'credits', passwordHash: 'fixture' }).returning(); userId = u!.id;
  const [p] = await db.insert(cProjects).values({ ownerId: userId, title: 'credits' }).returning(); projectId = p!.id;
  const m = await channelWithModel('chat', [{ unit: 'input_mtok', price: 1_000_000 }, { unit: 'output_mtok', price: 1_000_000 }]);
  context = { protocol: 'mock', baseUrl: '', upstream: m.modelKey, modelKey: m.modelKey, channelId: m.channelId, currency: 'CNY',
    cost: [{ unit: 'input_mtok', price: 1_000_000 }, { unit: 'output_mtok', price: 1_000_000 }], costVersion: 'v1' };
});
afterAll(async () => {
  await truncateUsers();
  await resetControl(db);
  if (created.plans.length) await db.delete(cAiPlans).where(inArray(cAiPlans.id, created.plans));
  if (created.types.length) await db.delete(cAiPoolTypes).where(inArray(cAiPoolTypes.id, created.types));
  await db.$client.end();
});

it('迁移 0053 的额度池覆盖技能清单里的每个技能;媒体只在创作池,文本在创作池和秘书池,小秘书对话只在秘书池', async () => {
  const types = await db.select().from(cAiPoolTypes).where(inArray(cAiPoolTypes.name, ['创作池', '秘书池', '秘书池·免费']));
  const holds = (key: string) => types.filter((t) => t.skills.includes(key)).map((t) => t.name).sort();
  for (const skill of SKILL_CATALOG) expect(holds(skill.key), skill.key).not.toEqual([]);
  for (const skill of SKILL_CATALOG) {
    if (skill.category === 'image' || skill.category === 'video' || skill.category === 'voice') expect(holds(skill.key), skill.key).toEqual(['创作池']);
    if (skill.category === 'text') expect(holds(skill.key), skill.key).toEqual(['创作池', '秘书池']);
  }
  expect(holds('assistant.chat')).toEqual(['秘书池', '秘书池·免费']);
});

it('手动发起按挑池顺序:创作池 → 赠送池 → 常驻补偿池;一笔不拆,前面的不够就换下一个,都不够时拒绝并说明差多少', async () => {
  await makePlan([{ type: '创作池', points: 2000 }]);
  const giftType = await makeGiftType([IMAGE]);
  await gift(giftType.id, 1500, 500);
  await compensate(3000);
  const one = mpt(100); // 1429
  const picks = [];
  for (let i = 0; i < 4; i++) picks.push(await accept());
  expect(await Promise.all(picks.map((r) => typeName(r.poolTypeId)))).toEqual(['创作池', giftType.name, giftType.name, '常驻补偿池']);
  // 赠送池打五折:1.429 点只扣 0.715 点;折扣受理时冻结在账本上
  expect(picks[1]).toMatchObject({ listMpt: one, heldMpt: 715, poolDiscountPermille: 500, planDiscountPermille: 1000 });
  expect(await poolBalance(db, userId, '创作池')).toBe(2000 - one);
  expect(await poolBalance(db, userId, giftType.name)).toBe(1500 - 2 * 715);
  expect(await poolBalance(db, userId, '常驻补偿池')).toBe(3000 - one);
  // 2.858 点:剩下的三个池子(0.571、0.070、1.571 点)单个都不够,一笔不拆 → 拒绝,按余额最多的常驻补偿池算差额
  const e = await rejected(accept({ quote: 200 }));
  expect(e).toMatchObject({ status: 403, code: 'credits', detail: { shortMpt: mpt(200) - (3000 - one) } });
  expect(e.message).toContain('常驻补偿池');
  expect(e.message).toContain('单笔不拆分扣除');
  expect(await db.select().from(cAiLedger)).toHaveLength(4);
});

it('指定额度池类型:只用这一种,不够时拒绝并说明;不在发起方的挑池顺序里或不能用于这个技能时改为自动挑', async () => {
  await joinPlan(db, userId, '内测创作者');
  const giftType = await makeGiftType([IMAGE]);
  await gift(giftType.id, 1500);
  expect(await typeName((await accept({ poolTypeId: giftType.id })).poolTypeId)).toBe(giftType.name);
  const e = await rejected(accept({ poolTypeId: giftType.id }));
  expect(e).toMatchObject({ code: 'credits', detail: { shortMpt: mpt(100) - (1500 - mpt(100)) } });
  expect(e.message).toContain(`所选的${giftType.name}余额不足`);
  // 秘书池不在手动发起的挑池顺序里:当作没指定
  expect(await typeName((await accept({ poolTypeId: await poolTypeId(db, '秘书池') })).poolTypeId)).toBe('创作池');
  expect(await poolBalance(db, userId, '秘书池')).toBe(715_000);
});

it('小秘书发起:文本技能先扣创作池、不够再扣秘书池;小秘书自己的对话只扣秘书池;手动发起用不了秘书池', async () => {
  await makePlan([{ type: '创作池', points: 1000 }, { type: '秘书池', points: 715_000 }]);
  expect(await typeName((await accept({ skill: TEXT, origin: 'assistant', quote: 10 })).poolTypeId)).toBe('创作池');
  expect(await typeName((await accept({ skill: TEXT, origin: 'assistant', quote: 100 })).poolTypeId)).toBe('秘书池');
  expect(await typeName((await accept({ skill: 'assistant.chat', origin: 'assistant', quote: 10 })).poolTypeId)).toBe('秘书池');
  expect(await poolBalance(db, userId, '创作池')).toBe(1000 - mpt(10));
  expect(await poolBalance(db, userId, '秘书池')).toBe(715_000 - mpt(100) - mpt(10));
  const e = await rejected(accept({ skill: 'assistant.chat', origin: 'manual', quote: 10 }));
  expect(e.message).toContain('没有可用的额度池');
});

it('额度池限定模型:秘书池·免费只能用于指定的便宜模型', async () => {
  await joinPlan(db, userId, '免费');
  const pick = (modelKey: string) => db.transaction((tx) => pickPool(tx, { userId, initiator: 'assistant', skill: 'assistant.chat', modelKey, listMpt: 100, modelDiscountPermille: 1000 }));
  expect((await pick('minimax-m3-1-flash')).picked?.option.type.name).toBe('秘书池·免费');
  const other = await pick('minimax-m4');
  expect(other.picked).toBeNull();
  expect(other.eligible.map((o) => o.type.name)).not.toContain('秘书池·免费');
});

it('实际超过预估照实际扣,额度池可以扣成负数;负数的池子不能再发起', async () => {
  await makePlan([{ type: '创作池', points: 2000 }]);
  const r = await accept();
  await db.transaction((tx) => settle(tx, r.callId!, 300));
  const [row] = await db.select().from(cAiLedger).where(eq(cAiLedger.callId, r.callId!));
  expect(row).toMatchObject({ status: 'settled', costMilli: 300, chargedMpt: mpt(300) });
  expect(await poolBalance(db, userId, '创作池')).toBe(2000 - mpt(300));
  const e = await rejected(accept({ quote: 1 }));
  expect(e.code).toBe('credits');
});

it('未交付退还:原额度池已过期时整笔退进常驻补偿池', async () => {
  await joinPlan(db, userId, '内测创作者');
  const yesterday = new Date(periodWindow('daily').start.getTime() - DAY / 2);
  const r = await accept({ at: yesterday });
  const [pool] = await db.select().from(cAiPools).where(eq(cAiPools.id, r.poolId!));
  expect(pool!.expiresAt!.getTime()).toBe(periodWindow('daily').start.getTime());
  await db.transaction((tx) => recordCost(tx, r.callId!, 90));
  await db.transaction((tx) => markReservation(tx, r.callId!, 'undelivered', '产物地址已失效'));
  expect(await poolBalance(db, userId, '常驻补偿池')).toBe(mpt(100));
  const moves = await db.select().from(cAiCreditMoves).where(eq(cAiCreditMoves.callId, r.callId!));
  expect(moves.map((m) => [m.kind, m.amountMpt, m.poolId === r.poolId])).toEqual(expect.arrayContaining([['hold', -mpt(100), true], ['refund', mpt(100), false]]));
});

// 周一、1 号当天改周期时,新一期和已发的那份从同一刻开始,最容易漏发:日期写死,不跟着跑测试的日子变
it.each([
  ['周中改成按周', 'weekly', '2026-12-30T10:00:00Z', '2027-01-04T00:00:00Z'],
  ['周一改成按周', 'weekly', '2026-12-28T10:00:00Z', '2027-01-04T00:00:00Z'],
  ['1 号改成按月', 'monthly', '2026-12-01T10:00:00Z', '2027-01-01T00:00:00Z'],
] as const)('套餐池懒发放:同一期并发也只发一份;改周期后已发的到期前不动,到期后按新周期发(%s)', async (_, period, today, nextEnd) => {
  const now = new Date(today), tomorrow = new Date(periodWindow('daily', now).end.getTime() + 60_000);
  const planPools = () => db.select().from(cAiPools).where(and(eq(cAiPools.userId, userId), eq(cAiPools.source, 'plan'))).orderBy(cAiPools.startsAt);
  const issue = (at: Date) => Promise.all(Array.from({ length: 5 }, () => db.transaction((tx) => ensurePlanPools(tx, userId, at))));
  const plan = await makePlan([{ type: '创作池', points: 1000 }]);
  await issue(now);
  const first = await planPools();
  expect(first).toHaveLength(1);
  expect(first[0]).toMatchObject({ period: 'daily', grantedMpt: 1000, planId: plan, expiresAt: periodWindow('daily', now).end });
  await db.update(cAiPlanPools).set({ period, pointsMpt: 5000 }).where(eq(cAiPlanPools.planId, plan));
  await issue(now);
  expect(await planPools()).toEqual(first);
  await issue(tomorrow);
  const pools = await planPools();
  expect(pools).toHaveLength(2);
  expect(pools[0]).toEqual(first[0]);
  expect(pools[1]).toMatchObject({ period, grantedMpt: 5000, expiresAt: new Date(nextEnd) });
});

it('跟着技能默认走的生成:第一个模型点数不够时换下一个;创作者点名的模型不换', async () => {
  await makePlan([{ type: '创作池', points: 2000 }]);
  const pricey = await channelWithModel('image', [{ unit: 'image', price: 500_000 }]);
  const cheap = await channelWithModel('image', [{ unit: 'image', price: 50_000 }]);
  const restore = await snapshotSkill(db, IMAGE);
  try {
    await writeSkillModels(db, IMAGE, [pricey.modelKey, cheap.modelKey]);
    const run = async (input: Record<string, unknown>) => db.transaction(async (tx) => {
      const [op] = await tx.insert(cGenerationExecutions).values({ projectId, input: { skill: IMAGE, ...input } }).returning();
      return reserveGeneration(tx, op!, 'image');
    });
    const followed = await run({});
    expect(followed).toMatchObject({ modelKey: cheap.modelKey, channelId: cheap.channelId });
    expect((await db.select().from(cAiLedger).where(eq(cAiLedger.callId, followed.id)))[0]).toMatchObject({ modelKey: cheap.modelKey, heldMpt: mpt(50) });
    const e = await rejected(run({ modelKey: pricey.modelKey }));
    expect(e.code).toBe('credits');
    expect(await db.select().from(cAiLedger)).toHaveLength(1);
  } finally {
    await restore();
  }
});
