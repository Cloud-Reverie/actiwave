-- 创作端页面规则补全:keyMatch2 下 ('creator','/create','GET') 不匹配 /create/projects 等深路径,
-- 纯 creator 账号会被 RequireAccess 拒(此前只有 admin 账号在用,未暴露)。幂等。
INSERT INTO "casbin_rule" ("id", "ptype", "v0", "v1", "v2")
SELECT gen_random_uuid(), 'p', 'creator', '/create/*', 'GET'
WHERE NOT EXISTS (
  SELECT 1 FROM "casbin_rule" c
  WHERE c."ptype" = 'p' AND c."v0" = 'creator' AND c."v1" = '/create/*' AND c."v2" = 'GET'
);
