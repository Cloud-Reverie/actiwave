-- 渠道与模型(计费改造第一期,ADR-082):c_ai_channels、c_ai_models 取代 c_llm_providers、c_llm_models。
-- drizzle-kit 生成的语句手工分成两段:
-- 1. 只增不删:建新表,给 c_generation_executions、c_llm_routes 加引用新表的列(先允许为空)。生产上这一段在停服之前跑,
--    旧服务照常读写旧表和旧列,不受影响。
-- 2. 带条件的删旧:只在旧表里没有任何数据时做(全新的库:测试、CI、新环境),让结构和表定义、结构快照对齐。
--    生产库有数据,这一段什么都不做;由计费改造的内容迁移在停掉旧服务之后,在转换配置和作品的同一个事务里
--    搬数据、删旧列旧表(apps/server/src/content-migration/ai-models.ts)。表是空的才加锁再查一次,有数据的库不加锁。
CREATE TABLE "c_ai_channels" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"vendor" text DEFAULT '' NOT NULL,
	"protocol" text NOT NULL,
	"base_url" text NOT NULL,
	"api_key_enc" text NOT NULL,
	"key_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" text DEFAULT 'CNY' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"fail_streak" integer DEFAULT 0 NOT NULL,
	"cooldown_until" timestamp with time zone,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_ai_channels_currency" CHECK ("c_ai_channels"."currency" in ('CNY', 'USD'))
);
--> statement-breakpoint
CREATE TABLE "c_ai_models" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"modality" "llm_modality" NOT NULL,
	"channel_id" uuid NOT NULL,
	"upstream" text NOT NULL,
	"cost" jsonb NOT NULL,
	"cost_version" text NOT NULL,
	"scope" text DEFAULT 'internal' NOT NULL,
	"note" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_ai_models_key" CHECK ("c_ai_models"."key" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length("c_ai_models"."key") <= 64),
	CONSTRAINT "c_ai_models_scope" CHECK ("c_ai_models"."scope" in ('creator', 'internal', 'offline'))
);
--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD CONSTRAINT "c_ai_models_channel_id_c_ai_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."c_ai_channels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "c_ai_channels_name" ON "c_ai_channels" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "c_ai_models_upstream" ON "c_ai_models" USING btree ("channel_id","upstream");--> statement-breakpoint
ALTER TABLE "c_generation_executions" ADD COLUMN "channel_id" uuid;--> statement-breakpoint
ALTER TABLE "c_generation_executions" ADD COLUMN "model_key" text;--> statement-breakpoint
ALTER TABLE "c_llm_routes" ADD COLUMN "model_key" text;--> statement-breakpoint
ALTER TABLE "c_generation_executions" ADD CONSTRAINT "c_generation_executions_channel_id_c_ai_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."c_ai_channels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_generation_executions" ADD CONSTRAINT "c_generation_executions_model_key_c_ai_models_key_fk" FOREIGN KEY ("model_key") REFERENCES "public"."c_ai_models"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_llm_routes" ADD CONSTRAINT "c_llm_routes_model_key_c_ai_models_key_fk" FOREIGN KEY ("model_key") REFERENCES "public"."c_ai_models"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
DO $$
BEGIN
  IF to_regclass('public.c_llm_providers') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "c_llm_providers") AND NOT EXISTS (SELECT 1 FROM "c_llm_routes")
     AND NOT EXISTS (SELECT 1 FROM "c_generation_executions") THEN
    LOCK TABLE "c_llm_providers", "c_llm_models", "c_llm_routes", "c_generation_executions" IN ACCESS EXCLUSIVE MODE;
    IF NOT EXISTS (SELECT 1 FROM "c_llm_providers") AND NOT EXISTS (SELECT 1 FROM "c_llm_routes")
       AND NOT EXISTS (SELECT 1 FROM "c_generation_executions") THEN
      ALTER TABLE "c_generation_executions" DROP COLUMN "provider_id";
      ALTER TABLE "c_generation_executions" DROP COLUMN "model_id";
      ALTER TABLE "c_llm_routes" DROP COLUMN "model_id";
      ALTER TABLE "c_llm_routes" DROP COLUMN "fallback_model_id";
      ALTER TABLE "c_llm_routes" ALTER COLUMN "model_key" SET NOT NULL;
      DROP TABLE "c_llm_models";
      DROP TABLE "c_llm_providers";
    END IF;
  END IF;
END $$;
