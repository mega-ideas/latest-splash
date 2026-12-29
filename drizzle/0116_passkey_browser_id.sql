-- The browser's own id for a passkey, so a person is asked for exactly that one (Sky, 29 Dec 2026).
--
-- Their phone used to list every passkey it had for the site, and the wrong one was refused. The id is public and opens
-- nothing. Empty for a passkey saved before this: those are asked for the way they were (lib/auth/passkey-id.ts).
ALTER TABLE "passkey_credentials" ADD COLUMN IF NOT EXISTS "browser_id" text;
