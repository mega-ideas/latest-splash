import { NextResponse } from 'next/server';

import { getAdminSession } from '@/lib/server/admin-auth';
import { noteStaff } from '@/lib/server/staff-note';
import { decideHeldDepositForStaff } from '@/lib/server/deposit-review';
import { readJsonBody } from '@/lib/server/http';
import { fundingDepsForOrg } from '@/lib/server/wallet-funding-deps';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

/**
 * Decide on held money. Compliance and operations staff only.
 *
 * PATCH { action: 'release' | 'refuse', reason, seen }
 *   release  the business may spend it. The payer is screened again first; a
 *            sanctions hit blocks it whatever was asked
 *   refuse   it stays held. It can be released later
 *   reason   why, for Splash's record. Never shown to the business
 *   seen     the holds that were on the screen: if they changed, nothing is decided
 *
 * It moves no money. The decision is a line on the business's trail under the
 * staff member's address.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Staff authentication required' }, { status: 401 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ error: 'DATABASE_URL is not set' }, { status: 503 });
  const { id } = await params;
  const body = await readJsonBody(request);
  const { getDb } = await import('@/lib/db/client');
  const result = await decideHeldDepositForStaff({
    db: getDb() as unknown as DrizzleDb,
    depsFor: fundingDepsForOrg,
    depositId: id,
    staff: { email: session.email, role: session.role },
    action: body.action,
    reason: body.reason,
    seen: body.seen,
  });
  if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: result.status });
  await noteStaff(session, result.status === 'released' ? 'deposit_released' : 'deposit_refused', { orgId: result.orgId, ref: id });
  return NextResponse.json({ status: result.status });
}
