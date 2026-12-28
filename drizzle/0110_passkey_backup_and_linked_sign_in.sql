-- Whether a passkey is kept in the person's Google, Apple or password manager account ('synced') or on one device only
-- ('this_device'), as the device last said. Null until it has been asked. It words a reminder and gates nothing.
ALTER TABLE "passkey_credentials" ADD COLUMN IF NOT EXISTS "backup" text;--> statement-breakpoint
ALTER TABLE "passkey_credentials" ADD COLUMN IF NOT EXISTS "backup_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "passkey_credentials" DROP CONSTRAINT IF EXISTS "passkey_credentials_backup_known";--> statement-breakpoint
ALTER TABLE "passkey_credentials" ADD CONSTRAINT "passkey_credentials_backup_known" CHECK ("backup" IS NULL OR "backup" IN ('synced', 'this_device'));--> statement-breakpoint
-- When the person connected this Google or Microsoft account themselves, signed in. Null for one that signed them up or in
-- by its email address. Only a connected account may carry a different email from the Splashz account it opens.
ALTER TABLE "wallet_identities" ADD COLUMN IF NOT EXISTS "linked_at" timestamp with time zone;
