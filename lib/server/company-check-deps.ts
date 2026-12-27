/** The company check wired to this deployment: its database, its key and its mailer. */
import 'server-only';

import type { CheckDeps } from './company-check';
import { companyCheckNotifier } from './company-check-email';
import { kybDocumentKey } from './kyb-crypto';
import type { DrizzleDb } from './wallet-signing-store';

export async function liveCompanyCheck(): Promise<CheckDeps | null> {
  if (!process.env.DATABASE_URL) return null;
  const { getDb } = await import('@/lib/db/client');
  const db = getDb() as unknown as DrizzleDb;
  return { db, key: () => kybDocumentKey(), notify: companyCheckNotifier(db) };
}
