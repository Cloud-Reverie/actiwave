-- ADR-028 · 剧情流维度 + 发布链路
-- 1) 分支图表:一项目一行 → 一剧情流一行(存量归一 storyline_slug='main';主键换复合)
ALTER TABLE "c_storyboard_maps" ADD COLUMN "storyline_slug" text NOT NULL DEFAULT 'main';
ALTER TABLE "c_storyboard_maps" ADD COLUMN "title" text NOT NULL DEFAULT '主线';
ALTER TABLE "c_storyboard_maps" DROP CONSTRAINT "c_storyboard_maps_pkey";
ALTER TABLE "c_storyboard_maps" ADD PRIMARY KEY ("project_id", "storyline_slug");
-- 2) 图历史补线维度(旧历史归 'main')
ALTER TABLE "c_project_history" ADD COLUMN "storyline_slug" text NOT NULL DEFAULT 'main';
-- 3) 项目级选角卡(jsonb = dsl ProjectSelection;null=未配置)
ALTER TABLE "c_projects" ADD COLUMN "selection" jsonb;
-- 4) 发布状态机三态:append-only 枚举追加(不删旧值,旧运行时仍可读)
ALTER TYPE "project_status" ADD VALUE IF NOT EXISTS 'offline';
-- 5) casbin:publish/offline/storylines/selection 等 POST 子路径(0006 只放行了 GET/PATCH/DELETE)
INSERT INTO casbin_rule (id, ptype, v0, v1, v2)
SELECT gen_random_uuid(), 'p', 'creator', '/api/creator/projects/*', 'POST'
WHERE NOT EXISTS (
  SELECT 1 FROM casbin_rule
  WHERE ptype = 'p' AND v0 = 'creator' AND v1 = '/api/creator/projects/*' AND v2 = 'POST'
);
