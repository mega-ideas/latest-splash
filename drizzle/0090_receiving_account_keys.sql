-- The passkeys that can move money out of a business's receiving account
-- (19 Dec 2026, Sky: every owner adds their own passkey; an owner who loses
-- theirs is added back by another owner, and the lost one is removed).
--
-- NEAR Intents is the truth: a key is on the account or it is not, and every
-- key on it can move the money alone. This table is Splash's record of whose
-- key each one is and of the change in progress. Splash checks the contract
-- (has_public_key) before it calls a change done. The key that opened the
-- account is added here when it is first read.
CREATE TABLE IF NOT EXISTS "receiving_account_keys" (
  "id" text PRIMARY KEY NOT NULL,
  "org_id" text NOT NULL REFERENCES "organizations"("id"),
  "account_id" text NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id"),
  "credential_id" text NOT NULL REFERENCES "passkey_credentials"("id"),
  "public_key" text NOT NULL,
  "key_text" text NOT NULL,
  "status" text NOT NULL,
  "change" jsonb,
  "requested_at" timestamp with time zone,
  "added_at" timestamp with time zone,
  "added_by" text REFERENCES "users"("id"),
  "removed_at" timestamp with time zone,
  "removed_by" text REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "receiving_account_keys_status" CHECK ("status" IN ('requested', 'active', 'removed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "receiving_account_keys_key_unique" ON "receiving_account_keys" ("account_id", "key_text");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "receiving_account_keys_org_idx" ON "receiving_account_keys" ("org_id");
--> statement-breakpoint
-- One key change at a time per account: two changes in flight could each
-- leave "another key" standing and together remove every key.
ALTER TABLE "receiving_accounts" ADD COLUMN IF NOT EXISTS "key_change_key_id" text;
--> statement-breakpoint
ALTER TABLE "receiving_accounts" ADD COLUMN IF NOT EXISTS "key_change_until" timestamp with time zone;
