-- Saved wallets (founder, 27 Dec 2026): Splashz takes money in from, and sends
-- the business's own money out to, wallets the business saved and proved first.
-- Money from any other wallet is held: not spendable through Splashz, and an
-- owner can send it back.
--
-- 1. `organizations.saved_wallets_only`: on for every business. No screen or
--    route turns it off; a change made any other way is written to
--    `funding_source_events` by a trigger.
-- 2. `funding_sources`: whether a proven wallet may also receive money, from
--    when, and which owners asked and approved. The database refuses a wallet
--    that may receive money and is not proven, approved and past a start time.
-- 3. `own_wallet_withdrawals`: money out to the business's own saved wallet.
--    How it stands is read from its signing request (`own:<id>`), never copied.
-- 4. `wallet_deposits`: a held deposit sent back to the wallet it came from.
-- 5. The passkey confirmation for these actions, in `step_up_codes`.

ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "saved_wallets_only" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "funding_sources" ADD COLUMN IF NOT EXISTS "can_withdraw" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "funding_sources" ADD COLUMN IF NOT EXISTS "withdraw_from" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "funding_sources" ADD COLUMN IF NOT EXISTS "withdraw_requested_by" text;
--> statement-breakpoint
ALTER TABLE "funding_sources" ADD COLUMN IF NOT EXISTS "withdraw_requested_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "funding_sources" ADD COLUMN IF NOT EXISTS "approved_by" text;
--> statement-breakpoint
ALTER TABLE "funding_sources" ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;
--> statement-breakpoint
-- How a wallet was proven: the kind of signature it gave.
ALTER TABLE "funding_sources" ADD COLUMN IF NOT EXISTS "proof_kind" text;
--> statement-breakpoint
ALTER TABLE "funding_sources" DROP CONSTRAINT IF EXISTS "funding_sources_withdraw_check";
--> statement-breakpoint
ALTER TABLE "funding_sources" ADD CONSTRAINT "funding_sources_withdraw_check" CHECK (
  "can_withdraw" = false
  OR ("kind" = 'wallet' AND "status" = 'verified' AND "withdraw_from" IS NOT NULL AND "approved_by" IS NOT NULL AND "approved_at" IS NOT NULL AND "withdraw_from" > "approved_at")
);
--> statement-breakpoint
-- The setting's own changes name no wallet.
ALTER TABLE "funding_source_events" ALTER COLUMN "source_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "funding_source_events" DROP CONSTRAINT IF EXISTS "funding_source_events_action_check";
--> statement-breakpoint
ALTER TABLE "funding_source_events" ADD CONSTRAINT "funding_source_events_action_check" CHECK ("action" IN ('added', 'verified', 'revoked', 'first_use_passed', 'first_use_failed', 'withdraw_requested', 'withdraw_approved', 'withdraw_cancelled', 'saved_wallets_only_on', 'saved_wallets_only_off'));
--> statement-breakpoint
ALTER TABLE "funding_source_events" DROP CONSTRAINT IF EXISTS "funding_source_events_source_check";
--> statement-breakpoint
ALTER TABLE "funding_source_events" ADD CONSTRAINT "funding_source_events_source_check" CHECK ("source_id" IS NOT NULL OR "action" IN ('saved_wallets_only_on', 'saved_wallets_only_off'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION saved_wallets_only_logged() RETURNS trigger AS $$
BEGIN
  INSERT INTO "funding_source_events" ("id", "org_id", "source_id", "actor_user_id", "action", "detail")
  VALUES (
    'fse_' || replace(gen_random_uuid()::text, '-', ''),
    NEW."id",
    NULL,
    'system',
    CASE WHEN NEW."saved_wallets_only" THEN 'saved_wallets_only_on' ELSE 'saved_wallets_only_off' END,
    jsonb_build_object('databaseUser', current_user)
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "organizations_saved_wallets_only_logged" ON "organizations";
--> statement-breakpoint
CREATE TRIGGER "organizations_saved_wallets_only_logged" AFTER UPDATE OF "saved_wallets_only" ON "organizations"
  FOR EACH ROW WHEN (OLD."saved_wallets_only" IS DISTINCT FROM NEW."saved_wallets_only") EXECUTE FUNCTION saved_wallets_only_logged();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "own_wallet_withdrawals" (
  "id" text PRIMARY KEY,
  "org_id" text NOT NULL REFERENCES "organizations"("id"),
  -- The screen's Idempotency-Key: a second press with it is the same withdrawal.
  "client_key" text NOT NULL,
  "source_id" text NOT NULL REFERENCES "funding_sources"("id"),
  -- The saved wallet's address when this was asked for. Every signature is checked against the wallet as it is then.
  "destination" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "created_by" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "own_wallet_withdrawals_amount_check" CHECK ("amount_minor" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "own_wallet_withdrawals_client_key_unique" ON "own_wallet_withdrawals" ("org_id", "client_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "own_wallet_withdrawals_org_idx" ON "own_wallet_withdrawals" ("org_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "own_wallet_withdrawals_source_idx" ON "own_wallet_withdrawals" ("org_id", "source_id");
--> statement-breakpoint
ALTER TABLE "wallet_deposits" ADD COLUMN IF NOT EXISTS "returned_digest" text;
--> statement-breakpoint
ALTER TABLE "wallet_deposits" ADD COLUMN IF NOT EXISTS "returned_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "wallet_deposits" DROP CONSTRAINT IF EXISTS "wallet_deposits_status_check";
--> statement-breakpoint
ALTER TABLE "wallet_deposits" ADD CONSTRAINT "wallet_deposits_status_check" CHECK ("status" IN ('held', 'cleared', 'blocked', 'returned'));
--> statement-breakpoint
ALTER TABLE "wallet_deposits" DROP CONSTRAINT IF EXISTS "wallet_deposits_returned_check";
--> statement-breakpoint
-- A deposit is returned only with the transaction that sent it back.
ALTER TABLE "wallet_deposits" ADD CONSTRAINT "wallet_deposits_returned_check" CHECK (("status" = 'returned') = ("returned_digest" IS NOT NULL AND "returned_at" IS NOT NULL));
--> statement-breakpoint
ALTER TABLE "wallet_signing_requests" DROP CONSTRAINT IF EXISTS "wallet_signing_requests_purpose_check";
--> statement-breakpoint
ALTER TABLE "wallet_signing_requests" ADD CONSTRAINT "wallet_signing_requests_purpose_check" CHECK ("purpose" IN (
  'open_business_account', 'nominate_wallet', 'register_wallet', 'rotate_wallet', 'confirm_wallet_rotation', 'cancel_wallet_rotation',
  'wallet_membership', 'wallet_payment', 'wallet_batch', 'migration_transfer', 'rotation_transfer', 'spend_policy', 'spend_rule',
  'spend_approval', 'staff_rule_payment', 'withdrawal', 'partner_test_deposit', 'partner_payout', 'subscription', 'held_conversion', 'near_bsc_payout',
  'own_wallet_withdrawal', 'deposit_return'
));
--> statement-breakpoint
ALTER TABLE "step_up_codes" DROP CONSTRAINT IF EXISTS "step_up_codes_purpose_check";
--> statement-breakpoint
ALTER TABLE "step_up_codes" ADD CONSTRAINT "step_up_codes_purpose_check" CHECK ("purpose" IN ('STABLECOIN_TRANSFER', 'FIAT_TRANSFER', 'BATCH_PAYOUT', 'SETTINGS_CHANGE', 'PROFILE_CHANGE', 'SAVED_WALLET'));
--> statement-breakpoint
ALTER TABLE "step_up_codes" DROP CONSTRAINT IF EXISTS "step_up_codes_method_check";
--> statement-breakpoint
ALTER TABLE "step_up_codes" ADD CONSTRAINT "step_up_codes_method_check" CHECK (
  ("method" IN ('CLICK', 'PASSKEY') AND "code_hash" IS NULL)
  OR ("method" = 'WHATSAPP_PASSKEY' AND COALESCE(length("code_hash") = 64, false))
);
--> statement-breakpoint
ALTER TABLE "step_up_codes" DROP CONSTRAINT IF EXISTS "step_up_codes_whatsapp_complete_check";
--> statement-breakpoint
-- A passkey confirmation is complete only with the passkey that signed it.
ALTER TABLE "step_up_codes" ADD CONSTRAINT "step_up_codes_whatsapp_complete_check" CHECK (
  "verified_at" IS NULL
  OR "method" = 'CLICK'
  OR ("method" = 'PASSKEY' AND "passkey_credential_id" IS NOT NULL)
  OR ("code_verified_at" IS NOT NULL AND "passkey_credential_id" IS NOT NULL)
);
--> statement-breakpoint
-- A saved wallet is always confirmed with a passkey, whatever style the workspace approves payments in.
ALTER TABLE "step_up_codes" DROP CONSTRAINT IF EXISTS "step_up_codes_saved_wallet_check";
--> statement-breakpoint
ALTER TABLE "step_up_codes" ADD CONSTRAINT "step_up_codes_saved_wallet_check" CHECK (("purpose" = 'SAVED_WALLET') = ("method" = 'PASSKEY'));
