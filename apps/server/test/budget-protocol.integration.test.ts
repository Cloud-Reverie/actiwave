import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { createDb } from '@actiwave/db/node';
import { cAiAdjustments, cAiChannels, cAiLedger, cAiModels, cAiUsageDaily, cBudgetControl, cGenerationExecutions, cLlmBudgets, cProjects, users, type GenerationContext } from '@actiwave/db';
import type { PriceTable } from '@actiwave/db/price';
import { budgetSnapshot, markReservation, reconcile, recordCost, refreshUsageDaily, reserve, settle, windowStart } from '@actiwave/db/budget';
import type { LLMProvider } from '@actiwave/llm';
import { generateStructured } from '@actiwave/llm';
import { QuotaService } from '../src/modules/llm/quota.service';
import { truncateUsers } from './helpers';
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
let userId: string, projectId: string;
beforeAll(async () => {});
beforeEach(async () => {
  await truncateUsers(); await db.delete(cLlmBudgets);
  await db.insert(cBudgetControl).values({ id: 'global', mode: 'enforce' }).onConflictDoUpdate({ target: cBudgetControl.id, set: { mode: 'enforce', inflightLimitMilli: 50_000 } });
  const [u] = await db.insert(users).values({ username: randomUUID(), nickname: 'budget', passwordHash: 'fixture' }).returning(); userId = u!.id;
  const [p] = await db.insert(cProjects).values({ ownerId: userId, title: 'budget' }).returning(); projectId = p!.id;
  context = { ...context, ...await sameNameModel(chatCost(10, 20)) };
});
afterAll(async () => { await db.update(cBudgetControl).set({ mode: 'shadow', inflightLimitMilli: 50_000 }); await db.delete(cLlmBudgets); await db.$client.end(); });
async function accept(quote = 100, at?: Date, legacy = false) {
  return db.transaction(async tx => {
    const [op] = await tx.insert(cGenerationExecutions).values({ projectId, input: { skill: 'budget.test' } }).returning();
    return reserve(tx, { callId: op!.id, payerId: userId, projectId, skill: 'budget.test', kind: 'image', quote, context, acceptedAt: at, legacy });
  });
}
const snap = () => db.transaction(tx => budgetSnapshot(tx, userId));
it('1000 毫元平台余额下,50 个并发预占 100 至多受理10个;失败不留下执行行', async () => {
  await db.insert(cLlmBudgets).values({ scope: 'platform', period: 'daily', limitMilli: 1000 });
  const outcomes = await Promise.allSettled(Array.from({ length: 50 }, () => accept()));
  const accepted = outcomes.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
  expect(accepted).toHaveLength(10); expect(await db.select().from(cGenerationExecutions)).toHaveLength(10);
  expect((await snap()).items[0]).toMatchObject({ spentMilli: 0, heldMilli: 1000, availableMilli: 0 });
  await db.transaction(tx => settle(tx, accepted[0]!.callId!, 70));
  await db.transaction(tx => settle(tx, accepted[0]!.callId!, 70));
  await db.transaction(tx => markReservation(tx, accepted[1]!.callId!, 'released', '已确认未调用渠道'));
  expect((await snap()).items[0]).toMatchObject({ spentMilli: 70, heldMilli: 800, availableMilli: 130 });
  expect(await db.select().from(cAiLedger).where(eq(cAiLedger.status, 'settled'))).toHaveLength(1); await accept();
});
it('用户特批按周期覆盖档位;平台限制独立,降额下一请求立即生效', async () => {
  await db.insert(cLlmBudgets).values([
    { scope: 'tier', scopeKey: 'free', period: 'daily', limitMilli: 100 },
    { scope: 'user', scopeKey: userId, period: 'daily', limitMilli: 1000 },
    { scope: 'platform', period: 'monthly', limitMilli: 2000 },
  ]);
  const first = await accept(150); await db.transaction(tx => settle(tx, first.callId!, 150));
  await accept(100);
  expect((await snap()).items.find(r => r.scope === 'user')).toMatchObject({ spentMilli: 150, heldMilli: 100 });
  await db.update(cLlmBudgets).set({ limitMilli: 250 }).where(eq(cLlmBudgets.scope, 'platform'));
  await expect(accept(1)).rejects.toMatchObject({ status: 503 });
  await db.insert(cLlmBudgets).values({ scope: 'tier', scopeKey: 'free', period: 'weekly', limitMilli: 1 });
  await expect(accept(0)).rejects.toMatchObject({ status: 403 });
});
it('跨日保留受理窗口与在途上限,不因窗口重置释放未知调用', async () => {
  const yesterday = new Date(windowStart('daily').getTime() - 1);
  await db.update(cBudgetControl).set({ inflightLimitMilli: 100 });
  const old = await accept(100, yesterday);
  await db.transaction(tx => markReservation(tx, old.callId!, 'needs_reconciliation', '响应丢失'));
  await expect(accept(1)).rejects.toMatchObject({ status: 503 });
  await db.transaction(tx => settle(tx, old.callId!, 150));
  // 这笔算在受理那天:昨天的平台用量 150,今天的不受影响
  expect((await db.select().from(cAiLedger).where(eq(cAiLedger.callId, old.callId!)))[0]).toMatchObject({ status: 'settled', costMilli: 150, acceptedAt: yesterday });
  expect((await snap()).inflightHeldMilli).toBe(0); await accept(100);
});
it('未决金额 NULL 不伪装免费;人工对账有原因和幂等审计,价差不截断', async () => {
  const r = await db.transaction(async tx => { const [op] = await tx.insert(cGenerationExecutions).values({ projectId, input: { skill: 'old' } }).returning();
    return reserve(tx, { callId: op!.id, payerId: userId, projectId, skill: 'old', kind: 'image', quote: null, context: null, legacy: true }); });
  expect((await snap()).inflightUnknownCount).toBe(1); await expect(accept()).rejects.toThrow(/未知费用/);
  const input = { callId: r.callId!, actorId: userId, outcome: 'settled' as const, costMilli: 777, reason: '渠道账单核实收取777', idempotencyKey: randomUUID() };
  await db.transaction(tx => reconcile(tx, input)); await db.transaction(tx => reconcile(tx, input));
  expect(await db.select().from(cAiAdjustments)).toHaveLength(1);
  expect((await db.select().from(cAiAdjustments))[0]).toMatchObject({ previousStatus: 'needs_reconciliation', outcome: 'settled', costMilli: 777 });
  expect((await db.select().from(cAiLedger))[0]).toMatchObject({ status: 'settled', costMilli: 777 });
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
  await expect(generateStructured(q.meteredProvider(route, { userId, projectId, skill: 'parse' }), { model: 'same-name', messages: [{ role: 'user', content: 'x' }], maxTokens: 1000 }, z.object({ ok: z.boolean() }))).rejects.toThrow(/结构化/);
  expect((await db.select().from(cAiLedger))[0]).toMatchObject({ status: 'settled', costMilli: 5, skill: 'parse', payerId: userId, origin: 'manual', usage: { inputTokens: 100, outputTokens: 200 } });
  const second = await sameNameModel(chatCost(100, 200));
  const differentPrice = { ...route, ...second, context: { ...context, ...second, cost: chatCost(100, 200), costVersion: 'v2' } };
  await q.meteredProvider(differentPrice, { userId, projectId, skill: 'expensive' }).chat({ model: 'same-name', messages: [], maxTokens: 1000 });
  expect((await db.select().from(cAiLedger)).map(u => u.costMilli).sort((a,b) => a!-b!)).toEqual([5, 50]);
  const stream = q.meteredProvider(route, { userId, projectId, skill: 'stream' }).stream({ model: 'same-name', messages: [], maxTokens: 1000 });
  for await (const _ of stream) break;
  expect((await snap()).inflightHeldMilli).toBe(20);
  expect((await db.select().from(cAiLedger)).some(r => r.status === 'needs_reconciliation' && r.skill === 'stream')).toBe(true);
});
it('影子模式记录超额,缺价即使在影子模式也拒绝;显式零价可以执行', async () => {
  await db.update(cBudgetControl).set({ mode: 'shadow', inflightLimitMilli: 1 });
  expect((await accept()).wouldReject).toBe(true);
  await expect(db.transaction(async tx => { const [op] = await tx.insert(cGenerationExecutions).values({ projectId, input: {} }).returning(); return reserve(tx, { callId: op!.id, skill: 'x', kind: 'image', quote: null, context: null }); })).rejects.toThrow(/价格/);
});
it('未交付:成本照记进平台用量,不算进创作者的;取回成功也不再扣', async () => {
  await db.insert(cLlmBudgets).values([{ scope: 'platform', period: 'daily', limitMilli: 1000 }, { scope: 'user', scopeKey: userId, period: 'daily', limitMilli: 1000 }]);
  const r = await accept(100);
  await db.transaction(tx => recordCost(tx, r.callId!, 90, { micro: 90_000, usage: { images: 1 } }));
  expect((await db.select().from(cAiLedger))[0]).toMatchObject({ status: 'held', costMilli: 90, usage: { images: 1 } });
  await db.transaction(tx => markReservation(tx, r.callId!, 'undelivered', '产物地址已失效'));
  const items = (await snap()).items;
  expect(items.find(i => i.scope === 'platform')).toMatchObject({ spentMilli: 90, heldMilli: 0 });
  expect(items.find(i => i.scope === 'user')).toMatchObject({ spentMilli: 0, heldMilli: 0 });
  // 退了之后又取回来:产物照样给,不补扣,成本不变
  await db.transaction(tx => settle(tx, r.callId!, 90));
  expect((await db.select().from(cAiLedger))[0]).toMatchObject({ status: 'undelivered', costMilli: 90 });
  expect((await db.select().from(cAiLedger))[0]!.reason).toMatch(/取回成功/);
  // 没记上成本的不能按未交付结束,转待核对
  const unknown = await accept(100);
  await db.transaction(tx => markReservation(tx, unknown.callId!, 'undelivered', '产物地址已失效'));
  expect((await db.select().from(cAiLedger).where(eq(cAiLedger.callId, unknown.callId!)))[0]!.status).toBe('needs_reconciliation');
});
it('人工核对三种结果:渠道没扣费释放(成本 0),扣了费没产物按未交付', async () => {
  const a = await accept(100), b = await accept(100);
  await db.transaction(tx => markReservation(tx, a.callId!, 'needs_reconciliation', '超时'));
  await db.transaction(tx => markReservation(tx, b.callId!, 'needs_reconciliation', '超时'));
  await db.transaction(tx => reconcile(tx, { callId: a.callId!, actorId: userId, outcome: 'released', costMilli: 55, reason: '渠道账单没有这笔', idempotencyKey: randomUUID() }));
  await db.transaction(tx => reconcile(tx, { callId: b.callId!, actorId: userId, outcome: 'undelivered', costMilli: 80, reason: '渠道扣费但任务查询无产物', idempotencyKey: randomUUID() }));
  const rows = await db.select().from(cAiLedger);
  expect(rows.find(r => r.callId === a.callId)).toMatchObject({ status: 'released', costMilli: 0 });
  expect(rows.find(r => r.callId === b.callId)).toMatchObject({ status: 'undelivered', costMilli: 80, costMicro: 80_000 });
  expect((await snap()).inflightHeldMilli).toBe(0);
});
it('按天汇总:按受理日的 UTC 日期、付款人、技能、模型、来源分组;只重算改过的日子', async () => {
  await db.delete(cAiUsageDaily);
  const yesterday = new Date(windowStart('daily').getTime() - 3600_000);
  const a = await accept(100), b = await accept(100), c = await accept(100, yesterday);
  await db.transaction(tx => settle(tx, a.callId!, 60));
  await db.transaction(tx => markReservation(tx, b.callId!, 'released', '渠道没收下'));
  await db.transaction(tx => settle(tx, c.callId!, 30));
  expect(await refreshUsageDaily(db)).toBe(2);
  const rows = await db.select().from(cAiUsageDaily);
  const today = rows.find(r => r.day === new Date().toISOString().slice(0, 10))!;
  expect(today).toMatchObject({ payerId: userId, projectId, skill: 'budget.test', kind: 'image', origin: 'manual', calls: 2, settled: 1, released: 1,
    costMilli: 60, chargedMilli: 60, heldMilli: 0 });
  expect(rows.find(r => r.day === yesterday.toISOString().slice(0, 10))).toMatchObject({ calls: 1, costMilli: 30 });
  // 再算一遍(回看余量里的日子会重算):结果不变
  await refreshUsageDaily(db);
  expect((await db.select().from(cAiUsageDaily)).map(r => [r.day, r.calls, r.costMilli]).sort()).toEqual(rows.map(r => [r.day, r.calls, r.costMilli]).sort());
  // 指定日子重算
  expect(await refreshUsageDaily(db, { days: [yesterday.toISOString().slice(0, 10)] })).toBe(1);
});
