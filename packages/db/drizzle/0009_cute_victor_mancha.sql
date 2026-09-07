CREATE TABLE "c_llm_skills" (
	"skill" text PRIMARY KEY NOT NULL,
	"system_prompt" text,
	"user_template" text,
	"format" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_assets" ALTER COLUMN "storage_key" DROP NOT NULL;