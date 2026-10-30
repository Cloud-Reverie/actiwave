CREATE TYPE "public"."generation_execution_status" AS ENUM('queued', 'running', 'calling', 'submitted', 'materializing', 'succeeded', 'failed', 'needs_reconciliation');--> statement-breakpoint
CREATE TABLE "c_generation_executions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"asset_id" uuid,
	"project_id" text NOT NULL,
	"slot" text DEFAULT '' NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"status" "generation_execution_status" DEFAULT 'queued' NOT NULL,
	"input" jsonb NOT NULL,
	"provider_id" uuid,
	"model_id" uuid,
	"context" jsonb,
	"vendor_task_id" text,
	"submitted_at" timestamp with time zone,
	"poll_started_at" timestamp with time zone,
	"result" jsonb,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"next_dispatch_at" timestamp with time zone DEFAULT now() NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_export_jobs" ADD COLUMN "lease_token" uuid;--> statement-breakpoint
ALTER TABLE "c_export_jobs" ADD COLUMN "lease_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "c_export_jobs" ADD COLUMN "attempt" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "c_export_jobs" ADD COLUMN "queue_job_id" uuid;--> statement-breakpoint
ALTER TABLE "c_generation_executions" ADD CONSTRAINT "c_generation_executions_asset_id_c_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."c_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_generation_executions" ADD CONSTRAINT "c_generation_executions_provider_id_c_llm_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."c_llm_providers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_generation_executions" ADD CONSTRAINT "c_generation_executions_model_id_c_llm_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."c_llm_models"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "c_generation_executions_asset_slot_attempt" ON "c_generation_executions" USING btree ("asset_id","slot","attempt");--> statement-breakpoint
CREATE INDEX "c_generation_executions_recovery" ON "c_generation_executions" USING btree ("status","next_dispatch_at","lease_expires_at");--> statement-breakpoint
-- 不替用户选择要丢弃的任务;发现历史重复时必须先停 worker 并人工核对。
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM c_export_jobs WHERE status IN ('pending', 'running') GROUP BY project_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'c_export_jobs 存在同项目多条进行中任务,请停 worker 核对后重试迁移';
  END IF;
END $$;
--> statement-breakpoint
UPDATE c_export_jobs SET lease_expires_at = now() WHERE status = 'running' AND lease_expires_at IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "c_export_jobs_one_active" ON "c_export_jobs" USING btree ("project_id") WHERE "c_export_jobs"."status" in ('pending', 'running');