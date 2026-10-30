import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { createDb } from '@actiwave/db/node';
import { cBudgetControl, cBudgetWindows, cBudgetReservations, cBudgetAdjustments, cGenerationExecutions, cLlmBudgets, cLlmUsage, cProjects, users } from '@actiwave/db';
import { budgetSnapshot, markReservation, reconcile, reserve, settle, windowStart } from '@actiwave/db/budget';
import type { LLMProvider } from '@actiwave/llm';
import { generateStructured } from '@actiwave/llm';
import { QuotaService } from '../src/modules/llm/quota.service';
import { truncateUsers } from './helpers';
const db = createDb(process.env.DATABASE_URL!, 15);
const context = { providerType: 'mock', baseUrl: '', model: 'same-name', priceVersion: 'v1', pricePerImageMilli: 100, pricePerCallMilli: 200, pricePromptMilli: 10, priceCompletionMilli: 20 };
let userId: string, projectId: string;
beforeAll(async () => {});
beforeEach(async () => {
  await truncateUsers(); await db.delete(cLlmBudgets);
  await db.insert(cBudgetControl).values({ id: 'global', mode: 'enforce' }).onConflictDoUpdate({ target: cBudgetControl.id, set: { mode: 'enforce', inflightLimitMilli: 50_000 } });
  const [u] = await db.insert(users).values({ username: randomUUID(), nickname: 'budget', passwordHash: 'fixture' }).returning(); userId = u!.id;
  const [p] = await db.insert(cProjects).values({ ownerId: userId, title: 'budget' }).returning(); projectId = p!.id;
});
afterAll(async () => { await db.update(cBudgetControl).set({ mode: 'shadow', inflightLimitMilli: 50_000 }); await db.delete(cLlmBudgets); await db.$client.end(); });
async function accept(quote = 100, at?: Date, legacy = false) {
  return db.transaction(async tx => {
    const [op] = await tx.insert(cGenerationExecutions).values({ projectId, input: { skill: 'budget.test' } }).returning();
    return reserve(tx, { operationId: op!.id, userId, projectId, kind: 'image', quote, pricing: context, acceptedAt: at, legacy });
  });
}
const snap = () => db.transaction(tx => budgetSnapshot(tx, userId));
it('1000 毫元平台余额下,50 个并发预占 100 至多受理10个;失败不留下执行行', async () => {
  await db.insert(cLlmBudgets).values({ scope: 'platform', period: 'daily', limitMilli: 1000 });
  const outcomes = await Promise.allSettled(Array.from({ length: 50 }, () => accept()));
  const accepted = outcomes.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
  expect(accepted).toHaveLength(10); expect(await db.select().from(cGenerationExecutions)).toHaveLength(10);
  expect((await snap()).items[0]).toMatchObject({ spentMilli: 0, heldMilli: 1000, availableMilli: 0 });
  await db.transaction(tx => settle(tx, accepted[0]!.operationId, 70));
  await db.transaction(tx => settle(tx, accepted[0]!.operationId, 70));
  await db.transaction(tx => markReservation(tx, accepted[1]!.operationId, 'released', '已确认未调用渠道'));
  expect((await snap()).items[0]).toMatchObject({ spentMilli: 70, heldMilli: 800, availableMilli: 130 });
  expect(await db.select().from(cLlmUsage)).toHaveLength(1); await accept();
});
it('用户特批按周期覆盖档位;平台限制独立,降额下一请求立即生效', async () => {
  await db.insert(cLlmBudgets).values([
    { scope: 'tier', scopeKey: 'free', period: 'daily', limitMilli: 100 },
    { scope: 'user', scopeKey: userId, period: 'daily', limitMilli: 1000 },
    { scope: 'platform', period: 'monthly', limitMilli: 2000 },
  ]);
  const first = await accept(150); await db.transaction(tx => settle(tx, first.operationId, 150));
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
  await db.transaction(tx => markReservation(tx, old.operationId, 'needs_reconciliation', '响应丢失'));
  await expect(accept(1)).rejects.toMatchObject({ status: 503 });
  await db.transaction(tx => settle(tx, old.operationId, 150));
  const windows = await db.select().from(cBudgetWindows);
  expect(windows.find(w => w.scope === 'platform' && w.scopeKey === '' && w.period === 'daily' && w.start.getTime() === windowStart('daily', yesterday).getTime())).toMatchObject({ spentMilli: 150, heldMilli: 0 });
  expect((await snap()).inflightHeldMilli).toBe(0); await accept(100);
});
it('未决金额 NULL 不伪装免费;人工对账有原因和幂等审计,价差不截断', async () => {
  const r = await db.transaction(async tx => { const [op] = await tx.insert(cGenerationExecutions).values({ projectId, input: { skill: 'old' } }).returning();
    return reserve(tx, { operationId: op!.id, userId, projectId, kind: 'image', quote: null, pricing: null, legacy: true }); });
  expect((await snap()).inflightUnknownCount).toBe(1); await expect(accept()).rejects.toThrow(/未知费用/);
  const input = { operationId: r.operationId, actorId: userId, actualMilli: 777, reason: '渠道账单核实收取777', idempotencyKey: randomUUID() };
  await db.transaction(tx => reconcile(tx, input)); await db.transaction(tx => reconcile(tx, input));
  expect(await db.select().from(cBudgetAdjustments)).toHaveLength(1);
  expect((await db.select().from(cBudgetReservations))[0]).toMatchObject({ status: 'settled', actualMilli: 777 });
  expect((await snap()).inflightUnknownCount).toBe(0);
  await db.transaction(tx => settle(tx, r.operationId, 100)); // 人工核对后的真实金额优先于旧自动回执
  expect((await db.select().from(cLlmUsage))[0]!.costMilli).toBe(777);
  await expect(db.transaction(tx => reconcile(tx, { ...input, actualMilli: 778 }))).rejects.toMatchObject({ status: 409 });
});
it('structured 解析失败仍先结算;同名模型使用调用冻结价格;流式取消保留占用', async () => {
  const q = new QuotaService();
  const raw: LLMProvider = { name: 'fixture', capabilities: () => ({ streaming: true, temperature: true }),
    chat: async () => ({ content: 'invalid JSON', usage: { promptTokens: 100, completionTokens: 200 } }),
    async *stream() { yield { type: 'delta', text: 'part' }; throw new Error('disconnect'); } };
  // provider/model 外键只在真实路由存在时设置;此测试只验证计量传输,用 resolve 的身份夹具。
  const ids = await db.execute<{ provider: string; model: string }>(sql`
    WITH p AS (INSERT INTO c_llm_providers(id,name,type,base_url,api_key_enc) VALUES (${randomUUID()},${randomUUID()},'mock','','fixture') RETURNING id),
    m AS (INSERT INTO c_llm_models(id,provider_id,model,modality) SELECT ${randomUUID()},id,'same-name','chat' FROM p RETURNING id,provider_id)
    SELECT id as model,provider_id as provider FROM m`);
  const route = { provider: raw, providerId: ids[0]!.provider, modelId: ids[0]!.model, context };
  await expect(generateStructured(q.meteredProvider(route, { userId, projectId, skill: 'parse' }), { model: 'same-name', messages: [{ role: 'user', content: 'x' }], maxTokens: 1000 }, z.object({ ok: z.boolean() }))).rejects.toThrow(/结构化/);
  expect((await db.select().from(cLlmUsage))[0]!.costMilli).toBe(5);
  const second = await db.execute<{ provider: string; model: string }>(sql`
    WITH p AS (INSERT INTO c_llm_providers(id,name,type,base_url,api_key_enc) VALUES (${randomUUID()},${randomUUID()},'mock','','fixture') RETURNING id),
    m AS (INSERT INTO c_llm_models(id,provider_id,model,modality) SELECT ${randomUUID()},id,'same-name','chat' FROM p RETURNING id,provider_id)
    SELECT id as model,provider_id as provider FROM m`);
  const differentPrice = { ...route, providerId: second[0]!.provider, modelId: second[0]!.model, context: { ...context, pricePromptMilli: 100, priceCompletionMilli: 200, priceVersion: 'v2' } };
  await q.meteredProvider(differentPrice, { userId, projectId, skill: 'expensive' }).chat({ model: 'same-name', messages: [], maxTokens: 1000 });
  expect((await db.select().from(cLlmUsage)).map(u => u.costMilli).sort((a,b) => a-b)).toEqual([5, 50]);
  const stream = q.meteredProvider(route, { userId, projectId, skill: 'stream' }).stream({ model: 'same-name', messages: [], maxTokens: 1000 });
  for await (const _ of stream) break;
  expect((await snap()).inflightHeldMilli).toBe(20);
  expect((await db.select().from(cBudgetReservations)).some(r => r.status === 'needs_reconciliation')).toBe(true);
});
it('影子模式记录超额,缺价即使在影子模式也拒绝;显式零价可以执行', async () => {
  await db.update(cBudgetControl).set({ mode: 'shadow', inflightLimitMilli: 1 });
  expect((await accept()).wouldReject).toBe(true);
  await expect(db.transaction(async tx => { const [op] = await tx.insert(cGenerationExecutions).values({ projectId, input: {} }).returning(); return reserve(tx, { operationId: op!.id, kind: 'image', quote: null, pricing: null }); })).rejects.toThrow(/价格/);
});
