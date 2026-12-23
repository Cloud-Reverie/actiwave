-- 回退 0060_text_skill_models(文本技能的默认模型换成 DeepSeek,「秘书池·免费」限定的模型改成建过的那个)。
-- 这条迁移只改后台配置,不改结构:改过的调用顺序、默认模型和额度池限定旧代码同样认,回退时留着,只删 drizzle 迁移表里 0060 这一条记录。
-- 要改回 MiniMax-M3 默认,在后台「技能」页逐个调,或者把 c_ai_skill_settings.default_model 改回 'minimax-m3'。
-- created_at 的值必须等于 drizzle/meta/_journal.json 里 0060_text_skill_models 的 when。
BEGIN;
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798061924258;
COMMIT;
