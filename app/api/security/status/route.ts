import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { relyingPartyId } from '@/lib/auth/passkey';
import { organizations } from '@/lib/db/schema';
import { securityStatus } from '@/lib/security/status';
import { contractKnowsBackupKeys } from '@/lib/server/backup-support';
import { readSecurityFacts } from '@/lib/server/security-status';
import { NO_STORE, teamRoute } from '@/lib/server/team-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * What the security radar shows the signed-in person: what is watched for their business, with the time each was last
 * looked at, and what they can still do to make the account safer. The person and the business come from the session.
 * It reads only.
 */
export async function GET(request: Request) {
  const gate = await teamRoute(request);
  if (gate.response) return gate.response;
  const { db, orgId, authority } = gate.route;
  const owner = authority.role === 'OWNER';
  const [org] = owner ? await db.select({ accountId: organizations.suiBusinessAccountId }).from(organizations).where(eq(organizations.id, orgId)).limit(1) : [];
  const backupKeys = owner && (await contractKnowsBackupKeys(org?.accountId ?? null));
  const facts = await readSecurityFacts(db, { orgId, userId: authority.userId, owner, rpId: relyingPartyId(), backupKeys });
  return NextResponse.json(securityStatus(facts), { headers: NO_STORE });
}
