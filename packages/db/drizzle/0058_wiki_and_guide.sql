-- 新手上手(ADR-093)要记的两样东西:
-- c_projects.guide:概览「下一步」里创作者跳过的步骤、上次从头试玩草稿的时间(其余进度都从作品内容算,不存);
-- c_wiki_questions:在凌波 Wiki 里没找到答案的问题,留着补内容。
-- 回退:packages/db/rollback/0058_wiki_and_guide.down.sql。
CREATE TABLE "c_wiki_questions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"question" text NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "c_projects" ADD COLUMN "guide" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "c_wiki_questions" ADD CONSTRAINT "c_wiki_questions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_wiki_questions_created" ON "c_wiki_questions" USING btree ("created_at");
