import { NextResponse } from 'next/server';

import { getAdminSession } from '@/lib/server/admin-auth';
import { noteStaff } from '@/lib/server/staff-note';
import { decideCodeResetForStaff } from '@/lib/server/code-resets';
import { readJsonBody } from '@/lib/server/http';
import { tellAboutReset } from '@/lib/server/sign-in-finish';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

/**
 * Who is asking for new sign-in codes? Compliance and operations staff only.
 *
 * PATCH { action: 'approve' | 'refuse', method, number, reason }
 *   approve  you made sure it is them, on a call to a number we already had. `number` is what they read from their own
 *            screen; without the right one there is no yes. New codes can be set 24 hours later, by them only
 *   refuse   the request is closed, before or during those 24 hours; the codes stay as they were
 *
 * It turns no codes off, shows none, and touches no key and no money.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Staff authentication required' }, { status: 401 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ error: 'DATABASE_URL is not set' }, { status: 503 });
  const { id } = await params;
  const body = await readJsonBody(request);
  const { getDb } = await import('@/lib/db/client');
  const db = getDb() as unknown as DrizzleDb;
  const result = await decideCodeResetForStaff(db, { id, staff: { email: session.email, role: session.role }, action: body.action, method: body.method, number: body.number, reason: body.reason, now: new Date() });
  if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: result.status });
  await noteStaff(session, result.status === 'waiting' ? 'codes_checked' : 'codes_refused', { orgId: result.news.orgId, userId: result.news.person.userId, ref: id });
  await tellAboutReset(db, result.news);
  return NextResponse.json({ status: result.status });
}
