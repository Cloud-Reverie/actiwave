CREATE TYPE "public"."llm_modality" AS ENUM('chat', 'image', 'audio', 'video', 'embedding');--> statement-breakpoint
CREATE TABLE "c_llm_models" (
	"id" uuid PRIMARY KEY NOT NULL,
	"provider_id" uuid NOT NULL,
	"model" text NOT NULL,
	"modality" "llm_modality" DEFAULT 'chat' NOT NULL,
	"price_prompt_milli" integer,
	"price_completion_milli" integer,
	"price_per_image_milli" integer,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_llm_providers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"base_url" text NOT NULL,
	"api_key_enc" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_llm_routes" (
	"skill" text PRIMARY KEY NOT NULL,
	"model_id" uuid NOT NULL,
	"fallback_model_id" uuid,
	"temperature" integer,
	"max_tokens" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "c_llm_usage" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"project_id" uuid,
	"skill" text NOT NULL,
	"model" text NOT NULL,
	"prompt_tokens" integer DEFAULT 0 NOT NULL,
	"completion_tokens" integer DEFAULT 0 NOT NULL,
	"cost_milli" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "c_llm_models" ADD CONSTRAINT "c_llm_models_provider_id_c_llm_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."c_llm_providers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_llm_routes" ADD CONSTRAINT "c_llm_routes_model_id_c_llm_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."c_llm_models"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_llm_routes" ADD CONSTRAINT "c_llm_routes_fallback_model_id_c_llm_models_id_fk" FOREIGN KEY ("fallback_model_id") REFERENCES "public"."c_llm_models"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_llm_usage" ADD CONSTRAINT "c_llm_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_llm_usage" ADD CONSTRAINT "c_llm_usage_project_id_c_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."c_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "c_llm_models_unique" ON "c_llm_models" USING btree ("provider_id","model");--> statement-breakpoint
CREATE UNIQUE INDEX "c_llm_providers_name" ON "c_llm_providers" USING btree ("name");--> statement-breakpoint
CREATE INDEX "c_llm_usage_user_time" ON "c_llm_usage" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "c_llm_usage_project_time" ON "c_llm_usage" USING btree ("project_id","created_at");