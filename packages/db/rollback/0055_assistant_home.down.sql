-- 回退 0055_assistant_home(小秘书区:作品备忘、自定义人设、做事侧重)。
-- 备忘搬回对话:每个对话的 memo 填上它所在作品现在的备忘(回退后新对话照旧抄最近一个对话的);
-- 删掉自定义人设(用着自定义人设的用户回到默认人设)、做事侧重和每轮点数上限这几列、两张新表、创作者的 PUT 授权,以及 drizzle 迁移表里 0055 这一条记录。
-- created_at 的值必须等于 drizzle/meta/_journal.json 里 0055_assistant_home 的 when。
BEGIN;
ALTER TABLE "c_assistant_threads" ADD COLUMN IF NOT EXISTS "memo" text DEFAULT '' NOT NULL;
UPDATE "c_assistant_threads" t SET "memo" = m."memo"
FROM "c_assistant_memos" m
WHERE m."user_id" = t."user_id" AND m."project_id" = t."project_id";
UPDATE "c_assistant_prefs" SET "persona" = 'lan' WHERE "persona" NOT IN ('lan', 'pai', 'mo');
UPDATE "c_assistant_runs" SET "persona" = 'lan' WHERE "persona" NOT IN ('lan', 'pai', 'mo');
ALTER TABLE "c_assistant_prefs" DROP COLUMN IF EXISTS "traits";
ALTER TABLE "c_assistant_prefs" DROP COLUMN IF EXISTS "turn_limit_mpt";
ALTER TABLE "c_assistant_runs" DROP COLUMN IF EXISTS "custom_persona";
ALTER TABLE "c_assistant_runs" DROP COLUMN IF EXISTS "traits";
DROP TABLE IF EXISTS "c_assistant_personas";
DROP TABLE IF EXISTS "c_assistant_memos";
DELETE FROM casbin_rule WHERE ptype = 'p' AND v0 = 'creator' AND v1 = '/api/creator/assistant/*' AND v2 = 'PUT';
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1797738678759;
COMMIT;
