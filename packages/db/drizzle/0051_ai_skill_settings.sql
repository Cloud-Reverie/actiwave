-- 技能设置(计费改造第二期,ADR-083):c_ai_skill_settings、c_ai_skill_models 取代 c_llm_routes、c_llm_skills。
-- 和 0050 一样分两段:
-- 1. 只增不删:建新表。生产上这一段在停服之前跑,旧服务照常读写旧表。
-- 2. 带条件的删旧:只在两张旧表都没有数据时做(全新的库:测试、CI、新环境),让结构和表定义、结构快照对齐。
--    生产库有数据,这一段什么都不做;由计费改造的内容迁移在停掉旧服务之后搬数据、删旧表
--    (apps/server/src/content-migration/skill-settings.ts)。
CREATE TABLE "c_ai_skill_models" (
	"skill" text NOT NULL,
	"model_key" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "c_ai_skill_models_skill_model_key_pk" PRIMARY KEY("skill","model_key")
);
--> statement-breakpoint
CREATE TABLE "c_ai_skill_settings" (
	"skill" text PRIMARY KEY NOT NULL,
	"default_model" text,
	"creator_choice" boolean DEFAULT true NOT NULL,
	"max_tokens" integer,
	"temperature" integer,
	"system_background" text,
	"system_output" text,
	"system_forbidden" text,
	"json_field_descs" jsonb,
	"example_pos" text,
	"example_neg" text,
	"user_template" text,
	"format" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_ai_skill_models" ADD CONSTRAINT "c_ai_skill_models_skill_c_ai_skill_settings_skill_fk" FOREIGN KEY ("skill") REFERENCES "public"."c_ai_skill_settings"("skill") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_skill_models" ADD CONSTRAINT "c_ai_skill_models_model_key_c_ai_models_key_fk" FOREIGN KEY ("model_key") REFERENCES "public"."c_ai_models"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_skill_settings" ADD CONSTRAINT "c_ai_skill_settings_default_model_c_ai_models_key_fk" FOREIGN KEY ("default_model") REFERENCES "public"."c_ai_models"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_ai_skill_models_model" ON "c_ai_skill_models" USING btree ("model_key");--> statement-breakpoint
DO $$
BEGIN
  IF to_regclass('public.c_llm_routes') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "c_llm_routes") AND NOT EXISTS (SELECT 1 FROM "c_llm_skills") THEN
    LOCK TABLE "c_llm_routes", "c_llm_skills" IN ACCESS EXCLUSIVE MODE;
    IF NOT EXISTS (SELECT 1 FROM "c_llm_routes") AND NOT EXISTS (SELECT 1 FROM "c_llm_skills") THEN
      DROP TABLE "c_llm_routes";
      DROP TABLE "c_llm_skills";
    END IF;
  END IF;
END $$;
