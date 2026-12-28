/**
 * A wallet the business saved and proved before the test starts (migration
 * 0106): money may come in only from one of these, so a top-up from a wallet
 * begins with it. How a wallet is saved and proved is tests/saved-wallets.test.mjs.
 */
import { randomUUID } from 'node:crypto';

import { fundingSources } from '../../lib/db/schema.ts';
import { walletIdentity } from '../../lib/funding/wallet-funding.ts';

/** `at` is when it was proven; give a time before the money was sent. */
export async function savedWallet(db, { orgId = 'acme', chain, address, label = 'Our own wallet', at = new Date('2026-09-01T00:00:00.000Z'), id = `fsrc_${randomUUID()}` }) {
  const known = walletIdentity(chain, address);
  const [row] = await db.insert(fundingSources).values({ id, orgId, kind: 'wallet', chain, address: known.address, label, fingerprint: known.fingerprint, status: 'verified', method: 'wallet_signature', verifiedAt: at, createdBy: 'u-owner', createdAt: at, updatedAt: at }).returning();
  return row;
}
