import { z } from 'zod';
import { createSelectSchema } from 'drizzle-zod';
import { cBudgetControl, cBudgetReservations, cBudgetAdjustments, cLlmBudgets, cLlmModels } from '@actiwave/db';
import type { InferSelectModel } from 'drizzle-orm';
import { defineEndpoint } from './common';
type BudgetRule = Pick<InferSelectModel<typeof cLlmBudgets>, 'scope' | 'scopeKey' | 'period' | 'limitMilli'>;
export type LlmBudgetWindow = BudgetRule & { spentMilli: number | null; heldMilli: number | null; unknownCount: number | null; availableMilli: number | null };
export const LlmBudgetWindowSchema: z.ZodType<LlmBudgetWindow> = createSelectSchema(cLlmBudgets).pick({ scope: true, scopeKey: true, period: true, limitMilli: true }).extend({
  spentMilli: z.number().int().nullable(), heldMilli: z.number().int().nullable(), unknownCount: z.number().int().nullable(), availableMilli: z.number().int().nullable(),
});
export type BudgetSnapshot = Pick<InferSelectModel<typeof cBudgetControl>, 'mode' | 'inflightLimitMilli'> & { inflightHeldMilli: number; inflightUnknownCount: number; items: LlmBudgetWindow[] };
export const BudgetSnapshotSchema: z.ZodType<BudgetSnapshot> = createSelectSchema(cBudgetControl).omit({ id: true }).extend({
  inflightHeldMilli: z.number(), inflightUnknownCount: z.number(), items: z.array(LlmBudgetWindowSchema),
});

export type BudgetReservation = Pick<InferSelectModel<typeof cBudgetReservations>, 'operationId' | 'userId' | 'projectId' | 'kind' | 'status' | 'heldMilli' | 'actualMilli' | 'reason' | 'wouldReject'> & { acceptedAt: string };
export const BudgetReservationSchema: z.ZodType<BudgetReservation> = createSelectSchema(cBudgetReservations).pick({ operationId: true, userId: true, projectId: true, kind: true, status: true, heldMilli: true, actualMilli: true, reason: true, wouldReject: true }).extend({ acceptedAt: z.string() });
export const BudgetReconcileSchema = z.object({ actualMilli: z.number().int().min(0).max(2_000_000_000), reason: z.string().trim().min(3).max(1000), idempotencyKey: z.uuid() });
const price = z.number().int().min(0).max(2_000_000_000).nullable().optional();
export const ModelPricingSchema = createSelectSchema(cLlmModels).pick({ pricePromptMilli: true, priceCompletionMilli: true, pricePerImageMilli: true, pricePerCallMilli: true, priceVideo6Milli: true, priceVideo10Milli: true }).extend({ pricePromptMilli: price, priceCompletionMilli: price, pricePerImageMilli: price, pricePerCallMilli: price, priceVideo6Milli: price, priceVideo10Milli: price }).refine(v => Object.keys(v).length > 0, "至少提供一个价格字段");
export const BudgetControlInputSchema = createSelectSchema(cBudgetControl).omit({ id: true }).extend({ inflightLimitMilli: z.number().int().min(0).max(2_000_000_000) });
/** 配额窗口限额(ADR-041):按 (scope, scopeKey, period) 写入;platform 的 scopeKey 恒为空串 */
export const BudgetLimitInputSchema = createSelectSchema(cLlmBudgets).pick({ scope: true, scopeKey: true, period: true }).extend({
  scopeKey: z.string().max(64), limitMilli: z.number().int().min(0).max(2_000_000_000),
}).refine(v => v.scope === 'platform' ? v.scopeKey === '' : v.scopeKey.length > 0, { message: 'platform 的 scopeKey 须为空,tier/user 须填写', path: ['scopeKey'] });
export type BudgetLimitInput = z.infer<typeof BudgetLimitInputSchema>;
export type BudgetAdjustment = Omit<InferSelectModel<typeof cBudgetAdjustments>, 'createdAt'> & { createdAt: string };
export const BudgetAdjustmentSchema: z.ZodType<BudgetAdjustment> = createSelectSchema(cBudgetAdjustments).extend({ createdAt: z.string() });
export const budgetEndpoints = [
  defineEndpoint({ method: 'GET', path: '/api/creator/tasks/quota', summary: '当前用户有效额度及在途占用', tag: '创作端', auth: true, response: BudgetSnapshotSchema, successStatus: 200 }),
  defineEndpoint({ method: 'GET', path: '/api/admin/llm/reconciliation', summary: '未决与超时未结算调用', tag: '管理端', auth: true, response: z.object({ items: z.array(BudgetReservationSchema) }), successStatus: 200 }),
  defineEndpoint({ method: 'POST', path: '/api/admin/llm/reconciliation/{operationId}', summary: '按证据调整费用(不重放生成)', tag: '管理端', auth: true, params: { operationId: z.uuid() }, body: BudgetReconcileSchema, response: BudgetAdjustmentSchema, successStatus: 200 }),
  defineEndpoint({ method: 'PUT', path: '/api/admin/llm/budget-control', summary: '预算影子/强制模式与平台在途上限', tag: '管理端', auth: true, body: BudgetControlInputSchema, response: z.object({ ok: z.boolean() }), successStatus: 200 }),
  defineEndpoint({ method: 'PUT', path: '/api/admin/llm/budgets', summary: '设置配额窗口限额(不存在则新建;已结算与预占不变)', tag: '管理端', auth: true, body: BudgetLimitInputSchema, response: z.object({ ok: z.boolean() }), successStatus: 200 }),
  defineEndpoint({ method: 'PATCH', path: '/api/admin/llm/models/{id}/pricing', summary: '配置新调用单价(历史调用价格不变)', tag: '管理端', auth: true, params: { id: z.uuid() }, body: ModelPricingSchema, response: z.object({ ok: z.boolean() }), successStatus: 200 }),
] as const;
