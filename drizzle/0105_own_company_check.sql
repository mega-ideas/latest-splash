-- Splashz's own company check: the case, its encrypted documents and its history.
-- Names, dates of birth, ID numbers and file contents are stored sealed (AES-256-GCM, lib/server/kyb-crypto.ts).

CREATE TABLE IF NOT EXISTS "company_checks" (
  "id" text PRIMARY KEY NOT NULL,
  "org_id" text NOT NULL REFERENCES "organizations" ("id"),
  "status" text NOT NULL DEFAULT 'draft',
  "legal_name" text NOT NULL DEFAULT '',
  "registration_number" text NOT NULL DEFAULT '',
  "country" text NOT NULL DEFAULT '',
  "address_line" text NOT NULL DEFAULT '',
  "city" text NOT NULL DEFAULT '',
  "postcode" text NOT NULL DEFAULT '',
  "business_activity" text NOT NULL DEFAULT '',
  "website" text NOT NULL DEFAULT '',
  "volume_band" text NOT NULL DEFAULT '',
  "source_of_funds" text NOT NULL DEFAULT '',
  "people_sealed" text,
  "declarations" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "submitted_by_user_id" text,
  "submitted_by_email" text,
  "submitted_at" timestamp with time zone,
  "decided_by" text,
  "decided_at" timestamp with time zone,
  "decision_note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "company_checks_status_check" CHECK ("status" IN ('draft', 'submitted', 'more_needed', 'approved', 'rejected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "company_checks_org_unique" ON "company_checks" ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_checks_status_idx" ON "company_checks" ("status", "submitted_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "company_check_documents" (
  "id" text PRIMARY KEY NOT NULL,
  "check_id" text NOT NULL REFERENCES "company_checks" ("id") ON DELETE CASCADE,
  "org_id" text NOT NULL REFERENCES "organizations" ("id"),
  "kind" text NOT NULL,
  "person_id" text,
  "file_name" text NOT NULL,
  "media_type" text NOT NULL,
  "size_bytes" integer NOT NULL,
  "sha256" text NOT NULL,
  "sealed" bytea NOT NULL,
  "uploaded_by" text NOT NULL,
  "uploaded_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "company_check_documents_kind_check" CHECK ("kind" IN ('registration', 'id', 'address', 'ownership')),
  CONSTRAINT "company_check_documents_type_check" CHECK ("media_type" IN ('application/pdf', 'image/jpeg', 'image/png'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_check_documents_check_idx" ON "company_check_documents" ("check_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "company_check_events" (
  "id" text PRIMARY KEY NOT NULL,
  "seq" bigserial NOT NULL,
  "org_id" text NOT NULL REFERENCES "organizations" ("id"),
  "check_id" text,
  "actor" text NOT NULL,
  "action" text NOT NULL,
  "detail" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_check_events_org_idx" ON "company_check_events" ("org_id", "seq");
--> statement-breakpoint
ALTER TABLE "staff_events" DROP CONSTRAINT IF EXISTS "staff_events_action_check";
--> statement-breakpoint
ALTER TABLE "staff_events" ADD CONSTRAINT "staff_events_action_check" CHECK ("action" IN ('asked', 'added', 'approved', 'declined', 'link_sent', 'password_set', 'removed', 'setup_finished', 'shared_login_used', 'company_approved', 'company_rejected', 'company_more_needed', 'business_paused', 'business_unpaused'));
