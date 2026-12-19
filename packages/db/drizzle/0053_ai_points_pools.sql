-- 点数、额度池与套餐(计费改造第四期,ADR-085):售价(c_ai_models 加售价列,c_ai_prices 售价版本)、
-- 额度池类型与挑池顺序、套餐、用户的套餐与额度池、点数变动、后台改动记录、保险丝触发记录;
-- c_ai_control 取代 c_budget_control 和 c_llm_budgets(平台保险丝按发起方分,个人限额换成额度池)。
-- 和 0050~0052 一样分两段:
-- 1. 只增不删:建新表、加列、写入内测期的默认配置(额度池、挑池顺序、两个套餐、平台开关)。生产上这一段在停服之前跑。
-- 2. 带条件的删旧:只在 c_llm_budgets 没有数据、c_budget_control 只有 0023 建的默认行时做(全新的库:测试、CI、新环境)。
--    生产库有数据,由计费改造的内容迁移在停掉旧服务之后搬过去、删旧表(apps/server/src/content-migration/plans.ts)。
CREATE TYPE "public"."ai_credit_move_kind" AS ENUM('hold', 'settle', 'release', 'refund', 'adjust');--> statement-breakpoint
CREATE TYPE "public"."ai_fuse" AS ENUM('manual', 'assistant', 'inflight');--> statement-breakpoint
CREATE TYPE "public"."ai_initiator" AS ENUM('manual', 'assistant');--> statement-breakpoint
CREATE TYPE "public"."ai_pool_period" AS ENUM('daily', 'weekly', 'monthly');--> statement-breakpoint
CREATE TYPE "public"."ai_pool_source" AS ENUM('plan', 'gift', 'purchase', 'event', 'compensation');--> statement-breakpoint
CREATE TABLE "c_ai_config_changes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"actor_id" uuid,
	"target" text NOT NULL,
	"target_id" text,
	"summary" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"reason" text DEFAULT '' NOT NULL,
	"affected_users" integer DEFAULT 0 NOT NULL,
	"affected_mpt" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_ai_control" (
	"id" text PRIMARY KEY DEFAULT 'global' NOT NULL,
	"mode" "budget_mode" DEFAULT 'shadow' NOT NULL,
	"manual_daily_limit_milli" bigint DEFAULT 50000 NOT NULL,
	"assistant_daily_limit_milli" bigint DEFAULT 200000 NOT NULL,
	"inflight_limit_milli" bigint DEFAULT 50000 NOT NULL,
	"alert_near_limit" boolean DEFAULT true NOT NULL,
	"sale_coefficient_permille" integer DEFAULT 1000 NOT NULL,
	"usd_rate_permille" integer DEFAULT 7000 NOT NULL,
	"new_user_plan_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_ai_control_singleton" CHECK ("c_ai_control"."id" = 'global'),
	CONSTRAINT "c_ai_control_coefficient" CHECK ("c_ai_control"."sale_coefficient_permille" between 1 and 100000),
	CONSTRAINT "c_ai_control_usd_rate" CHECK ("c_ai_control"."usd_rate_permille" between 1000 and 100000)
);
--> statement-breakpoint
CREATE TABLE "c_ai_credit_moves" (
	"id" uuid PRIMARY KEY NOT NULL,
	"pool_id" uuid NOT NULL,
	"kind" "ai_credit_move_kind" NOT NULL,
	"amount_mpt" bigint NOT NULL,
	"call_id" uuid,
	"change_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_ai_fuse_trips" (
	"day" date NOT NULL,
	"fuse" "ai_fuse" NOT NULL,
	"limit_milli" bigint NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_ai_fuse_trips_day_fuse_pk" PRIMARY KEY("day","fuse")
);
--> statement-breakpoint
CREATE TABLE "c_ai_pick_orders" (
	"initiator" "ai_initiator" NOT NULL,
	"pool_type_id" uuid NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "c_ai_pick_orders_initiator_pool_type_id_pk" PRIMARY KEY("initiator","pool_type_id")
);
--> statement-breakpoint
CREATE TABLE "c_ai_plan_pools" (
	"plan_id" uuid NOT NULL,
	"pool_type_id" uuid NOT NULL,
	"points_mpt" bigint NOT NULL,
	"period" "ai_pool_period" DEFAULT 'daily' NOT NULL,
	"discount_permille" integer DEFAULT 1000 NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "c_ai_plan_pools_plan_id_pool_type_id_pk" PRIMARY KEY("plan_id","pool_type_id"),
	CONSTRAINT "c_ai_plan_pools_points" CHECK ("c_ai_plan_pools"."points_mpt" >= 0),
	CONSTRAINT "c_ai_plan_pools_discount" CHECK ("c_ai_plan_pools"."discount_permille" between 0 and 1000)
);
--> statement-breakpoint
CREATE TABLE "c_ai_plans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"discount_permille" integer DEFAULT 1000 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_ai_plans_discount" CHECK ("c_ai_plans"."discount_permille" between 0 and 1000)
);
--> statement-breakpoint
CREATE TABLE "c_ai_pool_types" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'normal' NOT NULL,
	"skills" text[] DEFAULT '{}'::text[] NOT NULL,
	"models" text[],
	"sort" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_ai_pool_types_kind" CHECK ("c_ai_pool_types"."kind" in ('normal', 'compensation'))
);
--> statement-breakpoint
CREATE TABLE "c_ai_pools" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"pool_type_id" uuid NOT NULL,
	"source" "ai_pool_source" NOT NULL,
	"plan_id" uuid,
	"period" "ai_pool_period",
	"granted_mpt" bigint DEFAULT 0 NOT NULL,
	"discount_permille" integer DEFAULT 1000 NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"reason" text,
	"change_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_ai_pools_granted" CHECK ("c_ai_pools"."granted_mpt" >= 0),
	CONSTRAINT "c_ai_pools_discount" CHECK ("c_ai_pools"."discount_permille" between 0 and 1000)
);
--> statement-breakpoint
CREATE TABLE "c_ai_prices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"model_key" text NOT NULL,
	"version" text NOT NULL,
	"mode" text NOT NULL,
	"coefficient_permille" integer,
	"usd_rate_permille" integer,
	"table" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_ai_user_plans" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"plan_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text
);
--> statement-breakpoint
ALTER TABLE "c_ai_usage_daily" DROP CONSTRAINT "c_ai_usage_daily_identity";--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD COLUMN "pool_id" uuid;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD COLUMN "pool_type_id" uuid;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD COLUMN "list_mpt" bigint;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD COLUMN "held_mpt" bigint;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD COLUMN "charged_mpt" bigint;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD COLUMN "model_discount_permille" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD COLUMN "pool_discount_permille" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD COLUMN "plan_discount_permille" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD COLUMN "sale_version" text;--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD COLUMN "price_mode" text DEFAULT 'coefficient' NOT NULL;--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD COLUMN "price_coefficient_permille" integer;--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD COLUMN "sale" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD COLUMN "sale_version" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD COLUMN "discount_permille" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD COLUMN "discount_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "c_ai_usage_daily" ADD COLUMN "pool_type_id" uuid;--> statement-breakpoint
ALTER TABLE "c_ai_usage_daily" ADD COLUMN "charged_mpt" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "c_ai_usage_daily" ADD COLUMN "held_mpt" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "c_ai_config_changes" ADD CONSTRAINT "c_ai_config_changes_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_control" ADD CONSTRAINT "c_ai_control_new_user_plan_id_c_ai_plans_id_fk" FOREIGN KEY ("new_user_plan_id") REFERENCES "public"."c_ai_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_credit_moves" ADD CONSTRAINT "c_ai_credit_moves_pool_id_c_ai_pools_id_fk" FOREIGN KEY ("pool_id") REFERENCES "public"."c_ai_pools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_credit_moves" ADD CONSTRAINT "c_ai_credit_moves_change_id_c_ai_config_changes_id_fk" FOREIGN KEY ("change_id") REFERENCES "public"."c_ai_config_changes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_pick_orders" ADD CONSTRAINT "c_ai_pick_orders_pool_type_id_c_ai_pool_types_id_fk" FOREIGN KEY ("pool_type_id") REFERENCES "public"."c_ai_pool_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_plan_pools" ADD CONSTRAINT "c_ai_plan_pools_plan_id_c_ai_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."c_ai_plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_plan_pools" ADD CONSTRAINT "c_ai_plan_pools_pool_type_id_c_ai_pool_types_id_fk" FOREIGN KEY ("pool_type_id") REFERENCES "public"."c_ai_pool_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_pools" ADD CONSTRAINT "c_ai_pools_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_pools" ADD CONSTRAINT "c_ai_pools_pool_type_id_c_ai_pool_types_id_fk" FOREIGN KEY ("pool_type_id") REFERENCES "public"."c_ai_pool_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_pools" ADD CONSTRAINT "c_ai_pools_plan_id_c_ai_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."c_ai_plans"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_pools" ADD CONSTRAINT "c_ai_pools_change_id_c_ai_config_changes_id_fk" FOREIGN KEY ("change_id") REFERENCES "public"."c_ai_config_changes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_prices" ADD CONSTRAINT "c_ai_prices_model_key_c_ai_models_key_fk" FOREIGN KEY ("model_key") REFERENCES "public"."c_ai_models"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_prices" ADD CONSTRAINT "c_ai_prices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_user_plans" ADD CONSTRAINT "c_ai_user_plans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_user_plans" ADD CONSTRAINT "c_ai_user_plans_plan_id_c_ai_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."c_ai_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_ai_config_changes_target" ON "c_ai_config_changes" USING btree ("target","target_id","created_at");--> statement-breakpoint
CREATE INDEX "c_ai_credit_moves_pool" ON "c_ai_credit_moves" USING btree ("pool_id");--> statement-breakpoint
CREATE INDEX "c_ai_credit_moves_call" ON "c_ai_credit_moves" USING btree ("call_id");--> statement-breakpoint
CREATE INDEX "c_ai_credit_moves_change" ON "c_ai_credit_moves" USING btree ("change_id");--> statement-breakpoint
CREATE UNIQUE INDEX "c_ai_plans_name" ON "c_ai_plans" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "c_ai_pool_types_name" ON "c_ai_pool_types" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "c_ai_pool_types_compensation" ON "c_ai_pool_types" USING btree ("kind") WHERE "c_ai_pool_types"."kind" = 'compensation';--> statement-breakpoint
CREATE INDEX "c_ai_pools_user" ON "c_ai_pools" USING btree ("user_id","expires_at");--> statement-breakpoint
CREATE INDEX "c_ai_pools_change" ON "c_ai_pools" USING btree ("change_id");--> statement-breakpoint
CREATE UNIQUE INDEX "c_ai_pools_plan_period" ON "c_ai_pools" USING btree ("user_id","pool_type_id","starts_at") WHERE "c_ai_pools"."source" = 'plan' and "c_ai_pools"."revoked_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "c_ai_pools_compensation" ON "c_ai_pools" USING btree ("user_id") WHERE "c_ai_pools"."source" = 'compensation';--> statement-breakpoint
CREATE INDEX "c_ai_prices_model" ON "c_ai_prices" USING btree ("model_key","created_at");--> statement-breakpoint
CREATE INDEX "c_ai_user_plans_plan" ON "c_ai_user_plans" USING btree ("plan_id");--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD CONSTRAINT "c_ai_ledger_pool_id_c_ai_pools_id_fk" FOREIGN KEY ("pool_id") REFERENCES "public"."c_ai_pools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD CONSTRAINT "c_ai_ledger_pool_type_id_c_ai_pool_types_id_fk" FOREIGN KEY ("pool_type_id") REFERENCES "public"."c_ai_pool_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_ai_ledger_pool" ON "c_ai_ledger" USING btree ("pool_id");--> statement-breakpoint
ALTER TABLE "c_ai_usage_daily" ADD CONSTRAINT "c_ai_usage_daily_identity" UNIQUE NULLS NOT DISTINCT("day","payer_id","project_id","skill","kind","model_key","channel_id","origin","pool_type_id");--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD CONSTRAINT "c_ai_models_price_mode" CHECK ("c_ai_models"."price_mode" in ('coefficient', 'manual'));--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD CONSTRAINT "c_ai_models_discount" CHECK ("c_ai_models"."discount_permille" between 0 and 1000);--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD CONSTRAINT "c_ai_models_coefficient" CHECK ("c_ai_models"."price_coefficient_permille" is null or "c_ai_models"."price_coefficient_permille" between 1 and 100000);--> statement-breakpoint
-- 内测期的默认配置(方案「套餐与额度池」,后台随时可改):额度池类型、挑池顺序、两个套餐、平台开关。
-- 只在还没有额度池类型时写入(幂等)。技能清单与 packages/db/src/skills.ts 对齐(测试核对每个技能至少在一个额度池里)。
DO $$
DECLARE
  creation uuid := gen_random_uuid();
  assistant uuid := gen_random_uuid();
  assistant_free uuid := gen_random_uuid();
  beta uuid := gen_random_uuid();
  free_plan uuid := gen_random_uuid();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "c_ai_pool_types") THEN
    INSERT INTO "c_ai_pool_types" ("id", "name", "kind", "skills", "models", "sort") VALUES
      (creation, '创作池', 'normal', ARRAY['shot.beat.frame', 'codex.entity.character.imageset.generate', 'codex.entity.scene.imageset.generate', 'codex.entity.item.imageset.generate', 'storyline.backdrop', 'video.beat', 'tts.dialogue', 'shot.beat.videoprompt', 'shot.beat.imageprompt', 'codex.entity.character.profile.expand', 'codex.entity.scene.profile.expand', 'codex.entity.item.profile.expand', 'codex.bio', 'work.codexLabels', 'ending.hint', 'ending.echoes', 'chapter.recap', 'wizard.polish', 'wizard.design', 'wizard.story.shots', 'wizard.story.endings', 'work.theme', 'work.translate']::text[], NULL, 10),
      (assistant, '秘书池', 'normal', ARRAY['shot.beat.videoprompt', 'shot.beat.imageprompt', 'codex.entity.character.profile.expand', 'codex.entity.scene.profile.expand', 'codex.entity.item.profile.expand', 'codex.bio', 'work.codexLabels', 'ending.hint', 'ending.echoes', 'chapter.recap', 'wizard.polish', 'wizard.design', 'wizard.story.shots', 'wizard.story.endings', 'work.theme', 'work.translate', 'assistant.chat', 'assistant.util']::text[], NULL, 20),
      (assistant_free, '秘书池·免费', 'normal', ARRAY['assistant.chat', 'assistant.util']::text[], ARRAY['minimax-m3-1-flash']::text[], 30),
      (gen_random_uuid(), '常驻补偿池', 'compensation', '{}'::text[], NULL, 1000);
    INSERT INTO "c_ai_pick_orders" ("initiator", "pool_type_id", "position") VALUES
      ('manual', creation, 0),
      ('assistant', creation, 0), ('assistant', assistant, 1), ('assistant', assistant_free, 2);
    INSERT INTO "c_ai_plans" ("id", "name", "note", "sort") VALUES
      (beta, '内测创作者', '全部受邀创作者', 10),
      (free_plan, '免费', '内测期默认没有人；公开上线后可以设成新用户默认套餐', 20);
    INSERT INTO "c_ai_plan_pools" ("plan_id", "pool_type_id", "points_mpt", "period", "position") VALUES
      (beta, creation, 715000, 'daily', 0), (beta, assistant, 715000, 'daily', 1),
      (free_plan, creation, 72000, 'daily', 0), (free_plan, assistant_free, 143000, 'daily', 1);
    INSERT INTO "c_ai_control" ("id", "new_user_plan_id") VALUES ('global', beta)
      ON CONFLICT ("id") DO UPDATE SET "new_user_plan_id" = EXCLUDED."new_user_plan_id";
  END IF;
END $$;--> statement-breakpoint
-- 创作端的点数余额(顶栏胶囊、「我的额度」):GET /api/creator/credits 和 /api/creator/usage 平级,单独授权(同 0052)。
INSERT INTO casbin_rule (id,ptype,v0,v1,v2)
SELECT gen_random_uuid(),'p','creator','/api/creator/credits','GET'
WHERE NOT EXISTS (SELECT 1 FROM casbin_rule WHERE ptype='p' AND v0='creator' AND v1='/api/creator/credits' AND v2='GET');--> statement-breakpoint
DO $$
BEGIN
  IF to_regclass('public.c_llm_budgets') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "c_llm_budgets")
     AND NOT EXISTS (SELECT 1 FROM "c_budget_control" WHERE "mode" <> 'shadow' OR "inflight_limit_milli" <> 50000) THEN
    LOCK TABLE "c_llm_budgets", "c_budget_control" IN ACCESS EXCLUSIVE MODE;
    IF NOT EXISTS (SELECT 1 FROM "c_llm_budgets")
       AND NOT EXISTS (SELECT 1 FROM "c_budget_control" WHERE "mode" <> 'shadow' OR "inflight_limit_milli" <> 50000) THEN
      DROP TABLE "c_llm_budgets";
      DROP TABLE "c_budget_control";
      -- 旧账表 c_budget_windows 还有数据时(0052 没删、等内容迁移搬账)它还用着这两个枚举,留给内容迁移删
      IF to_regclass('public.c_budget_windows') IS NULL THEN
        DROP TYPE "public"."llm_budget_period";
        DROP TYPE "public"."llm_budget_scope";
      END IF;
    END IF;
  END IF;
END $$;