-- Opening the business account on Sui (20 Dec 2026). The founder signs
-- `business_account::submit_application` with their own passkey, so the
-- account's on-chain owner is the founder from its first moment; Splash
-- sponsors the gas and holds no key. It is collected like every other wallet
-- request (lib/server/wallet-signing.ts), as the purpose
-- `open_business_account`.
--
-- wallet_signing_requests: the purpose is added to the list the table allows
-- (the same list as 0068, plus this one). Nothing else changes.
ALTER TABLE "wallet_signing_requests" DROP CONSTRAINT IF EXISTS "wallet_signing_requests_purpose_check";
--> statement-breakpoint
ALTER TABLE "wallet_signing_requests" ADD CONSTRAINT "wallet_signing_requests_purpose_check" CHECK ("purpose" IN ('open_business_account', 'nominate_wallet', 'register_wallet', 'rotate_wallet', 'confirm_wallet_rotation', 'cancel_wallet_rotation', 'wallet_membership', 'wallet_payment', 'wallet_batch', 'migration_transfer', 'rotation_transfer', 'spend_policy', 'spend_rule', 'spend_approval', 'staff_rule_payment', 'withdrawal', 'partner_test_deposit', 'partner_payout', 'subscription'));
