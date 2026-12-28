-- A 6-digit code when somebody signs in on a new device, and the devices they trust (Sky, 28 Dec 2026).
--
-- One row per person who started it. The code app's secret is sealed (lib/server/kyb-crypto.ts), never in the clear. It is on
-- when "on_at" is set. "shown_code_hash" is the one code a trusted device is showing now, good for five minutes and once.
CREATE TABLE IF NOT EXISTS "sign_in_codes" (
  "user_id" text PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "app_secret" text,
  "app_last_step" integer,
  "pending_secret" text,
  "pending_until" timestamp with time zone,
  "shown_code_hash" text,
  "shown_until" timestamp with time zone,
  "on_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  CONSTRAINT "sign_in_codes_on" CHECK ("on_at" IS NULL OR "app_secret" IS NOT NULL)
);--> statement-breakpoint
-- A device that signed in with a code. A trusted one is not asked again. Only a hash of what its cookie holds is here.
CREATE TABLE IF NOT EXISTS "sign_in_devices" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL,
  "name" text NOT NULL,
  "kind" text NOT NULL,
  "trusted" boolean NOT NULL,
  "last_seen_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  CONSTRAINT "sign_in_devices_kind" CHECK ("kind" IN ('computer', 'phone', 'tablet'))
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sign_in_devices_token" ON "sign_in_devices" ("user_id", "token_hash");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sign_in_recovery_codes" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "code_hash" text NOT NULL,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sign_in_recovery_codes_code" ON "sign_in_recovery_codes" ("user_id", "code_hash");--> statement-breakpoint
-- A right password (or Google) that still waits for its code. Ten minutes, five tries, one use.
CREATE TABLE IF NOT EXISTS "sign_in_waiting" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL,
  "credential_version" integer NOT NULL,
  "remember" boolean NOT NULL,
  "device_name" text NOT NULL,
  "device_kind" text NOT NULL,
  "sui_address" text,
  "org_id" text,
  "tries" integer DEFAULT 0 NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "closed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sign_in_waiting_token" ON "sign_in_waiting" ("token_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sign_in_waiting_user_idx" ON "sign_in_waiting" ("user_id", "expires_at");
