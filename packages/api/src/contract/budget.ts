import { z } from 'zod';
import type { cBudgetControl, cLlmBudgets } from '@actiwave/db';
import type { InferSelectModel } from 'drizzle-orm';
import { defineEndpoint } from './common';
// 取自表定义的列在构建期派生(P-115):定义在 src/derive/table-views.ts,这里只 extend
import { budgetControlColumns, budgetLimitColumns, llmBudgetWindowColumns } from './table-views.gen';
type BudgetRule = Pick<InferSelectModel<typeof cLlmBudgets>, 'scope' | 'scopeKey' | 'period' | 'limitMilli'>;
export type LlmBudgetWindow = BudgetRule & { spentMilli: number | null; heldMilli: number | null; unknownCount: number | null; availableMilli: number | null };
export const LlmBudgetWindowSchema: z.ZodType<LlmBudgetWindow> = llmBudgetWindowColumns.extend({
  spentMilli: z.number().int().nullable(), heldMilli: z.number().int().nullable(), unknownCount: z.number().int().nullable(), availableMilli: z.number().int().nullable(),
});
export type BudgetSnapshot = Pick<InferSelectModel<typeof cBudgetControl>, 'mode' | 'inflightLimitMilli'> & { inflightHeldMilli: number; inflightUnknownCount: number; items: LlmBudgetWindow[] };
export const BudgetSnapshotSchema: z.ZodType<BudgetSnapshot> = budgetControlColumns.extend({
  inflightHeldMilli: z.number(), inflightUnknownCount: z.number(), items: z.array(LlmBudgetWindowSchema),
});

export const BudgetControlInputSchema = budgetControlColumns.extend({ inflightLimitMilli: z.number().int().min(0).max(2_000_000_000) });
/** 配额窗口限额(ADR-041):按 (scope, scopeKey, period) 写入;platform 的 scopeKey 恒为空串 */
export const BudgetLimitInputSchema = budgetLimitColumns.extend({
  scopeKey: z.string().max(64), limitMilli: z.number().int().min(0).max(2_000_000_000),
}).refine(v => v.scope === 'platform' ? v.scopeKey === '' : v.scopeKey.length > 0, { message: 'platform 的 scopeKey 须为空,tier/user 须填写', path: ['scopeKey'] });
export type BudgetLimitInput = z.infer<typeof BudgetLimitInputSchema>;
export const budgetEndpoints = [
  defineEndpoint({ method: 'GET', path: '/api/creator/tasks/quota', summary: '当前用户有效额度及在途占用', tag: '创作端', auth: true, response: BudgetSnapshotSchema, successStatus: 200 }),
  defineEndpoint({ method: 'PUT', path: '/api/admin/llm/budget-control', summary: '预算影子/强制模式与平台在途上限', tag: '管理端', auth: true, body: BudgetControlInputSchema, response: z.object({ ok: z.boolean() }), successStatus: 200 }),
  defineEndpoint({ method: 'PUT', path: '/api/admin/llm/budgets', summary: '设置配额窗口限额(不存在则新建;已结算与预占不变)', tag: '管理端', auth: true, body: BudgetLimitInputSchema, response: z.object({ ok: z.boolean() }), successStatus: 200 }),
] as const;
