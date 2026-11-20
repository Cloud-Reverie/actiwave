ALTER TYPE "public"."export_target" ADD VALUE 'windows-app';--> statement-breakpoint
DROP INDEX "c_export_jobs_one_active";--> statement-breakpoint
CREATE UNIQUE INDEX "c_export_jobs_one_active" ON "c_export_jobs" USING btree ("project_id","target") WHERE "c_export_jobs"."status" in ('pending', 'running');