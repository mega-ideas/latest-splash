-- Treasury acknowledgements (20 Dec 2026). A swap into Tokenized T-bills is
-- refused unless the person ticked every risk statement against the current
-- version (lib/payments/treasury-acknowledgements.ts). The order keeps what
-- was ticked: { version, ids, by, at }. Null on redemptions and on orders
-- made before this rule.
ALTER TABLE "treasury_wallet_orders" ADD COLUMN IF NOT EXISTS "acknowledgements" jsonb;
