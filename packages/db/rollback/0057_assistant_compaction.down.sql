-- 回退 0057_assistant_compaction(小秘书对话压缩,ADR-093)。
-- 删掉压缩记录表、模型的上下文长度和压缩阈值两列,以及 drizzle 迁移表里 0057 这一条记录。
-- 消息表没有动过:回退之后对话照旧按全部消息发给模型。压缩过的长对话会重新变长,超出模型上下文的按「对话太长」停下。
-- 全局设置里去掉的 compactThresholdTokens 不用补:旧版本缺这一项时按默认值走,它本来也没有起作用。
-- created_at 的值必须等于 drizzle/meta/_journal.json 里 0057_assistant_compaction 的 when。
BEGIN;
DROP TABLE IF EXISTS "c_assistant_compactions";
ALTER TABLE "c_ai_models" DROP CONSTRAINT IF EXISTS "c_ai_models_context_window";
ALTER TABLE "c_ai_models" DROP CONSTRAINT IF EXISTS "c_ai_models_compact_threshold";
ALTER TABLE "c_ai_models" DROP COLUMN IF EXISTS "context_window";
ALTER TABLE "c_ai_models" DROP COLUMN IF EXISTS "compact_threshold";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798045033294;
COMMIT;
