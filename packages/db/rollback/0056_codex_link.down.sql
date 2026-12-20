-- 回退 0056_codex_link(接入我的 Codex 第一期)。
-- 删掉五张新表、渠道的 options 列、技能的 allow_creator_local 列、「创作者本机」渠道和它的两个模型(连同价目版本)、
-- 小秘书对话的 model_route 列、创作者的 /api/creator/codex-link/* 授权,以及 drizzle 迁移表里 0056 这一条记录。
-- 两个模型如果已经有账本记录(第二期起会有「自带」流水),先删这些流水:它们都是 0 成本,不影响任何余额。
-- 走过本机的生成记录(c_generation_executions,第二期起会有)留着,只清空模型和渠道(外键是 restrict),
-- 还没结束的标成失败:回退后没有地方接着跑它们。渠道的月度汇总和账单核对(如果有)是 0 元,一并删掉。
-- created_at 的值必须等于 drizzle/meta/_journal.json 里 0056_codex_link 的 when。
BEGIN;
DELETE FROM "c_ai_ledger" WHERE "model_key" IN ('codex-local-text', 'codex-local-image') OR "channel_id" IN (SELECT "id" FROM "c_ai_channels" WHERE "protocol" = 'creator-local');
UPDATE "c_generation_executions" SET "status" = 'failed', "error" = coalesce("error", '接入我的 Codex 已回退'), "updated_at" = now()
  WHERE ("model_key" IN ('codex-local-text', 'codex-local-image') OR "channel_id" IN (SELECT "id" FROM "c_ai_channels" WHERE "protocol" = 'creator-local')) AND "status" NOT IN ('succeeded', 'failed');
UPDATE "c_generation_executions" SET "model_key" = NULL, "channel_id" = NULL
  WHERE "model_key" IN ('codex-local-text', 'codex-local-image') OR "channel_id" IN (SELECT "id" FROM "c_ai_channels" WHERE "protocol" = 'creator-local');
DELETE FROM "c_ai_channel_bills" WHERE "channel_id" IN (SELECT "id" FROM "c_ai_channels" WHERE "protocol" = 'creator-local');
DELETE FROM "c_ai_channel_months" WHERE "channel_id" IN (SELECT "id" FROM "c_ai_channels" WHERE "protocol" = 'creator-local');
DELETE FROM "c_ai_skill_models" WHERE "model_key" IN ('codex-local-text', 'codex-local-image');
UPDATE "c_ai_skill_settings" SET "default_model" = NULL WHERE "default_model" IN ('codex-local-text', 'codex-local-image');
DELETE FROM "c_ai_prices" WHERE "model_key" IN ('codex-local-text', 'codex-local-image');
DELETE FROM "c_ai_models" WHERE "key" IN ('codex-local-text', 'codex-local-image');
DELETE FROM "c_ai_channels" WHERE "protocol" = 'creator-local';
DROP TABLE IF EXISTS "c_codex_link_jobs";
DROP TABLE IF EXISTS "c_codex_link_prefs";
DROP TABLE IF EXISTS "c_codex_link_tokens";
DROP TABLE IF EXISTS "c_codex_link_devices";
DROP TABLE IF EXISTS "c_ai_plan_features";
ALTER TABLE "c_ai_channels" DROP COLUMN IF EXISTS "options";
ALTER TABLE "c_ai_skill_settings" DROP COLUMN IF EXISTS "allow_creator_local";
ALTER TABLE "c_assistant_threads" DROP CONSTRAINT IF EXISTS "c_assistant_threads_model_route";
ALTER TABLE "c_assistant_threads" DROP COLUMN IF EXISTS "model_route";
DELETE FROM casbin_rule WHERE ptype = 'p' AND v0 = 'creator' AND v1 = '/api/creator/codex-link/*';
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1797774974254;
COMMIT;
