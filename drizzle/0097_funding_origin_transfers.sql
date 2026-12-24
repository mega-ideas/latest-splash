-- One origin transfer credits at most once (BSC build spec 4.2 rule 7;
-- lib/server/wallet-funding-store.ts claimOriginTransfers). A NEAR Intents
-- top-up or a move out of the receiving account claims each transfer on the
-- origin chain that paid it, keyed on the chain, the transaction hash and the
-- transfer within it (the position of its Transfer log in the receipt on an
-- EVM chain and for Tron TRC-20; -1 for the whole transaction where the reader
-- takes one payment per transaction: an EVM chain's own coin, TRX, Solana).
-- A second top-up or move naming the same transfer is refused, whatever the
-- business, and the database says so even if two requests race.
CREATE TABLE IF NOT EXISTS "funding_origin_transfers" (
  "chain" text NOT NULL,
  "tx_hash" text NOT NULL,
  "log_index" integer NOT NULL,
  "org_id" text NOT NULL REFERENCES "organizations"("id"),
  "intent_id" text NOT NULL REFERENCES "funding_intents"("id"),
  "claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("chain", "tx_hash", "log_index")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "funding_origin_transfers_intent_idx" ON "funding_origin_transfers" ("org_id", "intent_id");
