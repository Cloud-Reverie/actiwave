CREATE TYPE "public"."blob_state" AS ENUM('ready', 'deleting', 'deleted', 'missing');--> statement-breakpoint
CREATE TABLE "c_asset_files" (
	"asset_id" uuid NOT NULL,
	"slot" text DEFAULT '' NOT NULL,
	"blob_id" uuid NOT NULL,
	CONSTRAINT "c_asset_files_asset_id_slot_pk" PRIMARY KEY("asset_id","slot")
);
--> statement-breakpoint
CREATE TABLE "c_blobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"backend" text NOT NULL,
	"storage_key" text NOT NULL,
	"sha256" text,
	"size" bigint,
	"mime" text NOT NULL,
	"state" "blob_state" DEFAULT 'ready' NOT NULL,
	"unreferenced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "c_blobs_ready_integrity" CHECK ("c_blobs"."state" <> 'ready' OR ("c_blobs"."sha256" ~ '^[a-f0-9]{64}$' AND "c_blobs"."size" >= 0 AND "c_blobs"."sha256" IS NOT NULL AND "c_blobs"."size" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "c_file_control" (
	"id" text PRIMARY KEY DEFAULT 'global' NOT NULL,
	"gc_enabled" boolean DEFAULT false NOT NULL,
	"backfill_completed_at" timestamp with time zone,
	"restore_verified_at" timestamp with time zone,
	"backup_lease_until" timestamp with time zone,
	"backup_token" uuid
);
--> statement-breakpoint
CREATE TABLE "c_version_files" (
	"version_id" uuid NOT NULL,
	"url" text NOT NULL,
	"blob_id" uuid NOT NULL,
	CONSTRAINT "c_version_files_version_id_url_pk" PRIMARY KEY("version_id","url")
);
--> statement-breakpoint
ALTER TABLE "c_assets" ADD COLUMN "adopted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "c_export_jobs" ADD COLUMN "blob_id" uuid;--> statement-breakpoint
ALTER TABLE "c_project_versions" ADD COLUMN "file_manifest" jsonb;--> statement-breakpoint
ALTER TABLE "c_asset_files" ADD CONSTRAINT "c_asset_files_asset_id_c_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."c_assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_asset_files" ADD CONSTRAINT "c_asset_files_blob_id_c_blobs_id_fk" FOREIGN KEY ("blob_id") REFERENCES "public"."c_blobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_version_files" ADD CONSTRAINT "c_version_files_version_id_c_project_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."c_project_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_version_files" ADD CONSTRAINT "c_version_files_blob_id_c_blobs_id_fk" FOREIGN KEY ("blob_id") REFERENCES "public"."c_blobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_asset_files_blob" ON "c_asset_files" USING btree ("blob_id");--> statement-breakpoint
CREATE UNIQUE INDEX "c_blobs_locator" ON "c_blobs" USING btree ("backend","storage_key");--> statement-breakpoint
CREATE INDEX "c_version_files_blob" ON "c_version_files" USING btree ("blob_id");--> statement-breakpoint
ALTER TABLE "c_export_jobs" ADD CONSTRAINT "c_export_jobs_blob_id_c_blobs_id_fk" FOREIGN KEY ("blob_id") REFERENCES "public"."c_blobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- 仅兼容迁移按旧路径推断一次,运行时以显式 adopted 为准。
UPDATE c_assets SET adopted = true WHERE source='upload' OR (status='ready' AND storage_key IS NOT NULL AND storage_key NOT LIKE '%/tmp/%');
--> statement-breakpoint
INSERT INTO c_file_control(id) VALUES ('global') ON CONFLICT DO NOTHING;
