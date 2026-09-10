CREATE TABLE "service_heartbeats" (
	"id" uuid PRIMARY KEY NOT NULL,
	"app" text NOT NULL,
	"instance" text NOT NULL,
	"host" jsonb NOT NULL,
	"proc" jsonb NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "service_heartbeats_app_instance" ON "service_heartbeats" USING btree ("app","instance");