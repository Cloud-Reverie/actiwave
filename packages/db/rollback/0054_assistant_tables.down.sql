-- 回退 0054_assistant_tables(AI 小秘书七张表,ADR-086)。
-- 只删小秘书自己的七张表、创作者角色的 /api/creator/assistant/* 授权规则和 drizzle 迁移表里 0054 这一条记录;不碰别的数据。
-- 小秘书上线后跑这个会删掉所有创作者和小秘书的对话、每轮记录和撤销记录;
-- 小秘书改过的作品内容本身留在作品表里,不会回去。计费流水(c_ai_ledger)里 origin = 'assistant' 的行也保留。
-- 删掉迁移记录之后,再跑一次 migrate 会把这七张表重新建出来(空表)。
-- created_at 的值必须等于 drizzle/meta/_journal.json 里 0054_assistant_tables 的 when。
BEGIN;
DROP TABLE IF EXISTS "c_assistant_events";
DROP TABLE IF EXISTS "c_assistant_changesets";
DROP TABLE IF EXISTS "c_assistant_messages";
DROP TABLE IF EXISTS "c_assistant_runs";
DROP TABLE IF EXISTS "c_assistant_threads";
DROP TABLE IF EXISTS "c_assistant_control";
DROP TABLE IF EXISTS "c_assistant_prefs";
DELETE FROM casbin_rule WHERE ptype = 'p' AND v0 = 'creator' AND v1 = '/api/creator/assistant/*';
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1797688744371;
COMMIT;
