-- 账本(计费改造第三期,ADR-084):c_ai_ledger 一次调用一行,取代 c_budget_reservations(预占)和 c_llm_usage(流水);
-- c_ai_adjustments 取代 c_budget_adjustments;c_ai_usage_daily 按天汇总(取代 c_budget_windows 这类投影);
-- c_ai_channel_bills、c_ai_channel_months 渠道账单与月度对账;渠道加账单读取的时间和错误。
-- 和 0050、0051 一样分两段:
-- 1. 只增不删:建新表、加列。生产上这一段在停服之前跑,旧服务照常读写旧表。
-- 2. 带条件的删旧:只在四张旧表都没有数据时做(全新的库:测试、CI、新环境),让结构和表定义、结构快照对齐。
--    生产库有数据,这一段什么都不做;由计费改造的内容迁移在停掉旧服务之后搬账、删旧表
--    (apps/server/src/content-migration/ledger.ts)。
CREATE TYPE "public"."ai_call_origin" AS ENUM('manual', 'batch', 'assistant', 'platform');--> statement-breakpoint
CREATE TYPE "public"."ai_ledger_status" AS ENUM('held', 'settled', 'released', 'needs_reconciliation', 'undelivered');--> statement-breakpoint
CREATE TABLE "c_ai_adjustments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"call_id" uuid NOT NULL,
	"actor_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"outcome" "ai_ledger_status" NOT NULL,
	"reason" text NOT NULL,
	"previous_status" "ai_ledger_status" NOT NULL,
	"previous_milli" bigint,
	"cost_milli" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_ai_adjustments_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "c_ai_channel_bills" (
	"id" uuid PRIMARY KEY NOT NULL,
	"channel_id" uuid NOT NULL,
	"day" date NOT NULL,
	"model" text NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	"usage" jsonb NOT NULL,
	"original_micro" bigint NOT NULL,
	"settled_micro" bigint NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_ai_channel_months" (
	"channel_id" uuid NOT NULL,
	"month" date NOT NULL,
	"bill_micro" bigint,
	"balanced_at" timestamp with time zone,
	"balanced_by" uuid,
	"note" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_ai_channel_months_channel_id_month_pk" PRIMARY KEY("channel_id","month")
);
--> statement-breakpoint
CREATE TABLE "c_ai_ledger" (
	"id" uuid PRIMARY KEY NOT NULL,
	"call_id" uuid,
	"payer_id" uuid,
	"initiator_id" uuid,
	"project_id" uuid,
	"skill" text NOT NULL,
	"kind" "llm_modality" NOT NULL,
	"model_key" text,
	"channel_id" uuid,
	"upstream" text DEFAULT '' NOT NULL,
	"origin" "ai_call_origin" DEFAULT 'manual' NOT NULL,
	"origin_ref" text,
	"status" "ai_ledger_status" DEFAULT 'held' NOT NULL,
	"usage" jsonb,
	"estimated_milli" bigint,
	"cost_milli" bigint,
	"cost_micro" bigint,
	"currency" text,
	"cost_version" text,
	"mode" "budget_mode" NOT NULL,
	"would_reject" boolean DEFAULT false NOT NULL,
	"reason" text,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_ai_ledger_call_id_unique" UNIQUE("call_id")
);
--> statement-breakpoint
CREATE TABLE "c_ai_usage_daily" (
	"id" uuid PRIMARY KEY NOT NULL,
	"day" date NOT NULL,
	"payer_id" uuid,
	"project_id" uuid,
	"skill" text NOT NULL,
	"kind" "llm_modality" NOT NULL,
	"model_key" text,
	"channel_id" uuid,
	"origin" "ai_call_origin" NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"settled" integer DEFAULT 0 NOT NULL,
	"released" integer DEFAULT 0 NOT NULL,
	"undelivered" integer DEFAULT 0 NOT NULL,
	"pending" integer DEFAULT 0 NOT NULL,
	"cost_milli" bigint DEFAULT 0 NOT NULL,
	"charged_milli" bigint DEFAULT 0 NOT NULL,
	"undelivered_milli" bigint DEFAULT 0 NOT NULL,
	"held_milli" bigint DEFAULT 0 NOT NULL,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_ai_usage_daily_identity" UNIQUE NULLS NOT DISTINCT("day","payer_id","project_id","skill","kind","model_key","channel_id","origin")
);
--> statement-breakpoint
ALTER TABLE "c_ai_channels" ADD COLUMN "bill_read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "c_ai_channels" ADD COLUMN "bill_error" text;--> statement-breakpoint
ALTER TABLE "c_ai_adjustments" ADD CONSTRAINT "c_ai_adjustments_call_id_c_ai_ledger_call_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."c_ai_ledger"("call_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_adjustments" ADD CONSTRAINT "c_ai_adjustments_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_channel_bills" ADD CONSTRAINT "c_ai_channel_bills_channel_id_c_ai_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."c_ai_channels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_channel_months" ADD CONSTRAINT "c_ai_channel_months_channel_id_c_ai_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."c_ai_channels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_channel_months" ADD CONSTRAINT "c_ai_channel_months_balanced_by_users_id_fk" FOREIGN KEY ("balanced_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD CONSTRAINT "c_ai_ledger_call_id_c_generation_executions_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."c_generation_executions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD CONSTRAINT "c_ai_ledger_payer_id_users_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD CONSTRAINT "c_ai_ledger_initiator_id_users_id_fk" FOREIGN KEY ("initiator_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD CONSTRAINT "c_ai_ledger_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD CONSTRAINT "c_ai_ledger_model_key_c_ai_models_key_fk" FOREIGN KEY ("model_key") REFERENCES "public"."c_ai_models"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_ai_ledger" ADD CONSTRAINT "c_ai_ledger_channel_id_c_ai_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."c_ai_channels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "c_ai_channel_bills_identity" ON "c_ai_channel_bills" USING btree ("channel_id","day","model");--> statement-breakpoint
CREATE INDEX "c_ai_ledger_payer_time" ON "c_ai_ledger" USING btree ("payer_id","accepted_at");--> statement-breakpoint
CREATE INDEX "c_ai_ledger_project_time" ON "c_ai_ledger" USING btree ("project_id","accepted_at");--> statement-breakpoint
CREATE INDEX "c_ai_ledger_status_time" ON "c_ai_ledger" USING btree ("status","accepted_at");--> statement-breakpoint
CREATE INDEX "c_ai_ledger_time" ON "c_ai_ledger" USING btree ("accepted_at");--> statement-breakpoint
CREATE INDEX "c_ai_ledger_updated" ON "c_ai_ledger" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "c_ai_usage_daily_day" ON "c_ai_usage_daily" USING btree ("day");--> statement-breakpoint
-- 创作端「我的额度」的用量明细:GET /api/creator/usage 和 /api/creator/tasks 平级,projects/* 通配覆盖不到,单独授权(同 0049)。
INSERT INTO casbin_rule (id,ptype,v0,v1,v2)
SELECT gen_random_uuid(),'p','creator','/api/creator/usage','GET'
WHERE NOT EXISTS (SELECT 1 FROM casbin_rule WHERE ptype='p' AND v0='creator' AND v1='/api/creator/usage' AND v2='GET');--> statement-breakpoint
DO $$
BEGIN
  IF to_regclass('public.c_budget_reservations') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "c_budget_reservations") AND NOT EXISTS (SELECT 1 FROM "c_budget_adjustments")
     AND NOT EXISTS (SELECT 1 FROM "c_llm_usage") AND NOT EXISTS (SELECT 1 FROM "c_budget_windows") THEN
    LOCK TABLE "c_budget_adjustments", "c_budget_reservations", "c_budget_windows", "c_llm_usage" IN ACCESS EXCLUSIVE MODE;
    IF NOT EXISTS (SELECT 1 FROM "c_budget_reservations") AND NOT EXISTS (SELECT 1 FROM "c_budget_adjustments")
       AND NOT EXISTS (SELECT 1 FROM "c_llm_usage") AND NOT EXISTS (SELECT 1 FROM "c_budget_windows") THEN
      DROP TABLE "c_budget_adjustments";
      DROP TABLE "c_budget_reservations";
      DROP TABLE "c_budget_windows";
      DROP TABLE "c_llm_usage";
      DROP TYPE "public"."reservation_status";
    END IF;
  END IF;
END $$;