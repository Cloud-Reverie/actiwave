-- ADR-032 · skill 覆盖层结构化:System Prompt 拆三段(背景/产物/禁止)+ json 字段级描述 + 正反例 + 参数覆盖
-- 旧 system_prompt 列保留作 legacy 兜底:三段与 json_field_descs 全空且它非空时,整段覆盖仍生效;
-- admin 在新编辑器里保存一次即自然迁移为分段(system_prompt 落 NULL)。
ALTER TABLE "c_llm_skills" ADD COLUMN "system_background" text;
ALTER TABLE "c_llm_skills" ADD COLUMN "system_output" text;
ALTER TABLE "c_llm_skills" ADD COLUMN "system_forbidden" text;
ALTER TABLE "c_llm_skills" ADD COLUMN "json_field_descs" jsonb;
ALTER TABLE "c_llm_skills" ADD COLUMN "example_pos" text;
ALTER TABLE "c_llm_skills" ADD COLUMN "example_neg" text;
ALTER TABLE "c_llm_skills" ADD COLUMN "max_tokens" integer;
ALTER TABLE "c_llm_skills" ADD COLUMN "temperature" integer;
