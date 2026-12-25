-- 回退 0062_codex_images(人物与场景的图出好就用)。
-- 这条迁移只补数据,不改结构:补上的定妆照和各个角度、「已采纳」、素材库目录旧代码同样认,回退时留着。
-- 「写设定图提示词」旧代码没有,它的模型配置和额度池里的这一项一起删掉(旧后台不认识的技能会让额度池存不了);再删 drizzle 迁移表里 0062 这一条记录。
-- 旧代码下,之后新出的设定图仍要在任务队列采纳。档案里的出图设置(visual.gen)旧代码读取时忽略,重新保存那张卡时会被去掉。
-- created_at 的值必须等于 drizzle/meta/_journal.json 里 0062_codex_images 的 when。
BEGIN;
DELETE FROM c_ai_skill_models WHERE skill = 'codex.entity.imageprompt';
DELETE FROM c_ai_skill_settings WHERE skill = 'codex.entity.imageprompt';
UPDATE c_ai_pool_types SET skills = array_remove(skills, 'codex.entity.imageprompt') WHERE 'codex.entity.imageprompt' = ANY (skills);
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798170342613;
COMMIT;
