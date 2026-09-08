-- ADR-027 正交修复:任务队列端点(/api/creator/tasks)从未配过 creator 规则——
-- keyMatch2 下 ('creator','/api/creator/projects/*') 不匹配平级的 /api/creator/tasks,
-- 创作端任务队列页对纯 creator 一直 403(admin 角色 (admin,*,*) 打伞没暴露)。
INSERT INTO casbin_rule (id, ptype, v0, v1, v2)
SELECT gen_random_uuid(), 'p', 'creator', '/api/creator/tasks', 'GET'
WHERE NOT EXISTS (
  SELECT 1 FROM casbin_rule WHERE ptype = 'p' AND v0 = 'creator' AND v1 = '/api/creator/tasks' AND v2 = 'GET'
);
