ALTER TABLE "c_llm_models" ADD COLUMN "video_pricing" jsonb;--> statement-breakpoint
-- ADR-078:生成区可选视频模型列表(/api/creator/video-models)与 /api/creator/tasks 平级,projects/* 通配覆盖不到,单独授权
INSERT INTO casbin_rule (id,ptype,v0,v1,v2)
SELECT gen_random_uuid(),'p','creator','/api/creator/video-models','GET'
WHERE NOT EXISTS (SELECT 1 FROM casbin_rule WHERE ptype='p' AND v0='creator' AND v1='/api/creator/video-models' AND v2='GET');
