-- 作品生成默认(分镜改版第 2B 期):视频模型、分辨率、写提示词的模型。带默认值,旧服务建作品时不用管这一列。
ALTER TABLE "c_projects" ADD COLUMN "gen_defaults" jsonb DEFAULT '{}'::jsonb NOT NULL;
