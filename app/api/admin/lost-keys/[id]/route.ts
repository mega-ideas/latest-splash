import { NextResponse } from 'next/server';

import { getAdminSession } from '@/lib/server/admin-auth';
import { noteStaff } from '@/lib/server/staff-note';
import { readJsonBody } from '@/lib/server/http';
import { decideLostKeyForStaff } from '@/lib/server/lost-key';
import { tellOwners } from '@/lib/server/owners-notifier';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

/**
 * Who is asking for a new key? Compliance and operations staff only.
 *
 * PATCH { action: 'approve' | 'refuse', method, reason }
 *   approve  you made sure it is the owner. Another owner or the backup key
 *            still has to say yes, and the owners' keys still sign the change
 *   refuse   the request is closed; the old key stays as it was
 *   method, reason   how you made sure, for Splashz's record only
 *
 * It moves no money and touches no key.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Staff authentication required' }, { status: 401 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ error: 'DATABASE_URL is not set' }, { status: 503 });
  const { id } = await params;
  const body = await readJsonBody(request);
  const { getDb } = await import('@/lib/db/client');
  const db = getDb() as unknown as DrizzleDb;
  const result = await decideLostKeyForStaff({ db, now: () => new Date(), tellOwners: (orgId, message) => tellOwners(db, orgId, message) }, { id, staff: { email: session.email, role: session.role }, action: body.action, method: body.method, reason: body.reason });
  if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: result.status });
  await noteStaff(session, result.status === 'approving' ? 'key_checked' : 'key_refused', { orgId: result.orgId, userId: result.userId, ref: id });
  return NextResponse.json({ status: result.status });
}
