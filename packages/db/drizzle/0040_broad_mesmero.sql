CREATE TYPE "public"."localization_kind" AS ENUM('text', 'media', 'voice');--> statement-breakpoint
CREATE TYPE "public"."localization_origin" AS ENUM('human', 'ai');--> statement-breakpoint
CREATE TABLE "c_localizations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"lang" text NOT NULL,
	"key" text NOT NULL,
	"kind" "localization_kind" DEFAULT 'text' NOT NULL,
	"value" text NOT NULL,
	"source" text,
	"voice" jsonb,
	"speech" boolean DEFAULT false NOT NULL,
	"origin" "localization_origin" DEFAULT 'human' NOT NULL,
	"reviewed" boolean DEFAULT false NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_projects" ADD COLUMN "languages" jsonb;--> statement-breakpoint
ALTER TABLE "c_localizations" ADD CONSTRAINT "c_localizations_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_localizations" ADD CONSTRAINT "c_localizations_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "c_localizations_entry" ON "c_localizations" USING btree ("project_id","lang","key");