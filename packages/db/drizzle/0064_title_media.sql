-- 作品加标题画面的视频与配乐(ADR-102)。回退:packages/db/rollback/0064_title_media.down.sql。
ALTER TABLE "c_projects" ADD COLUMN "title_video_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "c_projects" ADD COLUMN "title_music_asset_id" uuid;