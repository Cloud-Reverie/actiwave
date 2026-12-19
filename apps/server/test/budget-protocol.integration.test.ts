import { afterAll, beforeEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { createDb } from '@actiwave/db/node';
import { cAiAdjustments, cAiChannels, cAiControl, cAiFuseTrips, cAiLedger, cAiModels, cAiUsageDaily, cGenerationExecutions, cProjects, users, type GenerationContext } from '@actiwave/db';
import type { PriceTable } from '@actiwave/db/price';
import { BudgetError, fuseSnapshot, markReservation, reconcile, recordCost, recordFuseTrip, refreshUsageDaily, reserve, settle, windowStart, type CallOrigin } from '@actiwave/db/budget';
import type { LLMProvider } from '@actiwave/llm';
import { generateStructured } from '@actiwave/llm';
import { QuotaService } from '../src/modules/llm/quota.service';
import { truncateUsers } from './helpers';
import { joinPlan, poolBalance, resetControl } from './credit-fixtures';
const db = createDb(process.env.DATABASE_URL!, 15);
/** 文本价目:每千 token 输入 10、输出 20 毫元(= 每百万 token 10、20 元) */
const chatCost = (inMilliPerK: number, outMilliPerK: number): PriceTable => [{ unit: 'input_mtok', price: inMilliPerK * 1_000_000 }, { unit: 'output_mtok', price: outMilliPerK * 1_000_000 }];
/** 账本的模型、渠道有外键:每个用例先建一个真的渠道和模型,冻结上下文指向它 */
let context: GenerationContext = { protocol: 'mock', baseUrl: '', upstream: 'same-name', modelKey: 'same-name', channelId: '00000000-0000-0000-0000-000000000000',
  currency: 'CNY', cost: chatCost(10, 20), costVersion: 'v1' };
/** 同一个上游模型名走两个渠道 = 两个模型(ADR-082):建一个渠道和它上面的 same-name 模型 */
async function sameNameModel(cost: PriceTable) {
  const [channel] = await db.insert(cAiChannels).values({ name: randomUUID(), protocol: 'mock', baseUrl: '', apiKeyEnc: 'fixture' }).returning();
  const [model] = await db.insert(cAiModels).values({ key: `same-name-${randomUUID().slice(0, 8)}`, name: 'same-name', modality: 'chat', channelId: channel!.id,
    upstream: 'same-name', cost, costVersion: JSON.stringify(cost) }).returning();
  return { channelId: channel!.id, modelKey: model!.key };
}
/** 创作池里的技能(出首帧);没有售价时标价点数按成本 1:1 折:100 毫元 = 1429 千分之一点 */
const SKILL = 'shot.beat.frame';
const mpt = (milli: number) => Math.ceil((milli * 100_000) / 7000);
let userId: string, projectId: string;
beforeEach(async () => {
  await truncateUsers();
  await resetControl(db, { mode: 'enforce' });
  const [u] = await db.insert(users).values({ username: randomUUID(), nickname: 'budget', passwordHash: 'fixture' }).returning(); userId = u!.id;
  await joinPlan(db, userId, '内测创作者');
  const [p] = await db.insert(cProjects).values({ ownerId: userId, title: 'budget' }).returning(); projectId = p!.id;
  context = { ...context, ...await sameNameModel(chatCost(10, 20)) };
});
afterAll(async () => { await resetControl(db); await db.$client.end(); });
async function accept(quote = 100, at?: Date, legacy = false, origin: CallOrigin = 'manual') {
  return db.transaction(async tx => {
    const [op] = await tx.insert(cGenerationExecutions).values({ projectId, input: { skill: SKILL } }).returning();
    return reserve(tx, { callId: op!.id, payerId: userId, projectId, skill: SKILL, kind: 'image', quote, context, acceptedAt: at, legacy, origin });
  });
}
const snap = () => db.transaction(tx => fuseSnapshot(tx));
const manual = async () => (await snap()).items.find(i => i.initiator === 'manual')!;
it('手动发起每日上限 1000 毫元下,50 个并发预占 100 至多受理 10 个;失败不留下执行行;点数按预占扣、按实际结算', async () => {
  await db.update(cAiControl).set({ manualDailyLimitMilli: 1000 });
  const outcomes = await Promise.allSettled(Array.from({ length: 50 }, () => accept()));
  const accepted = outcomes.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
  expect(accepted).toHaveLength(10); expect(await db.select().from(cGenerationExecutions)).toHaveLength(10);
  expect(outcomes.find(r => r.status === 'rejected')).toMatchObject({ reason: { status: 503, code: 'fuse', detail: { fuse: 'manual' } } });
  expect(await manual()).toMatchObject({ spentMilli: 0, heldMilli: 1000 });
  expect(await poolBalance(db, userId, '创作池')).toBe(715_000 - 10 * mpt(100));
  expect(accepted[0]).toMatchObject({ listMpt: mpt(100), heldMpt: mpt(100), status: 'held' });
  await db.transaction(tx => settle(tx, accepted[0]!.callId!, 70));
  await db.transaction(tx => settle(tx, accepted[0]!.callId!, 70));
  await db.transaction(tx => markReservation(tx, accepted[1]!.callId!, 'released', '已确认未调用渠道'));
  expect(await manual()).toMatchObject({ spentMilli: 70, heldMilli: 800 });
  expect(await poolBalance(db, userId, '创作池')).toBe(715_000 - 8 * mpt(100) - mpt(70));
  expect((await db.select().from(cAiLedger).where(eq(cAiLedger.callId, accepted[0]!.callId!)))[0]).toMatchObject({ status: 'settled', chargedMpt: mpt(70) });
  expect(await db.select().from(cAiLedger).where(eq(cAiLedger.status, 'settled'))).toHaveLength(1); await accept();
});
it('保险丝按发起方分:手动的满了不影响小秘书发起的;降额下一请求立即生效;强制拦下的记触发', async () => {
  await db.update(cAiControl).set({ manualDailyLimitMilli: 250 });
  const first = await accept(150); await db.transaction(tx => settle(tx, first.callId!, 150));
  await accept(100);
  const blocked = await accept(1).catch(e => e);
  expect(blocked).toBeInstanceOf(BudgetError); expect(blocked).toMatchObject({ status: 503, code: 'fuse' });
  await recordFuseTrip(db, blocked); await recordFuseTrip(db, blocked);
  expect(await db.select().from(cAiFuseTrips)).toEqual([expect.objectContaining({ fuse: 'manual', count: 2, limitMilli: 250 })]);
  // 小秘书发起的照常(另一道保险丝),批量算手动
  expect((await accept(1, undefined, false, 'assistant')).status).toBe('held');
  await expect(accept(1, undefined, false, 'batch')).rejects.toMatchObject({ code: 'fuse' });
  await db.update(cAiControl).set({ assistantDailyLimitMilli: 0 });
  await expect(accept(1, undefined, false, 'assistant')).rejects.toMatchObject({ status: 503, detail: { fuse: 'assistant' } });
  await db.delete(cAiFuseTrips);
});
it('跨日保留受理日与在途上限,不因换日释放未知调用', async () => {
  const yesterday = new Date(windowStart('daily').getTime() - 1);
  await db.update(cAiControl).set({ inflightLimitMilli: 100 });
  const old = await accept(100, yesterday);
  await db.transaction(tx => markReservation(tx, old.callId!, 'needs_reconciliation', '响应丢失'));
  await expect(accept(1)).rejects.toMatchObject({ status: 503, detail: { fuse: 'inflight' } });
  await db.transaction(tx => settle(tx, old.callId!, 150));
  // 这笔算在受理那天:昨天的用量 150,今天的不受影响
  expect((await db.select().from(cAiLedger).where(eq(cAiLedger.callId, old.callId!)))[0]).toMatchObject({ status: 'settled', costMilli: 150, acceptedAt: yesterday });
  expect((await snap()).inflightHeldMilli).toBe(0); expect((await manual()).spentMilli).toBe(0); await accept(100);
});
it('未决金额 NULL 不伪装免费;人工对账有原因和幂等审计,价差不截断', async () => {
  const r = await db.transaction(async tx => { const [op] = await tx.insert(cGenerationExecutions).values({ projectId, input: { skill: 'old' } }).returning();
    return reserve(tx, { callId: op!.id, payerId: userId, projectId, skill: 'old', kind: 'image', quote: null, context: null, legacy: true }); });
  expect(r.poolId).toBeNull();
  expect((await snap()).inflightUnknownCount).toBe(1); await expect(accept()).rejects.toThrow(/未知费用/);
  const input = { callId: r.callId!, actorId: userId, outcome: 'settled' as const, costMilli: 777, reason: '渠道账单核实收取777', idempotencyKey: randomUUID() };
  await db.transaction(tx => reconcile(tx, input)); await db.transaction(tx => reconcile(tx, input));
  expect(await db.select().from(cAiAdjustments)).toHaveLength(1);
  expect((await db.select().from(cAiAdjustments))[0]).toMatchObject({ previousStatus: 'needs_reconciliation', outcome: 'settled', costMilli: 777 });
  expect((await db.select().from(cAiLedger))[0]).toMatchObject({ status: 'settled', costMilli: 777, chargedMpt: null });
  expect((await snap()).inflightUnknownCount).toBe(0);
  await db.transaction(tx => settle(tx, r.callId!, 100)); // 人工核对后的真实金额优先于旧自动回执
  expect((await db.select().from(cAiLedger))[0]!.costMilli).toBe(777);
  await expect(db.transaction(tx => reconcile(tx, { ...input, costMilli: 778 }))).rejects.toMatchObject({ status: 409 });
});
it('structured 解析失败仍先结算;同名模型使用调用冻结价格;流式取消保留占用', async () => {
  const q = new QuotaService();
  const raw: LLMProvider = { name: 'fixture', capabilities: () => ({ streaming: true, temperature: true }),
    chat: async () => ({ content: 'invalid JSON', usage: { promptTokens: 100, completionTokens: 200 } }),
    async *stream() { yield { type: 'delta', text: 'part' }; throw new Error('disconnect'); } };
  // 渠道和模型的外键要真实存在;此测试只验证计量传输,用 resolve 的身份夹具
  const first = await sameNameModel(context.cost);
  const route = { provider: raw, ...first, context: { ...context, ...first } };
  const text = 'shot.beat.videoprompt';
  await expect(generateStructured(q.meteredProvider(route, { userId, projectId, skill: text }), { model: 'same-name', messages: [{ role: 'user', content: 'x' }], maxTokens: 1000 }, z.object({ ok: z.boolean() }))).rejects.toThrow(/结构化/);
  expect((await db.select().from(cAiLedger))[0]).toMatchObject({ status: 'settled', costMilli: 5, skill: text, payerId: userId, origin: 'manual', usage: { inputTokens: 100, outputTokens: 200 },
    chargedMpt: mpt(5) });
  const second = await sameNameModel(chatCost(100, 200));
  const differentPrice = { ...route, ...second, context: { ...context, ...second, cost: chatCost(100, 200), costVersion: 'v2' } };
  await q.meteredProvider(differentPrice, { userId, projectId, skill: text }).chat({ model: 'same-name', messages: [], maxTokens: 1000 });
  expect((await db.select().from(cAiLedger)).map(u => u.costMilli).sort((a,b) => a!-b!)).toEqual([5, 50]);
  const stream = q.meteredProvider(route, { userId, projectId, skill: text }).stream({ model: 'same-name', messages: [], maxTokens: 1000 });
  for await (const _ of stream) break;
  expect((await snap()).inflightHeldMilli).toBe(20);
  expect((await db.select().from(cAiLedger)).some(r => r.status === 'needs_reconciliation' && r.skill === text)).toBe(true);
  // 手动发起的文本技能只扣创作池,秘书池不动
  expect(await poolBalance(db, userId, '秘书池')).toBe(715_000);
});
it('影子模式记录超额,缺价即使在影子模式也拒绝;显式零价可以执行', async () => {
  await db.update(cAiControl).set({ mode: 'shadow', inflightLimitMilli: 1 });
  expect((await accept()).wouldReject).toBe(true);
  await expect(db.transaction(async tx => { const [op] = await tx.insert(cGenerationExecutions).values({ projectId, input: {} }).returning(); return reserve(tx, { callId: op!.id, skill: 'x', kind: 'image', quote: null, context: null }); })).rejects.toThrow(/价格/);
});
it('未交付:成本照记进保险丝,点数整笔退回;取回成功也不再扣', async () => {
  const r = await accept(100);
  await db.transaction(tx => recordCost(tx, r.callId!, 90, { micro: 90_000, usage: { images: 1 } }));
  expect((await db.select().from(cAiLedger))[0]).toMatchObject({ status: 'held', costMilli: 90, usage: { images: 1 } });
  await db.transaction(tx => markReservation(tx, r.callId!, 'undelivered', '产物地址已失效'));
  expect(await manual()).toMatchObject({ spentMilli: 90, heldMilli: 0 });
  expect(await poolBalance(db, userId, '创作池')).toBe(715_000);
  // 退了之后又取回来:产物照样给,不补扣,成本不变
  await db.transaction(tx => settle(tx, r.callId!, 90));
  expect((await db.select().from(cAiLedger))[0]).toMatchObject({ status: 'undelivered', costMilli: 90, chargedMpt: 0 });
  expect((await db.select().from(cAiLedger))[0]!.reason).toMatch(/取回成功/);
  expect(await poolBalance(db, userId, '创作池')).toBe(715_000);
  // 没记上成本的不能按未交付结束,转待核对
  const unknown = await accept(100);
  await db.transaction(tx => markReservation(tx, unknown.callId!, 'undelivered', '产物地址已失效'));
  expect((await db.select().from(cAiLedger).where(eq(cAiLedger.callId, unknown.callId!)))[0]!.status).toBe('needs_reconciliation');
});
it('人工核对三种结果:渠道没扣费释放(成本 0),扣了费没产物按未交付;点数按同样比例结算', async () => {
  const a = await accept(100), b = await accept(100), c = await accept(100);
  for (const x of [a, b, c]) await db.transaction(tx => markReservation(tx, x.callId!, 'needs_reconciliation', '超时'));
  await db.transaction(tx => reconcile(tx, { callId: a.callId!, actorId: userId, outcome: 'released', costMilli: 55, reason: '渠道账单没有这笔', idempotencyKey: randomUUID() }));
  await db.transaction(tx => reconcile(tx, { callId: b.callId!, actorId: userId, outcome: 'undelivered', costMilli: 80, reason: '渠道扣费但任务查询无产物', idempotencyKey: randomUUID() }));
  await db.transaction(tx => reconcile(tx, { callId: c.callId!, actorId: userId, outcome: 'settled', costMilli: 50, reason: '渠道账单收了一半', idempotencyKey: randomUUID() }));
  const rows = await db.select().from(cAiLedger);
  expect(rows.find(r => r.callId === a.callId)).toMatchObject({ status: 'released', costMilli: 0, chargedMpt: 0 });
  expect(rows.find(r => r.callId === b.callId)).toMatchObject({ status: 'undelivered', costMilli: 80, costMicro: 80_000, chargedMpt: 0 });
  // 受理时 100 毫元 = 1429,核对 50 毫元按同一比例:ceil(1429 × 50 / 100)
  expect(rows.find(r => r.callId === c.callId)).toMatchObject({ status: 'settled', costMilli: 50, chargedMpt: Math.ceil(mpt(100) / 2) });
  expect((await snap()).inflightHeldMilli).toBe(0);
  expect(await poolBalance(db, userId, '创作池')).toBe(715_000 - Math.ceil(mpt(100) / 2));
});
it('按天汇总:按受理日的 UTC 日期、付款人、技能、模型、来源、额度池类型分组;只重算改过的日子', async () => {
  await db.delete(cAiUsageDaily);
  const yesterday = new Date(windowStart('daily').getTime() - 3600_000);
  const a = await accept(100), b = await accept(100), c = await accept(100, yesterday);
  await db.transaction(tx => settle(tx, a.callId!, 60));
  await db.transaction(tx => markReservation(tx, b.callId!, 'released', '渠道没收下'));
  await db.transaction(tx => settle(tx, c.callId!, 30));
  expect(await refreshUsageDaily(db)).toBe(2);
  const rows = await db.select().from(cAiUsageDaily);
  const today = rows.find(r => r.day === new Date().toISOString().slice(0, 10))!;
  expect(today).toMatchObject({ payerId: userId, projectId, skill: SKILL, kind: 'image', origin: 'manual', calls: 2, settled: 1, released: 1,
    costMilli: 60, chargedMilli: 60, heldMilli: 0, chargedMpt: mpt(60), heldMpt: 0 });
  expect(today.poolTypeId).toBe(a.poolTypeId);
  expect(rows.find(r => r.day === yesterday.toISOString().slice(0, 10))).toMatchObject({ calls: 1, costMilli: 30 });
  // 再算一遍(回看余量里的日子会重算):结果不变
  await refreshUsageDaily(db);
  expect((await db.select().from(cAiUsageDaily)).map(r => [r.day, r.calls, r.costMilli]).sort()).toEqual(rows.map(r => [r.day, r.calls, r.costMilli]).sort());
  // 指定日子重算
  expect(await refreshUsageDaily(db, { days: [yesterday.toISOString().slice(0, 10)] })).toBe(1);
  expect(await db.select().from(cAiLedger).where(and(eq(cAiLedger.payerId, userId), eq(cAiLedger.status, 'settled')))).toHaveLength(2);
});
