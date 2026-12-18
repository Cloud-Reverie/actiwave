-- 写提示词的模型(分镜改版第 2B 期):文本模型加「创作者可选」开关和一句特点;开了才进 GET /api/creator/text-models。
ALTER TABLE "c_llm_models" ADD COLUMN "creator_selectable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "c_llm_models" ADD COLUMN "creator_note" text;--> statement-breakpoint
INSERT INTO casbin_rule (id,ptype,v0,v1,v2)
SELECT gen_random_uuid(),'p','creator','/api/creator/text-models','GET'
WHERE NOT EXISTS (SELECT 1 FROM casbin_rule WHERE ptype='p' AND v0='creator' AND v1='/api/creator/text-models' AND v2='GET');
