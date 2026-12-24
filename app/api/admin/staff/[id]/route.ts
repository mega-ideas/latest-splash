import { NextResponse } from 'next/server';

import { getAdminSession } from '@/lib/server/admin-auth';
import { readJsonBody } from '@/lib/server/http';
import { sendOperatorAlert } from '@/lib/server/operator-alerts';
import { decideStaff, newStaffLink, removeStaff, type StaffLink } from '@/lib/server/staff-accounts';
import { sendStaffLink } from '@/lib/server/staff-link-email';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

const WHAT = { approve: 'approved', decline: 'declined', send_link: 'link_sent', remove: 'removed' } as const;

/**
 * PATCH { action: 'approve' | 'decline' | 'send_link' | 'remove' }
 *
 * The person who asked cannot approve, and nobody removes themselves
 * (lib/server/staff-accounts.ts). The answer never carries a link.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Staff authentication required' }, { status: 401 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ error: 'DATABASE_URL is not set' }, { status: 503 });
  const { id } = await params;
  const { action } = (await readJsonBody(request)) as { action?: unknown };
  const { getDb } = await import('@/lib/db/client');
  const db = getDb() as unknown as DrizzleDb;

  let link: StaffLink | null = null;
  if (action === 'approve' || action === 'decline') {
    const result = await decideStaff(db, { by: session, id, approve: action === 'approve' });
    if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: result.status });
    link = result.link;
  } else if (action === 'send_link') {
    const result = await newStaffLink(db, { by: session, id });
    if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: result.status });
    link = result.link;
  } else if (action === 'remove') {
    const result = await removeStaff(db, { by: session, id });
    if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: result.status });
  } else {
    return NextResponse.json({ error: 'Choose approve, decline, send_link or remove.', code: 'bad_action' }, { status: 400 });
  }
  await sendOperatorAlert({ kind: 'staff_access_changed', severity: 'warning', what: WHAT[action], staffId: id, by: session.id });
  return NextResponse.json({ done: action, sent: link ? await sendStaffLink(link) : null });
}
