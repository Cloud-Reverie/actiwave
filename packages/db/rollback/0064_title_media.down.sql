-- 回退 0064_title_media:删掉 c_projects 的 title_video_asset_id、title_music_asset_id 两列(作品选好的标题画面视频与配乐不留,素材还在素材库里;
-- 已发布的版本带着自己的地址,不受影响),以及 drizzle 迁移表里 0064 这一条记录。
-- created_at 的值必须等于 drizzle/meta/_journal.json 里 0064_title_media 的 when。
BEGIN;
ALTER TABLE "c_projects" DROP COLUMN IF EXISTS "title_video_asset_id", DROP COLUMN IF EXISTS "title_music_asset_id";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798731577101;
COMMIT;
