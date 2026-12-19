-- The free sanctions-list check (19 Dec 2026): Splash's own copy of the
-- digital-currency addresses on OFAC's SDN list, refreshed daily
-- (/api/cron/sanctions-list). Public data from the US Treasury; no business's
-- data is stored here.
CREATE TABLE IF NOT EXISTS "sanctioned_addresses" (
  "key" text PRIMARY KEY NOT NULL,
  "address" text NOT NULL,
  "coin" text NOT NULL,
  "entry_uid" text NOT NULL,
  "name" text NOT NULL,
  "list" text NOT NULL,
  "published_on" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sanctioned_addresses_list_idx" ON "sanctioned_addresses" ("list");
--> statement-breakpoint
-- When each list was last read whole. A list not refreshed for 48 hours
-- answers nothing, and an unanswered screening holds the money.
CREATE TABLE IF NOT EXISTS "sanctions_list_refreshes" (
  "list" text PRIMARY KEY NOT NULL,
  "published_on" text NOT NULL,
  "sha256" text NOT NULL,
  "address_count" integer NOT NULL,
  "refreshed_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
