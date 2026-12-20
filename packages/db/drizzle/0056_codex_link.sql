-- 接入我的 Codex(ADR-092)第一期:创作者把自己电脑上的 OpenAI Codex 接进来,给自己的作品写文字、出图。
-- 新表:c_ai_plan_features(套餐开了哪些功能;功能清单在代码里,新套餐、新功能默认都不开)、
-- c_codex_link_tokens(连接口令,10 分钟一次性)、c_codex_link_devices(连上的电脑,每人同一时间一台)、
-- c_codex_link_prefs(创作时、小秘书默认用不用我的 Codex,各自的模型和思考强度)、c_codex_link_jobs(交给电脑的任务)。
-- 新列:c_ai_channels.options(协议专属设置)、c_ai_skill_settings.allow_creator_local(技能是否允许创作者本机模型,默认开;真正的开关是套餐功能权限)。
-- 种子:「创作者本机」渠道(协议 creator-local,没有地址和密钥)和两个 0 价模型 codex-local-text / codex-local-image,
-- 两个模型开放给创作者(creator;后台改成下线即暂停全部本机调用);创作者角色的 /api/creator/codex-link/* 授权。
-- 注意:c_codex_entities 是作品的设定集,和这里无关。
-- 回退:packages/db/rollback/0056_codex_link.down.sql。
CREATE TABLE "c_ai_plan_features" (
	"plan_id" uuid NOT NULL,
	"feature" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_ai_plan_features_plan_id_feature_pk" PRIMARY KEY("plan_id","feature")
);
--> statement-breakpoint
CREATE TABLE "c_codex_link_devices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"os" text NOT NULL,
	"arch" text DEFAULT '' NOT NULL,
	"codex_version" text DEFAULT '' NOT NULL,
	"link_version" text DEFAULT '' NOT NULL,
	"plan_type" text,
	"models" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"agents_md_bytes" integer,
	"token_hash" text NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	CONSTRAINT "c_codex_link_devices_reason" CHECK ("c_codex_link_devices"."revoke_reason" is null or "c_codex_link_devices"."revoke_reason" in ('user', 'feature_off', 'replaced'))
);
--> statement-breakpoint
CREATE TABLE "c_codex_link_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"device_id" uuid,
	"kind" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"skill" text NOT NULL,
	"project_id" uuid,
	"model" text,
	"effort" text,
	"payload" jsonb NOT NULL,
	"result" jsonb,
	"error" text,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"deadline_at" timestamp with time zone NOT NULL,
	"lease_until" timestamp with time zone,
	CONSTRAINT "c_codex_link_jobs_kind" CHECK ("c_codex_link_jobs"."kind" in ('text', 'image', 'step')),
	CONSTRAINT "c_codex_link_jobs_status" CHECK ("c_codex_link_jobs"."status" in ('queued', 'running', 'done', 'failed', 'cancelled', 'expired'))
);
--> statement-breakpoint
CREATE TABLE "c_codex_link_prefs" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"create_on" boolean DEFAULT true NOT NULL,
	"create_model" text,
	"create_effort" text,
	"assistant_on" boolean DEFAULT true NOT NULL,
	"assistant_model" text,
	"assistant_effort" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_codex_link_tokens" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"device_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_ai_channels" ADD COLUMN "options" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "c_ai_skill_settings" ADD COLUMN "allow_creator_local" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "c_ai_plan_features" ADD CONSTRAINT "c_ai_plan_features_plan_id_c_ai_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."c_ai_plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_codex_link_devices" ADD CONSTRAINT "c_codex_link_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_codex_link_jobs" ADD CONSTRAINT "c_codex_link_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_codex_link_jobs" ADD CONSTRAINT "c_codex_link_jobs_device_id_c_codex_link_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."c_codex_link_devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_codex_link_jobs" ADD CONSTRAINT "c_codex_link_jobs_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_codex_link_prefs" ADD CONSTRAINT "c_codex_link_prefs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_codex_link_tokens" ADD CONSTRAINT "c_codex_link_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "c_codex_link_devices_token" ON "c_codex_link_devices" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "c_codex_link_devices_active" ON "c_codex_link_devices" USING btree ("user_id") WHERE "c_codex_link_devices"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "c_codex_link_jobs_queue" ON "c_codex_link_jobs" USING btree ("user_id","status","created_at");--> statement-breakpoint
CREATE INDEX "c_codex_link_jobs_deadline" ON "c_codex_link_jobs" USING btree ("status","deadline_at");--> statement-breakpoint
CREATE INDEX "c_codex_link_tokens_user" ON "c_codex_link_tokens" USING btree ("user_id","created_at");--> statement-breakpoint
INSERT INTO "c_ai_channels" ("id", "name", "vendor", "protocol", "base_url", "api_key_enc", "currency", "enabled", "options")
VALUES ('019b3c60-0000-7000-8000-00000000c0de', '创作者本机', 'OpenAI Codex(创作者自己的电脑)', 'creator-local', '', '', 'CNY', true,
  '{"textTimeoutSec": 300, "imageTimeoutSec": 600, "textLanes": 2, "imageLanes": 1, "offlineWaitSec": 30}'::jsonb)
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "c_ai_models" ("key", "name", "modality", "channel_id", "upstream", "cost", "cost_version", "scope", "note", "sort", "price_mode", "sale", "sale_version")
VALUES
  ('codex-local-text', '我的 Codex · 文字', 'chat', '019b3c60-0000-7000-8000-00000000c0de', 'codex-local-text',
    '[{"unit":"input_mtok","price":0},{"unit":"output_mtok","price":0}]'::jsonb, 'd326f8663bad9e9c123c964f48296fd3107f1b350f4c719ec8242691bc9ffd98',
    'creator', '用创作者自己电脑上的 Codex 和自己的 ChatGPT 额度,不扣点数', 900, 'manual',
    '[{"unit":"input_mtok","price":0},{"unit":"output_mtok","price":0}]'::jsonb, 'd326f8663bad9e9c123c964f48296fd3107f1b350f4c719ec8242691bc9ffd98'),
  ('codex-local-image', '我的 Codex · 图片', 'image', '019b3c60-0000-7000-8000-00000000c0de', 'codex-local-image',
    '[{"unit":"image","price":0}]'::jsonb, '7c5d47b3f6d7ba227410725236c20aab40a7d9a6dfaff17b3a65a3fe6e6655fb',
    'creator', '用创作者自己电脑上的 Codex 和自己的 ChatGPT 额度,不扣点数', 900, 'manual',
    '[{"unit":"image","price":0}]'::jsonb, '7c5d47b3f6d7ba227410725236c20aab40a7d9a6dfaff17b3a65a3fe6e6655fb')
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "c_ai_prices" ("id", "model_key", "version", "mode", "table")
SELECT gen_random_uuid(), m."key", m."sale_version", 'manual', m."sale" FROM "c_ai_models" m
WHERE m."key" IN ('codex-local-text', 'codex-local-image')
  AND NOT EXISTS (SELECT 1 FROM "c_ai_prices" p WHERE p."model_key" = m."key" AND p."version" = m."sale_version");--> statement-breakpoint
ALTER TABLE "c_assistant_threads" ADD COLUMN "model_route" text;--> statement-breakpoint
ALTER TABLE "c_assistant_threads" ADD CONSTRAINT "c_assistant_threads_model_route" CHECK ("c_assistant_threads"."model_route" in ('local', 'platform'));--> statement-breakpoint
INSERT INTO casbin_rule (id, ptype, v0, v1, v2)
SELECT gen_random_uuid(), 'p', 'creator', '/api/creator/codex-link/*', v.method
FROM (VALUES ('GET'), ('POST'), ('PUT'), ('DELETE')) AS v(method)
WHERE NOT EXISTS (
  SELECT 1 FROM casbin_rule WHERE ptype = 'p' AND v0 = 'creator' AND v1 = '/api/creator/codex-link/*' AND v2 = v.method
);
