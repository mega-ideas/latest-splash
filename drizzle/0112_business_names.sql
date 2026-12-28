-- A business's name on Splashz, "acme@splashz" (Sky, 28 Dec 2026). A name belongs to the first business that takes it and
-- is never given to another, so money sent to an old name still finds the same business. The letters follow the rules of
-- Sui's name service, so each could later be published there under one name Splashz owns.
CREATE TABLE IF NOT EXISTS "business_names" (
  "name" text PRIMARY KEY,
  "org_id" text NOT NULL REFERENCES "organizations"("id"),
  "current" boolean NOT NULL DEFAULT true,
  "chosen_by" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  CONSTRAINT "business_names_shape" CHECK ("name" ~ '^[a-z0-9]([a-z0-9-]{1,28})[a-z0-9]$')
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "business_names_one_current" ON "business_names" ("org_id") WHERE "current";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "business_names_org_idx" ON "business_names" ("org_id");
