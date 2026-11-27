CREATE TABLE "c_play_daily" (
	"day" date NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"type" text NOT NULL,
	"key" text DEFAULT '' NOT NULL,
	"platform" text NOT NULL,
	"events" integer NOT NULL,
	"sessions" integer NOT NULL,
	"ms_sum" bigint DEFAULT 0 NOT NULL,
	"ms_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "c_play_daily_day_project_id_version_type_key_platform_pk" PRIMARY KEY("day","project_id","version","type","key","platform")
);
--> statement-breakpoint
CREATE TABLE "c_play_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"type" text NOT NULL,
	"key" text DEFAULT '' NOT NULL,
	"ms" integer,
	"platform" text NOT NULL,
	"session" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_play_daily" ADD CONSTRAINT "c_play_daily_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_play_events" ADD CONSTRAINT "c_play_events_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "c_play_daily_project" ON "c_play_daily" USING btree ("project_id","day");--> statement-breakpoint
CREATE INDEX "c_play_events_created" ON "c_play_events" USING btree ("created_at");