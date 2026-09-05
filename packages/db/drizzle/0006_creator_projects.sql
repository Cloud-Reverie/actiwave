-- 创作域上线(ADR-015):creator 层挂项目域规则;admin 经层级继承自动获得;user 不继承。
INSERT INTO "casbin_rule" ("id", "ptype", "v0", "v1", "v2", "v3")
SELECT gen_random_uuid(), 'p', x.sub, x.obj, x.act, 'allow'
FROM (VALUES
  ('creator', '/api/creator/projects', 'GET'),
  ('creator', '/api/creator/projects', 'POST'),
  ('creator', '/api/creator/projects/*', 'GET'),
  ('creator', '/api/creator/projects/*', 'PATCH'),
  ('creator', '/api/creator/projects/*', 'DELETE')
) AS x(sub, obj, act)
WHERE NOT EXISTS (
  SELECT 1 FROM "casbin_rule" c
  WHERE c."ptype" = 'p' AND c."v0" = x.sub AND c."v1" = x.obj AND c."v2" = x.act
);
