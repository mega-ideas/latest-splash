/**
 * Whether one of this person's businesses has a wallet that holds a key of
 * theirs other than `publicKey` (any key of theirs, when it is null).
 *
 * Asked before a passkey is set up or removed on the Security page. Without it,
 * whoever got into somebody's e-mail could put their own passkey in the place of
 * the owner's here, and wait for the others to press "Change who signs".
 */
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import { eq } from 'drizzle-orm';

import { memberships } from '../db/schema.ts';
import { walletSignerKeys } from './approval-wait.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export async function walletSignsWithOther(db: DrizzleDb, userId: string, publicKey: string | null): Promise<boolean> {
  const orgs = await db.select({ orgId: memberships.orgId }).from(memberships).where(eq(memberships.userId, userId));
  for (const { orgId } of orgs) {
    const keys = (await walletSignerKeys(db, orgId))?.get(userId);
    // A wallet stores each key with its scheme byte in front; the passkey page sends the 33 bytes alone.
    if (keys && [...keys].some((k) => toBase64(fromBase64(k).slice(1)) !== publicKey)) return true;
  }
  return false;
}
