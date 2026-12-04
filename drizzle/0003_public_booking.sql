CREATE TYPE "public"."consent_source" AS ENUM('public', 'panel');--> statement-breakpoint
CREATE TABLE "consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"policy_version" text NOT NULL,
	"policy_text" text NOT NULL,
	"accepted_at" timestamp with time zone NOT NULL,
	"source" "consent_source" NOT NULL,
	"appointment_id" uuid
);
--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "patient_reschedule_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "consents_patient_idx" ON "consents" USING btree ("patient_id");