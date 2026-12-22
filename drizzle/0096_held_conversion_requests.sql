-- Converting a kept coin to USDC (Sky, 20 Dec 2026; lib/server/held-conversion.ts):
-- the business wallet sells suiUSDe for USDC on DeepBook, as one request its
-- owners sign. The request row itself is the record of the conversion: who
-- asked, the exact bytes and their digest, who signed, and the outcome.
ALTER TABLE "wallet_signing_requests" DROP CONSTRAINT IF EXISTS "wallet_signing_requests_purpose_check";
--> statement-breakpoint
ALTER TABLE "wallet_signing_requests" ADD CONSTRAINT "wallet_signing_requests_purpose_check" CHECK ("purpose" IN ('open_business_account', 'nominate_wallet', 'register_wallet', 'rotate_wallet', 'confirm_wallet_rotation', 'cancel_wallet_rotation', 'wallet_membership', 'wallet_payment', 'wallet_batch', 'migration_transfer', 'rotation_transfer', 'spend_policy', 'spend_rule', 'spend_approval', 'staff_rule_payment', 'withdrawal', 'partner_test_deposit', 'partner_payout', 'subscription', 'held_conversion'));
