ALTER TYPE "user_status" ADD VALUE 'locked';
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "login_failures" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "locked_until" timestamp with time zone;
--> statement-breakpoint
-- 自助改密端点放行(ADR-041;与 /api/users/me 精确规则同款,所有登录角色可用)
INSERT INTO "casbin_rule" ("id", "ptype", "v0", "v1", "v2", "v3")
SELECT gen_random_uuid(), 'p', '*', '/api/users/me/password', '*', 'allow'
WHERE NOT EXISTS (
  SELECT 1 FROM "casbin_rule" c
  WHERE c."ptype" = 'p' AND c."v0" = '*' AND c."v1" = '/api/users/me/password' AND c."v2" = '*'
);
