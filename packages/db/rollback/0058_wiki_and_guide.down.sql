-- 回退 0058_wiki_and_guide:删掉 c_wiki_questions 表和 c_projects 的 guide、sample 两列(跳过的步骤、试玩时间、选的示例作品、没找到答案的问题都不留),
-- 以及 drizzle 迁移表里 0058 这一条记录。
-- created_at 的值必须等于 drizzle/meta/_journal.json 里 0058_wiki_and_guide 的 when。
BEGIN;
DROP TABLE IF EXISTS "c_wiki_questions";
ALTER TABLE "c_projects" DROP COLUMN IF EXISTS "guide", DROP COLUMN IF EXISTS "sample";
DELETE FROM casbin_rule WHERE ptype = 'p' AND v0 = 'creator' AND v1 IN ('/api/creator/sample', '/api/creator/sample/open');
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798046041125;
COMMIT;
