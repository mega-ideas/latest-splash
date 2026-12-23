-- Which key opens which sealed record (lib/server/sealed-records.ts). A payment
-- already keeps its record's hash and Walrus file id; the id of the key was only
-- in a file on one server's disk. One row per file written, for every kind of
-- payment and for each decision. References only, nothing a record says.
-- Records sealed before this have no row.
CREATE TABLE IF NOT EXISTS "sealed_records" (
  "id" text PRIMARY KEY NOT NULL,
  "org_id" text NOT NULL REFERENCES "organizations"("id"),
  "subject_kind" text NOT NULL CHECK ("subject_kind" IN ('payment', 'decision')),
  "subject_id" text NOT NULL,
  "content_hash" text NOT NULL,
  "walrus_blob_id" text NOT NULL,
  "seal_policy_id" text NOT NULL,
  "mode" text NOT NULL CHECK ("mode" IN ('live', 'sandbox')),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sealed_records_org_blob_idx" ON "sealed_records" ("org_id", "walrus_blob_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sealed_records_org_subject_idx" ON "sealed_records" ("org_id", "subject_kind", "subject_id");
