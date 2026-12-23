-- 回退 0057_new_creator(新手上手:出好的图和视频直接用上,空白作品自带主线)。
-- 这条迁移只补数据,不改结构:补上的「挑中的图」「已采纳」和空线上的「开始」旧代码同样认,回退时留着,只删 drizzle 迁移表里 0057 这一条记录
-- (旧代码下,之后新生成的视频仍要在任务队列采纳)。再次迁移时只处理届时还没用上的。
-- created_at 的值必须等于 drizzle/meta/_journal.json 里 0057_new_creator 的 when。
BEGIN;
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798044234153;
COMMIT;
