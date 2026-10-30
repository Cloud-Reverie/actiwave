ALTER TABLE "c_project_versions" ADD COLUMN "source_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "c_project_versions" ADD COLUMN "request_key" uuid;--> statement-breakpoint
ALTER TABLE "c_projects" ADD COLUMN "published_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "c_versions_request" ON "c_project_versions" USING btree ("project_id","request_key");--> statement-breakpoint
UPDATE c_projects p SET published_version = (SELECT coalesce(max(v.version),0) FROM c_project_versions v WHERE v.project_id=p.id);
