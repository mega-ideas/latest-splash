-- Where a company from a country at war is run from (28 Dec 2026). A company
-- registered in Ukraine may apply only when it is run fully from the United
-- Kingdom, and staff check it (lib/compliance/company-check.ts). Adds one column.
ALTER TABLE "company_checks" ADD COLUMN IF NOT EXISTS "run_from" text DEFAULT '' NOT NULL;
