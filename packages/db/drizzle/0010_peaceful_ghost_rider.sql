CREATE TYPE "public"."asset_folder_kind" AS ENUM('user', 'system');--> statement-breakpoint
CREATE TYPE "public"."asset_source" AS ENUM('ai', 'upload');--> statement-breakpoint
CREATE TABLE "c_asset_folders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"kind" "asset_folder_kind" DEFAULT 'user' NOT NULL,
	"entity_slug" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_assets" ADD COLUMN "folder_id" uuid;--> statement-breakpoint
ALTER TABLE "c_assets" ADD COLUMN "display_name" text;--> statement-breakpoint
ALTER TABLE "c_assets" ADD COLUMN "size" integer;--> statement-breakpoint
ALTER TABLE "c_assets" ADD COLUMN "mime" text;--> statement-breakpoint
ALTER TABLE "c_assets" ADD COLUMN "source" "asset_source" DEFAULT 'ai' NOT NULL;--> statement-breakpoint
ALTER TABLE "c_assets" ADD COLUMN "backend" text DEFAULT 'local' NOT NULL;--> statement-breakpoint
ALTER TABLE "c_asset_folders" ADD CONSTRAINT "c_asset_folders_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_asset_folders" ADD CONSTRAINT "c_asset_folders_parent_id_c_asset_folders_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."c_asset_folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "c_asset_folders_sibling" ON "c_asset_folders" USING btree ("project_id",coalesce("parent_id", '00000000-0000-0000-0000-000000000000'::uuid),"name");--> statement-breakpoint
CREATE INDEX "c_asset_folders_parent" ON "c_asset_folders" USING btree ("parent_id");--> statement-breakpoint
ALTER TABLE "c_assets" ADD CONSTRAINT "c_assets_folder_id_c_asset_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."c_asset_folders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_assets_folder" ON "c_assets" USING btree ("folder_id");