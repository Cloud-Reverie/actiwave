-- 角色层级入库(ADR-011):g 行存 casbin_rule,层级自此为可配置数据。
-- 种子系统金字塔(admin ⊇ creator ⊇ user);幂等。v2 为表结构 NOT NULL 占位,g 行不使用。
INSERT INTO "casbin_rule" ("id", "ptype", "v0", "v1", "v2")
SELECT gen_random_uuid(), 'g', x.child, x.parent, ''
FROM (VALUES
  ('creator', 'user'),
  ('admin', 'creator')
) AS x(child, parent)
WHERE NOT EXISTS (
  SELECT 1 FROM "casbin_rule" c
  WHERE c."ptype" = 'g' AND c."v0" = x.child AND c."v1" = x.parent
);
