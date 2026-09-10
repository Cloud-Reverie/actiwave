-- ADR-034 远程模式:builder 构建机出站轮询(不开端口不连 DB)
-- builder 端点鉴权=BUILDER_TOKEN(非用户 JWT),casbin 放行 /api/builder/*
INSERT INTO casbin_rule (id, ptype, v0, v1, v2)
SELECT gen_random_uuid(), 'p', 'creator', '/api/builder/*', 'GET'
WHERE NOT EXISTS (
  SELECT 1 FROM casbin_rule
  WHERE ptype = 'p' AND v0 = 'creator' AND v1 = '/api/builder/*' AND v2 = 'GET'
);
--> statement-breakpoint
INSERT INTO casbin_rule (id, ptype, v0, v1, v2)
SELECT gen_random_uuid(), 'p', 'creator', '/api/builder/*', 'POST'
WHERE NOT EXISTS (
  SELECT 1 FROM casbin_rule
  WHERE ptype = 'p' AND v0 = 'creator' AND v1 = '/api/builder/*' AND v2 = 'POST'
);
