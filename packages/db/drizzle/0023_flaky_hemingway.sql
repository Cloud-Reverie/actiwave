CREATE TYPE "public"."budget_mode" AS ENUM('shadow', 'enforce');--> statement-breakpoint
CREATE TYPE "public"."reservation_status" AS ENUM('held', 'settled', 'released', 'needs_reconciliation');--> statement-breakpoint
CREATE TABLE "c_budget_adjustments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"operation_id" uuid NOT NULL,
	"actor_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"reason" text NOT NULL,
	"previous_milli" bigint,
	"actual_milli" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_budget_adjustments_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "c_budget_control" (
	"id" text PRIMARY KEY DEFAULT 'global' NOT NULL,
	"mode" "budget_mode" DEFAULT 'shadow' NOT NULL,
	"inflight_limit_milli" bigint DEFAULT 50000 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_budget_reservations" (
	"operation_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"project_id" uuid,
	"kind" "llm_modality" NOT NULL,
	"status" "reservation_status" DEFAULT 'held' NOT NULL,
	"held_milli" bigint,
	"actual_milli" bigint,
	"window_ids" jsonb NOT NULL,
	"mode" "budget_mode" NOT NULL,
	"would_reject" boolean DEFAULT false NOT NULL,
	"pricing" jsonb,
	"reason" text,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_budget_windows" (
	"id" uuid PRIMARY KEY NOT NULL,
	"scope" "llm_budget_scope" NOT NULL,
	"scope_key" text NOT NULL,
	"period" "llm_budget_period" NOT NULL,
	"start" timestamp with time zone NOT NULL,
	"spent_milli" bigint DEFAULT 0 NOT NULL,
	"held_milli" bigint DEFAULT 0 NOT NULL,
	"unknown_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_budget_adjustments" ADD CONSTRAINT "c_budget_adjustments_operation_id_c_budget_reservations_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."c_budget_reservations"("operation_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_budget_adjustments" ADD CONSTRAINT "c_budget_adjustments_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_budget_reservations" ADD CONSTRAINT "c_budget_reservations_operation_id_c_generation_executions_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."c_generation_executions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_budget_reservations" ADD CONSTRAINT "c_budget_reservations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_budget_reservations" ADD CONSTRAINT "c_budget_reservations_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_budget_reservations_status" ON "c_budget_reservations" USING btree ("status","accepted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "c_budget_windows_identity" ON "c_budget_windows" USING btree ("scope","scope_key","period","start");--> statement-breakpoint
INSERT INTO c_budget_control (id) VALUES ('global') ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- W2 存量调用逐笔迁移。未知费用保留 NULL;不能把旧默认 0 解释成免费。
INSERT INTO c_budget_reservations (operation_id,user_id,project_id,kind,status,held_milli,actual_milli,window_ids,mode,pricing,reason,accepted_at)
SELECT e.id,p.owner_id,p.id,CASE WHEN a.kind = 'video' THEN 'video'::llm_modality ELSE 'image'::llm_modality END,
  CASE WHEN u.id IS NOT NULL AND (u.cost_milli > 0 OR
    (CASE WHEN a.kind = 'video' THEN e.context->>'pricePerCallMilli' ELSE e.context->>'pricePerImageMilli' END) = '0')
    THEN 'settled'::reservation_status ELSE 'needs_reconciliation'::reservation_status END,
  CASE WHEN a.kind = 'video' THEN (e.context->>'pricePerCallMilli')::bigint ELSE (e.context->>'pricePerImageMilli')::bigint END,
  CASE WHEN u.cost_milli > 0 OR (CASE WHEN a.kind = 'video' THEN e.context->>'pricePerCallMilli' ELSE e.context->>'pricePerImageMilli' END) = '0'
    THEN u.cost_milli ELSE NULL END,
  '[]'::jsonb,'shadow',e.context,'W2 存量调用迁移,未知费用需核对',e.created_at
FROM c_generation_executions e LEFT JOIN c_assets a ON a.id=e.asset_id LEFT JOIN c_projects p ON p.id::text=e.project_id
LEFT JOIN c_llm_usage u ON u.operation_id=e.id
WHERE u.id IS NOT NULL OR e.vendor_task_id IS NOT NULL OR e.result IS NOT NULL OR e.status IN ('calling','needs_reconciliation')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO casbin_rule (id,ptype,v0,v1,v2)
SELECT gen_random_uuid(),'p','creator','/api/creator/tasks/quota','GET'
WHERE NOT EXISTS (SELECT 1 FROM casbin_rule WHERE ptype='p' AND v0='creator' AND v1='/api/creator/tasks/quota' AND v2='GET');
