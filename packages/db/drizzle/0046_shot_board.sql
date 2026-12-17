-- 分镜画布板(第 2A 期):和剧本同一条记录、同一个版本号;恢复点也带上。带默认值,旧服务写入分镜时不用管这一列。
ALTER TABLE "c_shot_restore_points" ADD COLUMN "board" jsonb DEFAULT '{"nodes":[],"beats":[]}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "c_shots" ADD COLUMN "board" jsonb DEFAULT '{"nodes":[],"beats":[]}'::jsonb NOT NULL;