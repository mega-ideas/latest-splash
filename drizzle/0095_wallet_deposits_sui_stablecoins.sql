-- Sui-issued stablecoins kept as they are (Sky, 20 Dec 2026;
-- lib/funding/sui-stablecoins.ts): a deposit may now be suiUSDe, FDUSD, USDB
-- or AUSD on Sui, recorded in its own coin type and screened like USDC.
-- USDT and USDsui are unchanged (converted to USDC).
ALTER TABLE "wallet_deposits" DROP CONSTRAINT IF EXISTS "wallet_deposits_asset_check";
--> statement-breakpoint
ALTER TABLE "wallet_deposits" ADD CONSTRAINT "wallet_deposits_asset_check" CHECK ("asset" IN ('USDC', 'USDT', 'USDSUI', 'SUI_USDE', 'FDUSD', 'USDB', 'AUSD'));
