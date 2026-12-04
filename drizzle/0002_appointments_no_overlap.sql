-- Double booking is refused by the database itself (CLAUDE.md, section 6).
-- btree_gist lets a GiST index compare the professional id with "=". It ships with
-- PostgreSQL (contrib) and is a trusted extension: no superuser needed, works on any Postgres.
CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint
-- Two non-cancelled appointments of the same professional can never overlap.
-- Half-open ranges "[)": one appointment may start exactly when the previous one ends.
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_no_overlap" EXCLUDE USING gist (
	"professional_id" WITH =,
	tstzrange("starts_at", "ends_at", '[)') WITH &&
) WHERE ("status" <> 'cancelled');
