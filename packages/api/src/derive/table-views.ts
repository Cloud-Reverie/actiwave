/**
 * 契约里取自表定义的列(构建期派生,ADR-066,P-115)。
 *
 * 这里是唯一用 drizzle-zod 从 @actiwave/db 表定义派生契约的地方:每一项 = 某张表的
 * createSelectSchema 再 pick/omit 出契约要用的列。table-views.test.ts 把结果印成
 * ../contract/table-views.gen.ts,契约(user.ts、files.ts、budget.ts)只引用生成文件再 extend。
 * 这样契约在运行时不加载表定义与 drizzle,浏览器和导出 App 的产物里没有服务端表结构,
 * 只改服务端的表也不会让通用壳的指纹变化(P-94)。
 *
 * 只在 Node 测试里加载,不进任何包入口。改了这里或相关表定义后运行:
 *   pnpm --filter @actiwave/api test -u
 */
import { createSelectSchema } from "drizzle-zod";
import { cBlobs, cBudgetAdjustments, cBudgetControl, cBudgetReservations, cLlmBudgets, cLlmModels, users } from "@actiwave/db";

export const tableViews = {
  /**
   * 对外用户视图(user.ts PublicUserSchema):白名单,只列允许发给前端的列(ADR-066)。
   * 给 users 加列默认不外露;要外露时在这里、user.ts 的 PublicUser 与 server 的 toPublicUser 三处一起加。
   */
  publicUserColumns: createSelectSchema(users).pick({
    id: true, username: true, nickname: true, avatarUrl: true, gender: true, status: true, loginFailures: true, lockedUntil: true,
  }),
  /** 导出文件清单项(files.ts FileManifestEntrySchema) */
  fileManifestEntryColumns: createSelectSchema(cBlobs).pick({ backend: true, storageKey: true, sha256: true, size: true, mime: true }),
  /** 配额窗口(budget.ts LlmBudgetWindowSchema) */
  llmBudgetWindowColumns: createSelectSchema(cLlmBudgets).pick({ scope: true, scopeKey: true, period: true, limitMilli: true }),
  /** 预算控制(budget.ts BudgetSnapshotSchema、BudgetControlInputSchema) */
  budgetControlColumns: createSelectSchema(cBudgetControl).omit({ id: true }),
  /** 预算预占(budget.ts BudgetReservationSchema) */
  budgetReservationColumns: createSelectSchema(cBudgetReservations).pick({
    operationId: true, userId: true, projectId: true, kind: true, status: true, heldMilli: true, actualMilli: true, reason: true, wouldReject: true,
  }),
  /** 模型单价(budget.ts ModelPricingSchema) */
  modelPricingColumns: createSelectSchema(cLlmModels).pick({
    pricePromptMilli: true, priceCompletionMilli: true, pricePerImageMilli: true, pricePerCallMilli: true, priceVideo6Milli: true, priceVideo10Milli: true,
  }),
  /** 配额限额写入(budget.ts BudgetLimitInputSchema) */
  budgetLimitColumns: createSelectSchema(cLlmBudgets).pick({ scope: true, scopeKey: true, period: true }),
  /** 人工对账记录(budget.ts BudgetAdjustmentSchema) */
  budgetAdjustmentColumns: createSelectSchema(cBudgetAdjustments),
};
