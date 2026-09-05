CREATE TYPE "public"."asset_kind" AS ENUM('image', 'video', 'audio', 'other');--> statement-breakpoint
CREATE TYPE "public"."asset_status" AS ENUM('pending', 'generating', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."codex_entity_type" AS ENUM('character', 'scene', 'item', 'custom');--> statement-breakpoint
CREATE TYPE "public"."project_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TYPE "public"."project_visibility" AS ENUM('private', 'unlisted', 'public');--> statement-breakpoint
CREATE TYPE "public"."revision_source" AS ENUM('autosave', 'manual', 'restore');--> statement-breakpoint
CREATE TABLE "c_assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" "asset_kind" NOT NULL,
	"storage_key" text NOT NULL,
	"status" "asset_status" DEFAULT 'pending' NOT NULL,
	"provenance" jsonb,
	"meta" jsonb,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_codex_entities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"type" "codex_entity_type" NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"doc" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_project_history" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"doc" jsonb NOT NULL,
	"source" "revision_source" NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_project_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"bundle" jsonb NOT NULL,
	"changelog" text,
	"published_by" uuid,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"synopsis" text,
	"cover_asset_id" uuid,
	"premise" text DEFAULT '' NOT NULL,
	"style_prompt" text DEFAULT '' NOT NULL,
	"style_ref_asset_id" uuid,
	"gen_resolution" text,
	"gen_max_shot_ms" integer,
	"gen_model" text,
	"variables" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" "project_status" DEFAULT 'draft' NOT NULL,
	"visibility" "project_visibility" DEFAULT 'private' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_shots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"title" text,
	"doc" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_storyboard_maps" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"doc" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_assets" ADD CONSTRAINT "c_assets_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_assets" ADD CONSTRAINT "c_assets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_codex_entities" ADD CONSTRAINT "c_codex_entities_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_project_history" ADD CONSTRAINT "c_project_history_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_project_history" ADD CONSTRAINT "c_project_history_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_project_versions" ADD CONSTRAINT "c_project_versions_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_project_versions" ADD CONSTRAINT "c_project_versions_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_projects" ADD CONSTRAINT "c_projects_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_shots" ADD CONSTRAINT "c_shots_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_storyboard_maps" ADD CONSTRAINT "c_storyboard_maps_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_assets_project_status" ON "c_assets" USING btree ("project_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "c_codex_project_slug" ON "c_codex_entities" USING btree ("project_id","slug");--> statement-breakpoint
CREATE INDEX "c_history_project_time" ON "c_project_history" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "c_versions_project_version" ON "c_project_versions" USING btree ("project_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "c_shots_project_slug" ON "c_shots" USING btree ("project_id","slug");--> statement-breakpoint
-- 抽取列与 doc 一致性(ADR-015:doc 是事实源,列是抽取,数据库层防两源漂移)
ALTER TABLE "c_codex_entities" ADD CONSTRAINT "c_codex_slug_doc_match" CHECK ("doc"->>'id' = "slug" AND "doc"->>'name' = "name");
ALTER TABLE "c_shots" ADD CONSTRAINT "c_shots_slug_doc_match" CHECK ("doc"->>'id' = "slug");
