-- A business's receiving account at NEAR Intents (19 Dec 2026, Sky: the
-- receiving account is the door, the Sui wallet is where the money lives).
--
-- The account is the business's own, controlled by one person's passkey.
-- Splash stores the passkey's public key and the permanent addresses the
-- route gave. No private key, session or refresh token is stored: a move out
-- of the account is signed on the owner's device each time.
CREATE TABLE IF NOT EXISTS "receiving_accounts" (
  "id" text PRIMARY KEY NOT NULL,
  "org_id" text NOT NULL REFERENCES "organizations"("id"),
  "account_id" text NOT NULL,
  "credential_id" text NOT NULL REFERENCES "passkey_credentials"("id"),
  "public_key" text NOT NULL,
  "rp_id" text NOT NULL,
  "addresses" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "opened_by" text NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "receiving_accounts_org_unique" ON "receiving_accounts" ("org_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "receiving_accounts_account_unique" ON "receiving_accounts" ("account_id");
