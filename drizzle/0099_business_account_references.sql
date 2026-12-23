-- What stands for the company on its BusinessAccount. The account on Sui shows
-- the business's wallet address beside two text fields anyone can read. They
-- carried the registration number and an id that can hold the company's e-mail
-- domain, which together named the company behind every payment. Now they carry
-- a salted commitment and a random reference, and this table is how Splash
-- proves which company they mean (lib/server/business-account-opening.ts).
CREATE TABLE IF NOT EXISTS "business_account_references" (
  "org_id" text PRIMARY KEY NOT NULL REFERENCES "organizations"("id"),
  "registration_number" text NOT NULL,
  "kyb_record" text NOT NULL,
  "salt" text NOT NULL,
  "registration_ref" text NOT NULL,
  "kyb_ref" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "business_account_references_kyb_ref_unique" ON "business_account_references" ("kyb_ref");
--> statement-breakpoint
-- A request still waiting for the founder was built with the real number in
-- it. Close it, so nobody signs it; opening the account again builds a new one.
UPDATE "wallet_signing_requests" SET "status" = 'expired', "error" = 'Closed: it carried the registration number. Open the account again.', "closed_at" = now(), "updated_at" = now() WHERE "purpose" = 'open_business_account' AND "status" = 'collecting';
