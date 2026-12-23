-- 新手上手(ADR-094)要记的三样东西:
-- c_projects.guide:概览「下一步」里创作者跳过的步骤、上次从头试玩草稿的时间(其余进度都从作品内容算,不存);
-- c_projects.sample:管理员选的新手示例作品,最多一部;
-- c_wiki_questions:在凌波 Wiki 里没找到答案的问题,留着补内容。
-- 回退:packages/db/rollback/0059_wiki_and_guide.down.sql。
CREATE TABLE "c_wiki_questions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"question" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "c_projects" ADD COLUMN "guide" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "c_projects" ADD COLUMN "sample" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "c_wiki_questions" ADD CONSTRAINT "c_wiki_questions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_wiki_questions_created" ON "c_wiki_questions" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "c_projects_sample" ON "c_projects" USING btree ("sample") WHERE "c_projects"."sample";--> statement-breakpoint
INSERT INTO casbin_rule (id, ptype, v0, v1, v2)
SELECT gen_random_uuid(), 'p', 'creator', v.path, v.method
FROM (VALUES ('/api/creator/sample', 'GET'), ('/api/creator/sample/open', 'POST')) AS v(path, method)
WHERE NOT EXISTS (
  SELECT 1 FROM casbin_rule WHERE ptype = 'p' AND v0 = 'creator' AND v1 = v.path AND v2 = v.method
);
