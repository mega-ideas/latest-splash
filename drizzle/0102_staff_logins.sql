-- Named staff logins (lib/server/staff-accounts.ts).
--
-- Until now the staff console had one shared login (ADMIN_EMAIL), so a record of
-- who decided something named that address and nobody in particular, and a rule
-- that needs two people could not be kept.
--
--   staff_accounts   One row per person. The password is theirs alone: it is set
--                    through a one-time link sent to their own address, and only a
--                    hash of it is kept. Only a hash of the link's token is kept.
--   staff_events     Who added, approved or removed whom, and when. Added to, never
--                    changed.
--
-- The CHECKs hold the rule that matters: nobody has a login unless a second person
-- approved it. The one exception is the shared login setting up the first people,
-- marked by_shared_login. Without the rule one person could add a second login for
-- themselves, and be both of the "two people" everywhere else.
CREATE TABLE IF NOT EXISTS "staff_accounts" (
  "id" text PRIMARY KEY NOT NULL,
  "email" text NOT NULL,
  "name" text NOT NULL,
  "role" text NOT NULL,
  "status" text NOT NULL,
  "by_shared_login" boolean DEFAULT false NOT NULL,
  "requested_by" text NOT NULL,
  "requested_at" timestamp with time zone NOT NULL,
  "approved_by" text,
  "approved_at" timestamp with time zone,
  "password_hash" text,
  "session_version" integer DEFAULT 1 NOT NULL,
  "link_token_hash" text,
  "link_expires_at" timestamp with time zone,
  "activated_at" timestamp with time zone,
  "ended_by" text,
  "ended_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "staff_accounts_role_check" CHECK ("role" IN ('compliance', 'operations')),
  CONSTRAINT "staff_accounts_status_check" CHECK ("status" IN ('requested', 'invited', 'active', 'declined', 'removed')),
  CONSTRAINT "staff_accounts_email_check" CHECK ("email" = lower(btrim("email")) AND length("email") BETWEEN 3 AND 254),
  CONSTRAINT "staff_accounts_two_people_check" CHECK ("approved_by" IS NULL OR "approved_by" <> "requested_by"),
  CONSTRAINT "staff_accounts_approved_check" CHECK ("status" NOT IN ('invited', 'active') OR "approved_by" IS NOT NULL OR "by_shared_login"),
  CONSTRAINT "staff_accounts_password_check" CHECK (("status" = 'active') = ("password_hash" IS NOT NULL)),
  CONSTRAINT "staff_accounts_link_check" CHECK (("link_token_hash" IS NULL) = ("link_expires_at" IS NULL) AND ("link_token_hash" IS NULL OR "status" IN ('invited', 'active')))
);
--> statement-breakpoint
-- One login for one address at a time. A removed or declined one stays as a record.
CREATE UNIQUE INDEX IF NOT EXISTS "staff_accounts_email_unique" ON "staff_accounts" ("email") WHERE "status" IN ('requested', 'invited', 'active');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "staff_accounts_link_unique" ON "staff_accounts" ("link_token_hash") WHERE "link_token_hash" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "staff_events" (
  "id" text PRIMARY KEY NOT NULL,
  "seq" bigserial NOT NULL,
  "actor" text NOT NULL,
  "action" text NOT NULL,
  "staff_id" text REFERENCES "staff_accounts" ("id"),
  "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  CONSTRAINT "staff_events_action_check" CHECK ("action" IN ('asked', 'added', 'approved', 'declined', 'link_sent', 'password_set', 'removed', 'setup_finished', 'shared_login_used'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_events_action_idx" ON "staff_events" ("action", "seq");
