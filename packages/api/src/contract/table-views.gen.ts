// 生成文件,不要手改(P-115)。来源:src/derive/table-views.ts 用 drizzle-zod 从 @actiwave/db 表定义派生。
// 表定义或 table-views.ts 变了之后运行 pnpm --filter @actiwave/api test -u 重新生成。
import { z } from "zod";
import { BUDGET_MODE_VALUES, GENDER_VALUES, LLM_BUDGET_PERIOD_VALUES, LLM_BUDGET_SCOPE_VALUES, LLM_MODALITY_VALUES, RESERVATION_STATUS_VALUES, USER_STATUS_VALUES } from "@actiwave/db/enums";

export const publicUserColumns = z.object({
  id: z.uuid(),
  username: z.string(),
  nickname: z.string(),
  avatarUrl: z.string().nullable(),
  gender: z.enum(GENDER_VALUES),
  status: z.enum(USER_STATUS_VALUES),
  loginFailures: z.int().gte(-2147483648).lte(2147483647),
  lockedUntil: z.date().nullable(),
});

export const fileManifestEntryColumns = z.object({
  backend: z.string(),
  storageKey: z.string(),
  sha256: z.string().nullable(),
  size: z.int().gte(-9007199254740991).lte(9007199254740991).nullable(),
  mime: z.string(),
});

export const llmBudgetWindowColumns = z.object({
  scope: z.enum(LLM_BUDGET_SCOPE_VALUES),
  scopeKey: z.string(),
  period: z.enum(LLM_BUDGET_PERIOD_VALUES),
  limitMilli: z.int().gte(-2147483648).lte(2147483647),
});

export const budgetControlColumns = z.object({
  mode: z.enum(BUDGET_MODE_VALUES),
  inflightLimitMilli: z.int().gte(-9007199254740991).lte(9007199254740991),
});

export const budgetReservationColumns = z.object({
  operationId: z.uuid(),
  userId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  kind: z.enum(LLM_MODALITY_VALUES),
  status: z.enum(RESERVATION_STATUS_VALUES),
  heldMilli: z.int().gte(-9007199254740991).lte(9007199254740991).nullable(),
  actualMilli: z.int().gte(-9007199254740991).lte(9007199254740991).nullable(),
  reason: z.string().nullable(),
  wouldReject: z.boolean(),
});

export const modelPricingColumns = z.object({
  pricePromptMilli: z.int().gte(-2147483648).lte(2147483647).nullable(),
  priceCompletionMilli: z.int().gte(-2147483648).lte(2147483647).nullable(),
  pricePerImageMilli: z.int().gte(-2147483648).lte(2147483647).nullable(),
  pricePerCallMilli: z.int().gte(-2147483648).lte(2147483647).nullable(),
  priceVideo6Milli: z.int().gte(-2147483648).lte(2147483647).nullable(),
  priceVideo10Milli: z.int().gte(-2147483648).lte(2147483647).nullable(),
});

export const budgetLimitColumns = z.object({
  scope: z.enum(LLM_BUDGET_SCOPE_VALUES),
  scopeKey: z.string(),
  period: z.enum(LLM_BUDGET_PERIOD_VALUES),
});

export const budgetAdjustmentColumns = z.object({
  id: z.uuid(),
  operationId: z.uuid(),
  actorId: z.uuid().nullable(),
  idempotencyKey: z.uuid(),
  reason: z.string(),
  previousMilli: z.int().gte(-9007199254740991).lte(9007199254740991).nullable(),
  actualMilli: z.int().gte(-9007199254740991).lte(9007199254740991),
  createdAt: z.date(),
});
