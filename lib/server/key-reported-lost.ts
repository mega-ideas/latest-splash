/**
 * A key somebody told us they lost signs nothing here while the request is open
 * (lib/server/lost-key.ts): whoever has the phone cannot approve with it. The
 * person takes the request back with that same passkey, which shows they have it.
 *
 * Once the new key is made the person signs again, with that one. The lost key
 * itself stays off for good, named by its public half: while the wallet is being
 * changed it is still a member of it, and it may be in the wallet of another of
 * the person's businesses.
 */
import { and, eq, inArray, or } from 'drizzle-orm';
import type { PgDatabase } from 'drizzle-orm/pg-core';

import { lostKeyRequests } from '../db/schema.ts';

export const KEY_REPORTED_LOST = 'you told us this passkey is lost, so it signs nothing. If you found it, take that request back first, in Settings, Security';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function keyReportedLost(db: PgDatabase<any, any, any>, userId: string, /** The key about to sign, as the wallet stores it, where the caller knows it. */ publicKey?: string | null): Promise<boolean> {
  const [open] = await db
    .select({ id: lostKeyRequests.id })
    .from(lostKeyRequests)
    .where(
      and(
        eq(lostKeyRequests.userId, userId),
        or(inArray(lostKeyRequests.status, ['checking', 'approving', 'ready']), publicKey ? and(inArray(lostKeyRequests.status, ['changing', 'done']), eq(lostKeyRequests.oldPublicKey, publicKey)) : undefined),
      ),
    )
    .limit(1);
  return open !== undefined;
}
