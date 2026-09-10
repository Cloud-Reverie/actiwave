-- ADR-034 · 导出任务(构建域):server 入队,builder worker 消费,产物落对象存储
-- 导出源=发布版本快照,append-only 可追溯;状态机 pending→running→done/failed
CREATE TYPE "export_status" AS ENUM('pending', 'running', 'done', 'failed');--> statement-breakpoint
CREATE TYPE "export_target" AS ENUM('macos-app');--> statement-breakpoint
CREATE TABLE "c_export_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"target" "export_target" NOT NULL,
	"status" "export_status" DEFAULT 'pending' NOT NULL,
	"storage_key" text,
	"error" text,
	"file_count" integer,
	"total_bytes" integer,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_export_jobs" ADD CONSTRAINT "c_export_jobs_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_export_jobs" ADD CONSTRAINT "c_export_jobs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_export_jobs_project_status" ON "c_export_jobs" USING btree ("project_id","status");
