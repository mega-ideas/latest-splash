-- Profiles and profile change requests (27 Dec 2026). They were kept in a file
-- on the server, which a new release of the app would have thrown away.
-- Adds two tables; changes nothing that exists.
CREATE TABLE IF NOT EXISTS "customer_profiles" (
  "email" text PRIMARY KEY NOT NULL,
  "profile" jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "customer_profile_requests" (
  "id" text PRIMARY KEY NOT NULL,
  "email" text NOT NULL,
  "state" text NOT NULL,
  "request" jsonb NOT NULL,
  "submitted_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "customer_profile_requests_one_pending" ON "customer_profile_requests" ("email") WHERE "state" = 'PENDING';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customer_profile_requests_submitted_idx" ON "customer_profile_requests" ("submitted_at");
