ALTER TABLE "c_llm_models" ADD COLUMN "price_per_call_milli" integer;
--> statement-breakpoint
CREATE TYPE "llm_budget_scope" AS ENUM('platform', 'tier', 'user');
--> statement-breakpoint
CREATE TYPE "llm_budget_period" AS ENUM('daily', 'weekly', 'monthly');
--> statement-breakpoint
CREATE TABLE "c_llm_budgets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"scope" "llm_budget_scope" NOT NULL,
	"scope_key" text DEFAULT '' NOT NULL,
	"period" "llm_budget_period" NOT NULL,
	"limit_milli" integer NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "c_llm_budgets_unique" ON "c_llm_budgets" USING btree ("scope","scope_key","period");
