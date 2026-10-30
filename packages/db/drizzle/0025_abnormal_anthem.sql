ALTER TABLE "c_codex_entities" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "c_projects" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "c_shots" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;