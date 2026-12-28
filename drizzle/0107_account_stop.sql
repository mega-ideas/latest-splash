-- Stopping the business account (27 Dec 2026). Any one owner stops it with
-- their own passkey (`business_account::freeze_account`); the business wallet
-- lifts the stop (`unfreeze_account`). Both are collected like every other
-- wallet request and move no money.
--
-- wallet_signing_requests: the two purposes are added to the list the table
-- allows (the same list as 0106, plus these). Nothing else changes.
ALTER TABLE "wallet_signing_requests" DROP CONSTRAINT IF EXISTS "wallet_signing_requests_purpose_check";
--> statement-breakpoint
ALTER TABLE "wallet_signing_requests" ADD CONSTRAINT "wallet_signing_requests_purpose_check" CHECK ("purpose" IN ('open_business_account', 'nominate_wallet', 'register_wallet', 'rotate_wallet', 'confirm_wallet_rotation', 'cancel_wallet_rotation', 'wallet_membership', 'wallet_payment', 'wallet_batch', 'migration_transfer', 'rotation_transfer', 'spend_policy', 'spend_rule', 'spend_approval', 'staff_rule_payment', 'withdrawal', 'partner_test_deposit', 'partner_payout', 'subscription', 'held_conversion', 'near_bsc_payout', 'own_wallet_withdrawal', 'deposit_return', 'freeze_account', 'unfreeze_account'));
