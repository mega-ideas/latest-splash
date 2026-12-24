import { NextResponse } from 'next/server';

import { getAdminSession } from '@/lib/server/admin-auth';
import { readJsonBody } from '@/lib/server/http';
import { sendOperatorAlert } from '@/lib/server/operator-alerts';
import { addStaff, staffPage } from '@/lib/server/staff-accounts';
import { sendStaffLink } from '@/lib/server/staff-link-email';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

/** Who has a staff login. Any signed-in staff member may see it: that is how a login nobody expected gets noticed. */
export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Staff authentication required' }, { status: 401 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ error: 'DATABASE_URL is not set' }, { status: 503 });
  const { getDb } = await import('@/lib/db/client');
  return NextResponse.json(await staffPage(getDb() as unknown as DrizzleDb, session));
}

/**
 * POST { name, email, role }: ask for a person to be added. Someone else
 * approves it, except while the shared login sets up the first two. The answer
 * never carries the link: it goes to the new person's address only.
 */
export async function POST(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Staff authentication required' }, { status: 401 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ error: 'DATABASE_URL is not set' }, { status: 503 });
  const body = await readJsonBody(request);
  const { getDb } = await import('@/lib/db/client');
  const result = await addStaff(getDb() as unknown as DrizzleDb, { by: session, name: body.name, email: body.email, role: body.role });
  if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: result.status });
  const link = result.stage === 'link' ? result.link : null;
  await sendOperatorAlert({ kind: 'staff_access_changed', severity: 'warning', what: link ? 'added' : 'asked', staffId: link?.staffId ?? null, by: session.id });
  return NextResponse.json({ stage: result.stage, sent: link ? await sendStaffLink(link) : null });
}
