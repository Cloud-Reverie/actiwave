ALTER TABLE "c_play_daily" ADD COLUMN "lang" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "c_play_events" ADD COLUMN "lang" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "c_play_daily" DROP CONSTRAINT "c_play_daily_day_project_id_version_type_key_platform_pk";--> statement-breakpoint
ALTER TABLE "c_play_daily" ADD CONSTRAINT "c_play_daily_day_project_id_version_type_key_platform_lang_pk" PRIMARY KEY("day","project_id","version","type","key","platform","lang");
