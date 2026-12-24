-- 回退 0061_chapter_route:删掉 c_storyboard_maps 的 route、route_version 两列(接好的章节路线不留;已发布的版本带着自己的路线,不受影响),
-- 以及 drizzle 迁移表里 0061 这一条记录。
-- created_at 的值必须等于 drizzle/meta/_journal.json 里 0061_chapter_route 的 when。
BEGIN;
ALTER TABLE "c_storyboard_maps" DROP COLUMN IF EXISTS "route", DROP COLUMN IF EXISTS "route_version";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798113133404;
COMMIT;
