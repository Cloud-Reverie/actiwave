CREATE TABLE "casbin_rule" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ptype" text NOT NULL,
	"v0" text NOT NULL,
	"v1" text NOT NULL,
	"v2" text NOT NULL,
	"v3" text DEFAULT 'allow' NOT NULL,
	"v4" text,
	"v5" text
);
--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN "is_system" boolean DEFAULT false NOT NULL;
-- 系统角色标记(不可删除)
UPDATE "roles" SET "is_system" = true WHERE "key" IN ('user', 'creator', 'admin');

-- 初始路径规则(与代码 INITIAL_POLICY_RULES 对齐;幂等)
INSERT INTO "casbin_rule" ("id", "ptype", "v0", "v1", "v2", "v3")
SELECT gen_random_uuid(), 'p', x.sub, x.obj, x.act, 'allow'
FROM (VALUES
  ('admin', '*', '*'),
  ('*', '/api/users/me', '*'),
  ('*', '/api/users/me/become-creator', '*')
) AS x(sub, obj, act)
WHERE NOT EXISTS (
  SELECT 1 FROM "casbin_rule" c
  WHERE c."ptype" = 'p' AND c."v0" = x.sub AND c."v1" = x.obj AND c."v2" = x.act
);
