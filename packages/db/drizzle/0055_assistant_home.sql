-- 小秘书区(头像菜单里的「小秘书」,和创作端、管理端并列):创作备忘按作品存一份、自定义人设、做事侧重。
-- 新建 c_assistant_memos(一位用户在一部作品上一份备忘)和 c_assistant_personas(自定义人设);
-- c_assistant_prefs 加 traits(做事侧重)和 turn_limit_mpt(自己设的每轮点数上限);c_assistant_runs 加 custom_persona(发起时抄下的自定义人设)和 traits。
-- 备忘以前存在每个对话上(c_assistant_threads.memo,新对话抄最近一个对话的):先把每位用户在每部作品上最近一个对话的备忘
-- 搬进 c_assistant_memos,再删掉那一列(memo_seen 留着:每个对话里模型最近看到的是哪一版)。
-- 另给创作者角色加 /api/creator/assistant/* 的 PUT 授权(改作品备忘用 PUT;0054 只加了 GET、POST、PATCH、DELETE)。
-- 回退:packages/db/rollback/0055_assistant_home.down.sql。
CREATE TABLE "c_assistant_memos" (
	"user_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"memo" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_assistant_memos_user_id_project_id_pk" PRIMARY KEY("user_id","project_id")
);
--> statement-breakpoint
CREATE TABLE "c_assistant_personas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"glyph" text NOT NULL,
	"color" text NOT NULL,
	"tempers" text[] DEFAULT '{}'::text[] NOT NULL,
	"custom_temper" text DEFAULT '' NOT NULL,
	"background" text DEFAULT '' NOT NULL,
	"style" text DEFAULT '' NOT NULL,
	"sample" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_assistant_prefs" ADD COLUMN "traits" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "c_assistant_prefs" ADD COLUMN "turn_limit_mpt" integer;--> statement-breakpoint
ALTER TABLE "c_assistant_runs" ADD COLUMN "custom_persona" jsonb;--> statement-breakpoint
ALTER TABLE "c_assistant_runs" ADD COLUMN "traits" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "c_assistant_memos" ADD CONSTRAINT "c_assistant_memos_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_memos" ADD CONSTRAINT "c_assistant_memos_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assistant_personas" ADD CONSTRAINT "c_assistant_personas_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_assistant_personas_user" ON "c_assistant_personas" USING btree ("user_id","created_at");--> statement-breakpoint
INSERT INTO "c_assistant_memos" ("user_id", "project_id", "memo", "updated_at")
SELECT DISTINCT ON (t."user_id", t."project_id") t."user_id", t."project_id", t."memo", t."updated_at"
FROM "c_assistant_threads" t
WHERE t."project_id" IS NOT NULL
ORDER BY t."user_id", t."project_id", t."updated_at" DESC, t."created_at" DESC;--> statement-breakpoint
DELETE FROM "c_assistant_memos" WHERE "memo" = '';--> statement-breakpoint
ALTER TABLE "c_assistant_threads" DROP COLUMN "memo";--> statement-breakpoint
INSERT INTO casbin_rule (id, ptype, v0, v1, v2)
SELECT gen_random_uuid(), 'p', 'creator', '/api/creator/assistant/*', 'PUT'
WHERE NOT EXISTS (
  SELECT 1 FROM casbin_rule WHERE ptype = 'p' AND v0 = 'creator' AND v1 = '/api/creator/assistant/*' AND v2 = 'PUT'
);
