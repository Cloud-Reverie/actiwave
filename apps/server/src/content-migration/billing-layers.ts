/**
 * 计费改造上线的内容迁移「2026-12-billing-layers」(渠道、模型、技能与计费,ADR-082 起)。
 *
 * 只由部署脚本的切换步骤在旧服务停掉之后运行(开发与测试环境由 db:migrate --content 运行),在调用方开的一个事务里。
 * 上线之前各期把自己的步骤加在这里(生产上还没跑过),四期一次上线、一次迁移。现在的步骤:
 *  第一期(ai-models.ts):渠道与模型搬到 c_ai_channels / c_ai_models,作品里的模型选择改存模型标识,删掉旧表。
 *  第二期(skill-settings.ts):路由和技能覆盖搬到 c_ai_skill_settings / c_ai_skill_models,删掉 c_llm_routes、c_llm_skills。
 *  第三期(ledger.ts):预占、流水和人工对账搬进账本 c_ai_ledger / c_ai_adjustments,删掉 c_budget_* 和 c_llm_usage。
 *  第四期(plans.ts):平台开关和平台上限搬进 c_ai_control,现有创作者加入新用户默认套餐,旧账补点数,模型出第一版售价,
 *  删掉 c_llm_budgets、c_budget_control。
 */
import { migrateAiModels } from "./ai-models";
import { migrateSkillSettings } from "./skill-settings";
import { migrateLedger } from "./ledger";
import { migratePlans } from "./plans";
import type { MigrationTx, StepReport } from "./storyboard-rework";

export async function migrateBillingLayers(tx: MigrationTx, opts: { write: boolean }): Promise<StepReport> {
  const models = await migrateAiModels(tx, opts);
  if (models.failures.length) return { counts: models.counts, failures: models.failures, notes: models.notes };
  const skills = await migrateSkillSettings(tx, opts, { keyOf: models.keyOf, moved: models.moved });
  if (skills.failures.length) return { counts: { ...models.counts, ...skills.counts }, failures: skills.failures, notes: [...models.notes, ...skills.notes] };
  const ledger = await migrateLedger(tx, opts);
  if (ledger.failures.length) {
    return { counts: { ...models.counts, ...skills.counts, ...ledger.counts }, failures: ledger.failures, notes: [...models.notes, ...skills.notes, ...ledger.notes] };
  }
  const plans = await migratePlans(tx, opts);
  return {
    counts: { ...models.counts, ...skills.counts, ...ledger.counts, ...plans.counts },
    failures: plans.failures,
    notes: [...models.notes, ...skills.notes, ...ledger.notes, ...plans.notes],
  };
}
