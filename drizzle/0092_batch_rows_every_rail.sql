-- Every recipient type in a batch (20 Dec 2026). A batch row is paid on one of
-- two rails: `batch`, inside the owners' one Sui transaction as before (a
-- Splash business or a saved Sui wallet), or `single`, as its own payment
-- through Transfer's server path (an exchange account, with its own Travel
-- Rule message; a bank account through the payout partner), linked here. A
-- single row keeps its own failure in words. Rows already stored are `batch`.
ALTER TABLE "wallet_batch_rows" ADD COLUMN IF NOT EXISTS "rail" text DEFAULT 'batch' NOT NULL;
--> statement-breakpoint
ALTER TABLE "wallet_batch_rows" ADD COLUMN IF NOT EXISTS "linked_id" text;
--> statement-breakpoint
ALTER TABLE "wallet_batch_rows" ADD COLUMN IF NOT EXISTS "failure" text;
--> statement-breakpoint
ALTER TABLE "wallet_batch_rows" ADD COLUMN IF NOT EXISTS "beneficiary_id" text;
--> statement-breakpoint
ALTER TABLE "wallet_batch_rows" ADD COLUMN IF NOT EXISTS "accepted_receive_minor" bigint;
--> statement-breakpoint
-- A bank row's declaration (ISO 20022 purpose code and source of funds), one
-- for the batch, as Transfer asks it once for a single bank payout.
ALTER TABLE "wallet_batches" ADD COLUMN IF NOT EXISTS "purpose_code" text;
--> statement-breakpoint
ALTER TABLE "wallet_batches" ADD COLUMN IF NOT EXISTS "source_of_funds" text;
--> statement-breakpoint
-- A row may now pay an exchange account or a bank account (as its own payment, rail `single`).
ALTER TABLE "wallet_batch_rows" DROP CONSTRAINT IF EXISTS "wallet_batch_rows_payee_kind_check";
--> statement-breakpoint
ALTER TABLE "wallet_batch_rows" ADD CONSTRAINT "wallet_batch_rows_payee_kind_check" CHECK ("payee_kind" IN ('splash_business', 'self_custody', 'exchange', 'bank'));
--> statement-breakpoint
ALTER TABLE "wallet_batch_rows" DROP CONSTRAINT IF EXISTS "wallet_batch_rows_rail_check";
--> statement-breakpoint
-- The batch transaction carries only a Splash business or a saved Sui wallet; the other kinds are always their own payment.
ALTER TABLE "wallet_batch_rows" ADD CONSTRAINT "wallet_batch_rows_rail_check" CHECK (
  CASE WHEN "payee_kind" IN ('splash_business', 'self_custody') THEN "rail" = 'batch' ELSE "rail" = 'single' END
);
