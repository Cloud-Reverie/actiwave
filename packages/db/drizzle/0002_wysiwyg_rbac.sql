-- 权限所见即所得(ADR-010):废弃 * 主体通配,登录自助规则移交 user 角色名下。
-- 此前两条自助规则以 * 为主体,任何角色管理页都看不到,违背"角色页即权限完整真相"。
DELETE FROM "casbin_rule" WHERE "ptype" = 'p' AND "v0" = '*';
INSERT INTO "casbin_rule" ("id", "ptype", "v0", "v1", "v2", "v3")
SELECT gen_random_uuid(), 'p', x.sub, x.obj, x.act, 'allow'
FROM (VALUES
  ('user', '/api/users/me', '*'),
  ('user', '/api/users/me/become-creator', '*')
) AS x(sub, obj, act)
WHERE NOT EXISTS (
  SELECT 1 FROM "casbin_rule" c
  WHERE c."ptype" = 'p' AND c."v0" = x.sub AND c."v1" = x.obj AND c."v2" = x.act
);
