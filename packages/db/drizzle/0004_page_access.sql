-- 页面访问策略化(ADR-012):页面路径与 API 路径同表管理。
-- 种子:① user 自查端点(前端守卫/菜单据此渲染);② admin/creator 的页面入口规则。幂等。
INSERT INTO "casbin_rule" ("id", "ptype", "v0", "v1", "v2")
SELECT gen_random_uuid(), 'p', x.sub, x.obj, x.act
FROM (VALUES
  ('user', '/api/users/can', '*'),
  ('admin', '/admin', 'GET'),
  ('admin', '/admin/*', 'GET'),
  ('creator', '/create', 'GET')
) AS x(sub, obj, act)
WHERE NOT EXISTS (
  SELECT 1 FROM "casbin_rule" c
  WHERE c."ptype" = 'p' AND c."v0" = x.sub AND c."v1" = x.obj AND c."v2" = x.act
);
