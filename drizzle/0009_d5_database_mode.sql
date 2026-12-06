-- What this database is for: "demo" (written by the demo seed) or "production" (written by the
-- first start with DEMO_MODE=false). The demo reset and seed refuse any database not marked "demo".
CREATE TABLE "database_mode" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"mode" text NOT NULL,
	"marked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "database_mode_singleton" CHECK ("database_mode"."singleton"),
	CONSTRAINT "database_mode_value" CHECK ("database_mode"."mode" in ('demo', 'production'))
);
