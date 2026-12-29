import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { companyCheckEvents } from '@/lib/db/schema';
import { verifyOpenedAccount } from '@/lib/server/business-account-opening';
import { liveAccountOpening } from '@/lib/server/business-account-deps';
import { guarded } from '@/lib/server/company-check-route';
import { companyStaffRoute } from '@/lib/server/company-check-staff-route';
import { noteStaff } from '@/lib/server/staff-note';
import { businessesWaiting, finishVerified, governanceIds, prepareVerification, stillWaiting, type VerifyDeps } from '@/lib/server/governance-verify';
import { readJsonBody } from '@/lib/server/http';
import { readBusinessAccount } from '@/lib/server/wallet-deps';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const answer = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

/** The chain, read only: this route holds no key and sends nothing. */
async function chain(db: VerifyDeps['db']): Promise<VerifyDeps> {
  const { suiClient } = await import('@/lib/sui');
  return {
    db,
    readAccount: readBusinessAccount,
    async ownerOf(objectId) {
      const { object } = await suiClient.core.getObject({ objectId });
      return object.owner.$kind === 'AddressOwner' ? object.owner.AddressOwner : null;
    },
    async build(tx) {
      const bytes = await tx.build({ client: suiClient });
      return { bytes: Buffer.from(bytes).toString('base64'), digest: await tx.getDigest({ client: suiClient }) };
    },
  };
}

export async function GET() {
  const { route, response } = await companyStaffRoute();
  if (response) return response;
  return guarded(async () => {
    const ids = governanceIds();
    return answer({ ...(await businessesWaiting(await chain(route.deps.db))), from: ids.ok ? ids.ids.governance : null, problem: ids.ok ? null : ids.error });
  });
}

/** { action: 'prepare', orgIds } makes the transaction to sign; { action: 'check' } finishes what is on the chain. */
export async function POST(request: Request) {
  const { route, response } = await companyStaffRoute();
  if (response) return response;
  return guarded(async () => {
    const body = await readJsonBody(request);
    const deps = await chain(route.deps.db);
    if (body.action === 'prepare') {
      const ids = governanceIds();
      if (!ids.ok) return answer({ error: ids.error }, ids.status);
      const orgIds = Array.isArray(body.orgIds) ? body.orgIds.filter((id): id is string => typeof id === 'string') : [];
      const made = await prepareVerification(deps, ids.ids, orgIds);
      if (!made.ok) return answer({ error: made.error }, made.status);
      const at = new Date();
      await route.deps.db.insert(companyCheckEvents).values(
        made.businesses.map((b) => ({ id: `cce_${randomUUID()}`, orgId: b.orgId, checkId: null, actor: route.staff.id === null ? 'operator:shared-login' : `staff:${route.staff.id}`, action: 'verify_prepared', detail: { by: route.staff.email, note: made.digest }, createdAt: at })),
      );
      await noteStaff(route.staff, 'accounts_prepared', { note: `${made.businesses.length} ${made.businesses.length === 1 ? 'company' : 'companies'}` });
      return answer(made);
    }
    if (body.action === 'check') {
      const live = await liveAccountOpening();
      if (!live.ok) return answer({ error: 'The connection to Sui is not set up on this site, so nothing could be checked.' }, 503);
      const done = await finishVerified(deps, async (orgId) => (await stillWaiting(route.deps.db, orgId)) && (await verifyOpenedAccount(live.deps, { orgId })).ok);
      // Looking and finding nothing new changes nothing.
      if (done.live.length > 0) await noteStaff(route.staff, 'accounts_checked', { note: done.live.join(', ') });
      return answer(done);
    }
    return answer({ error: 'Choose what to do.' }, 400);
  });
}
