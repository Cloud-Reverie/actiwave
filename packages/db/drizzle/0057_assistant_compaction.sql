CREATE TABLE "c_assistant_compactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"thread_id" uuid NOT NULL,
	"run_id" uuid,
	"seq" integer NOT NULL,
	"trim_seq" integer NOT NULL,
	"summary_seq" integer,
	"head" text,
	"tokens_before" integer NOT NULL,
	"tokens_after" integer NOT NULL,
	"model_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_assistant_compactions_summary" CHECK (("c_assistant_compactions"."summary_seq" is null) = ("c_assistant_compactions"."head" is null))
);
--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD COLUMN "context_window" integer;--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD COLUMN "compact_threshold" integer;--> statement-breakpoint
ALTER TABLE "c_assistant_compactions" ADD CONSTRAINT "c_assistant_compactions_thread_id_c_assistant_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."c_assistant_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_compactions" ADD CONSTRAINT "c_assistant_compactions_run_id_c_assistant_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."c_assistant_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_assistant_compactions_thread" ON "c_assistant_compactions" USING btree ("thread_id","created_at");--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD CONSTRAINT "c_ai_models_context_window" CHECK ("c_ai_models"."context_window" is null or ("c_ai_models"."modality" = 'chat' and "c_ai_models"."context_window" between 4000 and 10000000));--> statement-breakpoint
ALTER TABLE "c_ai_models" ADD CONSTRAINT "c_ai_models_compact_threshold" CHECK ("c_ai_models"."compact_threshold" is null or ("c_ai_models"."modality" = 'chat' and "c_ai_models"."compact_threshold" >= 40000));--> statement-breakpoint
UPDATE "c_assistant_control" SET "settings" = "settings" - 'compactThresholdTokens' WHERE "settings" ? 'compactThresholdTokens';
