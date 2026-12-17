-- 分镜自动保存(ADR-080):保存批次表(批次号防重复)和恢复点表(每段编辑开始前留一份整镜内容,保留 30 天)。
CREATE TABLE "c_shot_op_batches" (
	"project_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"shot_slug" text NOT NULL,
	"user_id" uuid NOT NULL,
	"outcomes" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_shot_op_batches_project_id_batch_id_pk" PRIMARY KEY("project_id","batch_id")
);
--> statement-breakpoint
CREATE TABLE "c_shot_restore_points" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"shot_slug" text NOT NULL,
	"revision" integer NOT NULL,
	"content" jsonb NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_shot_op_batches" ADD CONSTRAINT "c_shot_op_batches_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_shot_op_batches" ADD CONSTRAINT "c_shot_op_batches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_shot_restore_points" ADD CONSTRAINT "c_shot_restore_points_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_shot_restore_points" ADD CONSTRAINT "c_shot_restore_points_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_shot_op_batches_shot_time" ON "c_shot_op_batches" USING btree ("project_id","shot_slug","created_at");--> statement-breakpoint
CREATE INDEX "c_shot_restore_points_shot_time" ON "c_shot_restore_points" USING btree ("project_id","shot_slug","created_at");