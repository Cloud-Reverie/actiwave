CREATE TABLE "c_theme_presets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"theme" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_theme_presets" ADD CONSTRAINT "c_theme_presets_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_theme_presets_owner" ON "c_theme_presets" USING btree ("owner_id","created_at");--> statement-breakpoint
-- 我的主题预设(ADR-053 T7):与 /api/creator/projects 平级,需单独配 creator 规则
INSERT INTO "casbin_rule" ("id", "ptype", "v0", "v1", "v2", "v3")
SELECT gen_random_uuid(), 'p', x.sub, x.obj, x.act, 'allow'
FROM (VALUES
  ('creator', '/api/creator/theme-presets', 'GET'),
  ('creator', '/api/creator/theme-presets', 'POST'),
  ('creator', '/api/creator/theme-presets/*', 'DELETE')
) AS x(sub, obj, act)
WHERE NOT EXISTS (
  SELECT 1 FROM "casbin_rule" c
  WHERE c."ptype" = 'p' AND c."v0" = x.sub AND c."v1" = x.obj AND c."v2" = x.act
);
