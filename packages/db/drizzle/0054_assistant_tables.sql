-- AI 小秘书(ADR-086):七张 c_assistant_* 表。
-- 对话(threads)、消息(messages)、每一轮的运行记录(runs)、每轮暂存的改动(changesets)、后台设置(control,单行)、
-- 每个创作者的偏好(prefs),以及 worker 写给界面的每轮事件(events,第四期,ADR-090)。小秘书上线之前随各期往这一条里加。只新建,不给已有的表加列、不改已有数据;外键都指向已有表(users、c_projects)。
-- 另给创作者角色加 /api/creator/assistant/* 的四条授权规则(和 /api/creator/projects/* 平级,keyMatch2 不会覆盖到)。
-- 回退:packages/db/rollback/0054_assistant_tables.down.sql 删掉这七张表、这四条规则和本条迁移记录,别的表不受影响。
CREATE TABLE "c_assistant_changesets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"ops" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"diff" jsonb,
	"undo" jsonb,
	"format_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied_at" timestamp with time zone,
	"undone_at" timestamp with time zone,
	CONSTRAINT "c_assistant_changesets_status" CHECK ("c_assistant_changesets"."status" in ('pending', 'applied', 'discarded', 'undone'))
);
--> statement-breakpoint
CREATE TABLE "c_assistant_control" (
	"id" text PRIMARY KEY DEFAULT 'global' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_assistant_control_singleton" CHECK ("c_assistant_control"."id" = 'global')
);
--> statement-breakpoint
CREATE TABLE "c_assistant_events" (
	"run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"event" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_assistant_events_run_id_seq_pk" PRIMARY KEY("run_id","seq")
);
--> statement-breakpoint
CREATE TABLE "c_assistant_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"thread_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"role" text NOT NULL,
	"content" jsonb NOT NULL,
	"format_version" integer DEFAULT 1 NOT NULL,
	"run_id" uuid,
	"text" text,
	"usage" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_assistant_messages_role" CHECK ("c_assistant_messages"."role" in ('user', 'assistant', 'toolResult'))
);
--> statement-breakpoint
CREATE TABLE "c_assistant_prefs" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"persona" text DEFAULT 'lan' NOT NULL,
	"mode" text DEFAULT 'preview' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_assistant_prefs_mode" CHECK ("c_assistant_prefs"."mode" in ('preview', 'direct'))
);
--> statement-breakpoint
CREATE TABLE "c_assistant_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"thread_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"project_id" uuid,
	"status" text DEFAULT 'queued' NOT NULL,
	"stop_reason" text,
	"error" text,
	"steps" integer DEFAULT 0 NOT NULL,
	"model_key" text,
	"persona" text NOT NULL,
	"prompt_version" integer NOT NULL,
	"limits" jsonb NOT NULL,
	"cost_milli" bigint DEFAULT 0 NOT NULL,
	"chat_mpt" bigint DEFAULT 0 NOT NULL,
	"creation_mpt" bigint DEFAULT 0 NOT NULL,
	"usage" jsonb DEFAULT '{"input":0,"output":0,"cacheRead":0,"cacheWrite":0}'::jsonb NOT NULL,
	"cancel_requested" boolean DEFAULT false NOT NULL,
	"worker" text,
	"action" jsonb,
	"heartbeat_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_assistant_runs_status" CHECK ("c_assistant_runs"."status" in ('queued', 'running', 'waiting', 'completed', 'cancelled', 'failed', 'interrupted'))
);
--> statement-breakpoint
CREATE TABLE "c_assistant_threads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"project_id" uuid,
	"title" text DEFAULT '' NOT NULL,
	"memo" text DEFAULT '' NOT NULL,
	"memo_seen" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"context_mode" text,
	"context_tokens" integer,
	"last_run_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_assistant_threads_status" CHECK ("c_assistant_threads"."status" in ('active', 'archived'))
);
--> statement-breakpoint
ALTER TABLE "c_assistant_changesets" ADD CONSTRAINT "c_assistant_changesets_run_id_c_assistant_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."c_assistant_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_changesets" ADD CONSTRAINT "c_assistant_changesets_thread_id_c_assistant_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."c_assistant_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_changesets" ADD CONSTRAINT "c_assistant_changesets_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_changesets" ADD CONSTRAINT "c_assistant_changesets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_control" ADD CONSTRAINT "c_assistant_control_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_events" ADD CONSTRAINT "c_assistant_events_run_id_c_assistant_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."c_assistant_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_messages" ADD CONSTRAINT "c_assistant_messages_thread_id_c_assistant_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."c_assistant_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_messages" ADD CONSTRAINT "c_assistant_messages_run_id_c_assistant_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."c_assistant_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_prefs" ADD CONSTRAINT "c_assistant_prefs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_runs" ADD CONSTRAINT "c_assistant_runs_thread_id_c_assistant_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."c_assistant_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_runs" ADD CONSTRAINT "c_assistant_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_runs" ADD CONSTRAINT "c_assistant_runs_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_threads" ADD CONSTRAINT "c_assistant_threads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_threads" ADD CONSTRAINT "c_assistant_threads_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_assistant_changesets_project" ON "c_assistant_changesets" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "c_assistant_changesets_run" ON "c_assistant_changesets" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "c_assistant_messages_seq" ON "c_assistant_messages" USING btree ("thread_id","seq");--> statement-breakpoint
CREATE INDEX "c_assistant_messages_run" ON "c_assistant_messages" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "c_assistant_runs_thread" ON "c_assistant_runs" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "c_assistant_runs_user" ON "c_assistant_runs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "c_assistant_runs_created" ON "c_assistant_runs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "c_assistant_runs_project" ON "c_assistant_runs" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "c_assistant_runs_active" ON "c_assistant_runs" USING btree ("status") WHERE "c_assistant_runs"."status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "c_assistant_threads_user_project" ON "c_assistant_threads" USING btree ("user_id","project_id","updated_at");--> statement-breakpoint
INSERT INTO casbin_rule (id, ptype, v0, v1, v2)
SELECT gen_random_uuid(), 'p', 'creator', '/api/creator/assistant/*', m.act
FROM (VALUES ('GET'), ('POST'), ('PATCH'), ('DELETE')) AS m(act)
WHERE NOT EXISTS (
  SELECT 1 FROM casbin_rule WHERE ptype = 'p' AND v0 = 'creator' AND v1 = '/api/creator/assistant/*' AND v2 = m.act
);
