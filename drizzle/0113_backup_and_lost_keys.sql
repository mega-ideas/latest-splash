-- The third key and the lost key request (Sky, 28 Dec 2026).
--
-- A backup key helps put a new key in the place of a lost one, and does nothing else: an owner's spare on another device,
-- or the key a lawyer, CFO or custodian keeps. Only the public half is here. A new one of the same kind retires the one
-- before it, which stays on record: the wallet may still hold it until the owners sign the change.
CREATE TABLE IF NOT EXISTS "wallet_backup_keys" (
  "id" text PRIMARY KEY,
  "org_id" text NOT NULL REFERENCES "organizations"("id"),
  "kind" text NOT NULL,
  "owner_user_id" text NOT NULL,
  "holder_name" text,
  "holder_role" text,
  "public_key" text NOT NULL,
  "sui_address" text NOT NULL,
  "credential_id" text NOT NULL,
  "rp_id" text NOT NULL,
  "checked_at" timestamp with time zone NOT NULL,
  "retired_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  CONSTRAINT "wallet_backup_keys_id" CHECK ("id" LIKE 'bk\_%'),
  CONSTRAINT "wallet_backup_keys_kind" CHECK ("kind" IN ('spare', 'holder')),
  CONSTRAINT "wallet_backup_keys_holder" CHECK (("kind" = 'holder') = ("holder_name" IS NOT NULL AND "holder_role" IS NOT NULL))
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "wallet_backup_keys_public_key" ON "wallet_backup_keys" ("public_key");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "wallet_backup_keys_one_holder" ON "wallet_backup_keys" ("org_id") WHERE "kind" = 'holder' AND "retired_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "wallet_backup_keys_one_spare" ON "wallet_backup_keys" ("org_id", "owner_user_id") WHERE "kind" = 'spare' AND "retired_at" IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wallet_backup_keys_org_idx" ON "wallet_backup_keys" ("org_id");--> statement-breakpoint
-- One owner's lost key. Splashz staff check who they are, another owner or the backup key says yes, and then there are 30
-- minutes to make a new key. Staff words are for Splashz only.
CREATE TABLE IF NOT EXISTS "lost_key_requests" (
  "id" text PRIMARY KEY,
  "org_id" text NOT NULL REFERENCES "organizations"("id"),
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "reason" text NOT NULL,
  "note" text,
  "status" text NOT NULL,
  "old_public_key" text NOT NULL,
  "checked_by" text,
  "checked_how" text,
  "checked_at" timestamp with time zone,
  "approved_by" text,
  "approved_at" timestamp with time zone,
  "ready_until" timestamp with time zone,
  "new_public_key" text,
  "closed_by" text,
  "closed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  CONSTRAINT "lost_key_requests_status" CHECK ("status" IN ('checking', 'approving', 'ready', 'changing', 'done', 'refused', 'cancelled')),
  CONSTRAINT "lost_key_requests_checked" CHECK ("status" NOT IN ('approving', 'ready', 'changing', 'done') OR ("checked_by" IS NOT NULL AND "checked_at" IS NOT NULL)),
  CONSTRAINT "lost_key_requests_approved" CHECK ("status" NOT IN ('ready', 'changing', 'done') OR ("approved_by" IS NOT NULL AND "approved_at" IS NOT NULL AND "ready_until" IS NOT NULL)),
  CONSTRAINT "lost_key_requests_new_key" CHECK ("status" NOT IN ('changing', 'done') OR "new_public_key" IS NOT NULL)
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lost_key_requests_one_open" ON "lost_key_requests" ("org_id", "user_id") WHERE "status" IN ('checking', 'approving', 'ready', 'changing');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lost_key_requests_status_idx" ON "lost_key_requests" ("status", "created_at");--> statement-breakpoint
-- Saying yes to a colleague's new key, or taking a request back, is always signed with a passkey, as a saved wallet is.
ALTER TABLE "step_up_codes" DROP CONSTRAINT IF EXISTS "step_up_codes_purpose_check";--> statement-breakpoint
ALTER TABLE "step_up_codes" ADD CONSTRAINT "step_up_codes_purpose_check" CHECK ("purpose" IN ('STABLECOIN_TRANSFER', 'FIAT_TRANSFER', 'BATCH_PAYOUT', 'SETTINGS_CHANGE', 'PROFILE_CHANGE', 'SAVED_WALLET', 'LOST_KEY'));--> statement-breakpoint
ALTER TABLE "step_up_codes" DROP CONSTRAINT IF EXISTS "step_up_codes_saved_wallet_check";--> statement-breakpoint
ALTER TABLE "step_up_codes" ADD CONSTRAINT "step_up_codes_saved_wallet_check" CHECK (("purpose" IN ('SAVED_WALLET', 'LOST_KEY')) = ("method" = 'PASSKEY'));--> statement-breakpoint
ALTER TABLE "wallet_authority_events" DROP CONSTRAINT IF EXISTS "wallet_authority_events_action_check";--> statement-breakpoint
ALTER TABLE "wallet_authority_events" ADD CONSTRAINT "wallet_authority_events_action_check" CHECK ("action" IN (
  'person_in_charge_appointed',
  'person_in_charge_revoked',
  'migration_sign_off_prepared',
  'migration_signed_off',
  'migration_sign_off_used',
  'migration_sign_off_voided',
  'approval_requested',
  'approval_accepted',
  'approval_declined',
  'approval_withdrawn',
  'approval_completed',
  'member_offboarded',
  'spending_rules_revoke_opened',
  'member_added',
  'member_role_changed',
  'member_removed',
  'finance_lead_appointed',
  'finance_lead_revoked',
  'member_access_granted',
  'member_access_revoked',
  'schedule_created',
  'schedule_changed',
  'schedule_run_skipped',
  'schedule_stopped',
  'schedule_resumed',
  'schedule_deleted',
  'automatic_payments_paused',
  'automatic_payments_resumed',
  'automatic_allowance_requested',
  'automatic_allowance_revoke_requested',
  'automatic_grace_changed',
  'team_invitation_sent',
  'team_invitation_accepted',
  'team_invitation_declined',
  'team_invitation_withdrawn',
  'team_invitation_expired',
  'leave_requested',
  'leave_withdrawn',
  'leave_approved',
  'leave_declined',
  'leave_follow_up',
  'limit_raise_requested',
  'limit_lowered',
  'limit_request_approved',
  'limit_request_declined',
  'limit_request_cancelled',
  'limit_change_applied',
  'limit_restored',
  'member_title_changed',
  'exchange_name_sharing_changed',
  'limit_answers_saved',
  'limit_request_first_approved',
  'approval_lapsed',
  'approval_reminded',
  'deposit_review_released',
  'deposit_review_refused',
  'backup_key_made',
  'backup_key_checked',
  'lost_key_reported',
  'lost_key_checked',
  'lost_key_refused',
  'lost_key_approved',
  'lost_key_new_key',
  'lost_key_cancelled',
  'lost_key_replaced'
));
