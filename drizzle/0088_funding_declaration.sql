-- Where a top-up's money is from, as the business declared it (19 Dec 2026, Sky:
-- every top-up carries a source-of-funds declaration).
--
-- One nullable column on funding_intents: { sourceOfFunds, note, ownFunds, statement,
-- declaredBy, declaredAt }. Null on top-ups made before this, and on a top-up a
-- caller made without one (the route refuses that; the column does not, so old
-- rows stay valid). It is written once, when the top-up is made, and never
-- changed: the statement is what the business said at that moment.
ALTER TABLE "funding_intents" ADD COLUMN "declaration" jsonb;
