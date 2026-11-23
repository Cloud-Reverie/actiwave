ALTER TABLE "c_projects" ADD COLUMN "theme" jsonb;--> statement-breakpoint
ALTER TABLE "c_projects" ADD COLUMN "gallery" jsonb DEFAULT '{"enabled":true,"spoiler":"hidden"}'::jsonb NOT NULL;