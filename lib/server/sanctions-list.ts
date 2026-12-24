/**
 * Splash's own copy of OFAC's sanctioned addresses (lib/compliance/ofac-sdn.ts),
 * kept in the database and refreshed daily by /api/cron/sanctions-list.
 *
 * The copy counts only while it is fresh: a list not refreshed for
 * SANCTIONS_LIST_MAX_AGE_MS answers nothing, and an unanswered screening holds
 * the money, the same as no screening at all. A stale list never says CLEAR.
 */
import { eq, sql } from 'drizzle-orm';

import { downloadSdnList, OfacListError, parseSdnList, sanctionsKey } from '../compliance/ofac-sdn.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';
import { sanctionedAddresses, sanctionsListRefreshes } from '../db/schema.ts';

export const SANCTIONS_LIST = 'ofac_sdn';
/** Refreshed daily; two missed days and the list stops answering. */
export const SANCTIONS_LIST_MAX_AGE_MS = 48 * 60 * 60 * 1000;

export type SanctionsAnswer = {
  listed: { coin: string; entryUid: string; name: string } | null;
  publishedOn: string;
  refreshedAt: Date;
};

export interface SanctionsLookup {
  /** null: no fresh list, so no answer. */
  check(address: string): Promise<SanctionsAnswer | null>;
}

export function sanctionsListLookup(db: DrizzleDb, now: () => Date = () => new Date()): SanctionsLookup {
  return {
    async check(address) {
      const [state] = await db.select().from(sanctionsListRefreshes).where(eq(sanctionsListRefreshes.list, SANCTIONS_LIST)).limit(1);
      if (!state || now().getTime() - state.refreshedAt.getTime() > SANCTIONS_LIST_MAX_AGE_MS) return null;
      const [hit] = await db.select().from(sanctionedAddresses).where(eq(sanctionedAddresses.key, sanctionsKey(address))).limit(1);
      return {
        listed: hit ? { coin: hit.coin, entryUid: hit.entryUid, name: hit.name } : null,
        publishedOn: state.publishedOn,
        refreshedAt: state.refreshedAt,
      };
    },
  };
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export type RefreshResult =
  | { ok: true; publishedOn: string; addresses: number; replaced: boolean }
  | { ok: false; code: string; error: string };

/**
 * Download OFAC's list and, when it reads as a whole list, replace Splash's
 * copy in one transaction. The same download as last time only marks the copy
 * fresh. A bad download changes nothing (the copy goes stale on its own).
 */
export async function refreshSanctionsList(db: DrizzleDb, opts: { fetcher?: Fetcher; now?: () => Date; download?: typeof downloadSdnList } = {}): Promise<RefreshResult> {
  const now = (opts.now ?? (() => new Date()))();
  let parsed;
  let sha256: string;
  try {
    const got = await (opts.download ?? downloadSdnList)(opts.fetcher);
    sha256 = got.sha256;
    parsed = parseSdnList(got.xml);
  } catch (error) {
    if (error instanceof OfacListError) return { ok: false, code: error.code, error: error.message };
    throw error;
  }
  const [state] = await db.select().from(sanctionsListRefreshes).where(eq(sanctionsListRefreshes.list, SANCTIONS_LIST)).limit(1);
  const same = state?.sha256 === sha256;
  await db.transaction(async (tx) => {
    if (!same) {
      await tx.delete(sanctionedAddresses).where(eq(sanctionedAddresses.list, SANCTIONS_LIST));
      for (let i = 0; i < parsed.addresses.length; i += 500) {
        await tx.insert(sanctionedAddresses).values(parsed.addresses.slice(i, i + 500).map((a) => ({
          key: a.key, address: a.address, coin: a.coin, entryUid: a.entryUid, name: a.name, list: SANCTIONS_LIST, publishedOn: parsed.publishedOn,
        }))).onConflictDoNothing();
      }
    }
    await tx.insert(sanctionsListRefreshes)
      .values({ list: SANCTIONS_LIST, publishedOn: parsed.publishedOn, sha256, addressCount: parsed.addresses.length, refreshedAt: now })
      .onConflictDoUpdate({ target: sanctionsListRefreshes.list, set: { publishedOn: parsed.publishedOn, sha256, addressCount: parsed.addresses.length, refreshedAt: now, updatedAt: sql`now()` } });
  });
  return { ok: true, publishedOn: parsed.publishedOn, addresses: parsed.addresses.length, replaced: !same };
}
