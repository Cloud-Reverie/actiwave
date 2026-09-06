ALTER TABLE "c_storyboard_maps" ADD COLUMN "layout" jsonb;--> statement-breakpoint
ALTER TABLE "c_storyboard_maps" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
-- ADR-016:画布编辑授权——creator 对项目子资源补 PUT(整图保存)与 POST(快速建分镜);幂等
INSERT INTO "casbin_rule" ("id", "ptype", "v0", "v1", "v2", "v3")
SELECT gen_random_uuid(), 'p', x.sub, x.obj, x.act, 'allow'
FROM (VALUES
  ('creator', '/api/creator/projects/*', 'PUT'),
  ('creator', '/api/creator/projects/*', 'POST')
) AS x(sub, obj, act)
WHERE NOT EXISTS (
  SELECT 1 FROM "casbin_rule" c
  WHERE c."ptype" = 'p' AND c."v0" = x.sub AND c."v1" = x.obj AND c."v2" = x.act
);
