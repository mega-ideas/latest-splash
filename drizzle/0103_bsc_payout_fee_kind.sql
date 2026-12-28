-- What a payout to another chain is charged as (Sky, 26 Dec 2026). A wallet on
-- Sui pays for the proof only, 0.25 USDC. Money that leaves Sui pays 0.25 USDC
-- under 1,000 USDC and 0.05% from there. On chain both are payments to a plain
-- Sui address, so the kind declared is what sets the price: 2 for a payout to
-- BNB Chain from now on (lib/fees/destination.ts LEAVES_SUI_KIND), 1 for the
-- payouts prepared before. Each payout keeps the kind its owners signed.
ALTER TABLE "bsc_payouts" ADD COLUMN IF NOT EXISTS "fee_kind" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "bsc_payouts" ALTER COLUMN "fee_kind" SET DEFAULT 2;
--> statement-breakpoint
ALTER TABLE "bsc_payouts" DROP CONSTRAINT IF EXISTS "bsc_payouts_fee_kind_check";
--> statement-breakpoint
ALTER TABLE "bsc_payouts" ADD CONSTRAINT "bsc_payouts_fee_kind_check" CHECK ("fee_kind" IN (1, 2));
