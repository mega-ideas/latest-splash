-- The wallet watcher (Sky, 28 Dec 2026): when each business wallet's signatures were last matched with what its owners
-- approved on Splashz, and any it signed that Splashz has no record of. The watcher only reads the chain and tells people.
CREATE TABLE IF NOT EXISTS "wallet_watch" (
  "org_id" text PRIMARY KEY REFERENCES "organizations"("id"),
  "wallet" text NOT NULL,
  "looked_at" timestamp with time zone NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "wallet_unknown_sends" (
  "org_id" text NOT NULL REFERENCES "organizations"("id"),
  "digest" text NOT NULL,
  "wallet" text NOT NULL,
  "sent_at" timestamp with time zone,
  "found_at" timestamp with time zone NOT NULL,
  -- When at least one owner was emailed. Null is tried again on the next run.
  "told_at" timestamp with time zone,
  PRIMARY KEY ("org_id", "digest")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wallet_unknown_sends_org_found_idx" ON "wallet_unknown_sends" ("org_id", "found_at");
