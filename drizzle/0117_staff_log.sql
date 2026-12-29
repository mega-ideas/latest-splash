-- Who changed what in the staff console, and who is signed in to it now (Sky, 29 Dec 2026).
--
--   staff_events   Was for who is staff and for company decisions. Now every change a staff member makes is written here, so the
--                  list of allowed actions moves to lib/staff/log.ts and the database keeps only their shape. A new action that
--                  the list here did not know would otherwise lose its line. Nobody changes or deletes a line: the database
--                  refuses it, as it does for the other records.
--   staff_here     One row per staff login: when its console last said it was open, and on which page. Not a record. It is
--                  overwritten all the time and removed when the person signs out.
ALTER TABLE "staff_events" DROP CONSTRAINT IF EXISTS "staff_events_action_check";
--> statement-breakpoint
ALTER TABLE "staff_events" ADD CONSTRAINT "staff_events_action_check" CHECK ("action" ~ '^[a-z][a-z_]{2,39}$');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_events_actor_idx" ON "staff_events" ("actor", "seq");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "staff_events_stay"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the staff log is only added to';
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "staff_events_stay" ON "staff_events";
--> statement-breakpoint
CREATE TRIGGER "staff_events_stay" BEFORE UPDATE OR DELETE ON "staff_events" FOR EACH ROW EXECUTE FUNCTION "staff_events_stay"();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "staff_here" (
  "actor" text PRIMARY KEY NOT NULL,
  "page" text NOT NULL,
  "seen_at" timestamp with time zone NOT NULL,
  CONSTRAINT "staff_here_page_check" CHECK (length("page") BETWEEN 1 AND 60)
);
