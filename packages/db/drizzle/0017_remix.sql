-- 「我要改编」(remix):c_projects 开放改编开关 + 改编来源快照
ALTER TABLE "c_projects" ADD COLUMN "allow_remix" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "c_projects" ADD COLUMN "remix_source" jsonb;--> statement-breakpoint
-- 消费端改编端点 POST /api/works/:id/remix 挂 works 前缀:creator 角色放行
INSERT INTO casbin_rule (id, ptype, v0, v1, v2)
SELECT gen_random_uuid(), 'p', 'creator', '/api/works/*', 'POST'
WHERE NOT EXISTS (
  SELECT 1 FROM casbin_rule
  WHERE ptype = 'p' AND v0 = 'creator' AND v1 = '/api/works/*' AND v2 = 'POST'
);
