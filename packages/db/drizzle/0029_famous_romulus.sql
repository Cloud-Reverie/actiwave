CREATE TYPE "public"."report_reason" AS ENUM('sexual', 'violence', 'hate', 'illegal', 'copyright', 'spam', 'other');--> statement-breakpoint
CREATE TYPE "public"."report_status" AS ENUM('open', 'dismissed', 'actioned');--> statement-breakpoint
ALTER TYPE "public"."user_status" ADD VALUE 'deleted';--> statement-breakpoint
CREATE TABLE "c_cloud_saves" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"slot" text DEFAULT 'auto' NOT NULL,
	"version" integer NOT NULL,
	"data" jsonb NOT NULL,
	"client_updated_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"reporter_id" uuid,
	"reporter_ip_hash" text,
	"reason" "report_reason" NOT NULL,
	"detail" text,
	"status" "report_status" DEFAULT 'open' NOT NULL,
	"handled_by" uuid,
	"handled_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_user_blocks" (
	"user_id" uuid NOT NULL,
	"blocked_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_user_blocks_user_id_blocked_user_id_pk" PRIMARY KEY("user_id","blocked_user_id")
);
--> statement-breakpoint
ALTER TABLE "c_projects" ADD COLUMN "taken_down_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "c_projects" ADD COLUMN "takedown_reason" text;--> statement-breakpoint
ALTER TABLE "c_cloud_saves" ADD CONSTRAINT "c_cloud_saves_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_cloud_saves" ADD CONSTRAINT "c_cloud_saves_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_reports" ADD CONSTRAINT "c_reports_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_reports" ADD CONSTRAINT "c_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_reports" ADD CONSTRAINT "c_reports_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_user_blocks" ADD CONSTRAINT "c_user_blocks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_user_blocks" ADD CONSTRAINT "c_user_blocks_blocked_user_id_users_id_fk" FOREIGN KEY ("blocked_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "c_cloud_saves_identity" ON "c_cloud_saves" USING btree ("user_id","project_id","slot");--> statement-breakpoint
CREATE INDEX "c_reports_status_created" ON "c_reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "c_reports_project" ON "c_reports" USING btree ("project_id");--> statement-breakpoint
-- 移动端作品库(ADR-049):云存档与屏蔽为登录用户自助端点,挂在 user 角色名下(ADR-010)
INSERT INTO "casbin_rule" ("id", "ptype", "v0", "v1", "v2", "v3")
SELECT gen_random_uuid(), 'p', x.sub, x.obj, x.act, 'allow'
FROM (VALUES
  ('user', '/api/users/me/saves/:projectId', '*'),
  ('user', '/api/users/me/blocks', '*'),
  ('user', '/api/users/me/blocks/:userId', '*')
) AS x(sub, obj, act)
WHERE NOT EXISTS (
  SELECT 1 FROM "casbin_rule" c
  WHERE c."ptype" = 'p' AND c."v0" = x.sub AND c."v1" = x.obj AND c."v2" = x.act
);
