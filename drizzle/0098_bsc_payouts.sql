-- Paying a supplier on BNB Chain (BSC build spec section 5; lib/server/bsc-payouts.ts).
-- The business's Sui wallet pays USDC to the deposit address of a NEAR Intents
-- 1Click quote, signed by its owners as a wallet payment (fee kind WALLET, no
-- new kind on Sui), and the route delivers USDT or USDC to the supplier's
-- address on BNB Chain (chain id 56). A payout is paid only once Splash has
-- read the delivery on BNB Chain itself.
--
-- Amounts on BNB Chain have 18 decimals, more than a bigint holds above about
-- nine tokens, so they are kept as decimal strings of whole token units (the
-- smallest unit), checked to be digits only. Sui amounts stay bigint minor units.
ALTER TABLE "wallet_signing_requests" DROP CONSTRAINT IF EXISTS "wallet_signing_requests_purpose_check";
--> statement-breakpoint
ALTER TABLE "wallet_signing_requests" ADD CONSTRAINT "wallet_signing_requests_purpose_check" CHECK ("purpose" IN ('open_business_account', 'nominate_wallet', 'register_wallet', 'rotate_wallet', 'confirm_wallet_rotation', 'cancel_wallet_rotation', 'wallet_membership', 'wallet_payment', 'wallet_batch', 'migration_transfer', 'rotation_transfer', 'spend_policy', 'spend_rule', 'spend_approval', 'staff_rule_payment', 'withdrawal', 'partner_test_deposit', 'partner_payout', 'subscription', 'held_conversion', 'near_bsc_payout'));
--> statement-breakpoint
-- A supplier's address on BNB Chain. Kept in lower case; shown with its EIP-55
-- checksum. Proven when the supplier signed Splash's challenge with it
-- (EIP-191 personal_sign). A contract address is paid only once proven, or once
-- an owner confirmed it is an exchange deposit address.
CREATE TABLE IF NOT EXISTS "bsc_payout_recipients" (
  "id" text PRIMARY KEY NOT NULL,
  "org_id" text NOT NULL REFERENCES "organizations"("id"),
  "address" text NOT NULL,
  "label" text NOT NULL,
  "holder_name" text NOT NULL,
  "country" text,
  "is_contract" boolean,
  "exchange_confirmed_by" text,
  "exchange_confirmed_at" timestamp with time zone,
  "proof_state" text DEFAULT 'unproven' NOT NULL,
  "proof_challenge" text,
  "proof_challenge_expires_at" timestamp with time zone,
  "proof_signature" text,
  "proved_at" timestamp with time zone,
  "status" text DEFAULT 'active' NOT NULL,
  "created_by" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "bsc_payout_recipients_address_check" CHECK ("address" ~ '^0x[0-9a-f]{40}$'),
  CONSTRAINT "bsc_payout_recipients_proof_check" CHECK ("proof_state" IN ('unproven', 'proven')),
  CONSTRAINT "bsc_payout_recipients_status_check" CHECK ("status" IN ('active', 'removed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bsc_payout_recipients_active_unique" ON "bsc_payout_recipients" ("org_id", "address") WHERE "status" = 'active';
--> statement-breakpoint
-- One payout to a supplier on BNB Chain. The intent id (derived on Sui from
-- the account and payment_ref) is the payout's idempotency key for life: a
-- refreshed price keeps it, so one payout is one payment, ever.
CREATE TABLE IF NOT EXISTS "bsc_payouts" (
  "id" text PRIMARY KEY NOT NULL,
  "org_id" text NOT NULL REFERENCES "organizations"("id"),
  "client_key" text NOT NULL,
  "request_hash" text NOT NULL,
  "recipient_id" text NOT NULL REFERENCES "bsc_payout_recipients"("id"),
  "supplier_address" text NOT NULL,
  "token" text NOT NULL,
  "wallet_address" text NOT NULL,
  "payment_ref" text NOT NULL,
  "intent_id" text NOT NULL,
  "amount_minor" bigint NOT NULL,
  "max_fee_minor" bigint NOT NULL,
  "deposit_address" text NOT NULL,
  "amount_out_units" text NOT NULL,
  "min_amount_out_units" text NOT NULL,
  "quote_deadline" timestamp with time zone NOT NULL,
  "route_deadline" timestamp with time zone NOT NULL,
  "quote" jsonb NOT NULL,
  "quote_count" integer DEFAULT 1 NOT NULL,
  "status" text NOT NULL,
  "signing_request_id" text,
  "sui_digest" text,
  "sent_at" timestamp with time zone,
  "route_status" text,
  "route_checked_at" timestamp with time zone,
  "delivery_tx_hash" text,
  "delivered_units" text,
  "paid_at" timestamp with time zone,
  "review_reason" text,
  "refund_digest" text,
  "refunded_minor" bigint,
  "refunded_at" timestamp with time zone,
  "alerted_at" timestamp with time zone,
  "travel_rule" jsonb NOT NULL,
  "record_hash" text,
  "record_blob_id" text,
  "created_by" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "bsc_payouts_token_check" CHECK ("token" IN ('USDT', 'USDC')),
  CONSTRAINT "bsc_payouts_units_check" CHECK ("amount_out_units" ~ '^[0-9]{1,40}$' AND "min_amount_out_units" ~ '^[0-9]{1,40}$' AND ("delivered_units" IS NULL OR "delivered_units" ~ '^[0-9]{1,40}$')),
  CONSTRAINT "bsc_payouts_status_check" CHECK ("status" IN ('preparing', 'awaiting_signatures', 'sent', 'confirming', 'paid', 'under_review', 'delayed', 'refunded', 'held', 'cancelled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bsc_payouts_client_key_unique" ON "bsc_payouts" ("org_id", "client_key");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bsc_payouts_intent_unique" ON "bsc_payouts" ("intent_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bsc_payouts_payment_ref_unique" ON "bsc_payouts" ("payment_ref");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bsc_payouts_deposit_unique" ON "bsc_payouts" ("deposit_address");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bsc_payouts_sui_digest_unique" ON "bsc_payouts" ("sui_digest") WHERE "sui_digest" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bsc_payouts_delivery_unique" ON "bsc_payouts" ("delivery_tx_hash") WHERE "delivery_tx_hash" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bsc_payouts_org_idx" ON "bsc_payouts" ("org_id", "status");
--> statement-breakpoint
-- What happened to each payout, in order: who asked, each price, each check on
-- BNB Chain, each hold. Words and references only; never a key.
CREATE TABLE IF NOT EXISTS "bsc_payout_events" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "org_id" text NOT NULL REFERENCES "organizations"("id"),
  "payout_id" text NOT NULL REFERENCES "bsc_payouts"("id"),
  "actor" text NOT NULL,
  "action" text NOT NULL,
  "detail" jsonb,
  "at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bsc_payout_events_payout_idx" ON "bsc_payout_events" ("org_id", "payout_id", "at");
