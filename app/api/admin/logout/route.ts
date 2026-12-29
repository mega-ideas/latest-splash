import { NextResponse } from 'next/server';

import { clearAdminSessionCookie, getAdminSession } from '@/lib/server/admin-auth';
import { leaveStaff } from '@/lib/server/staff-log';
import { noteStaff } from '@/lib/server/staff-note';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export async function POST() {
  const session = await getAdminSession();
  // Signed out first: whatever happens to the log, the person who pressed is out.
  await clearAdminSessionCookie();
  if (session && process.env.DATABASE_URL) {
    const { getDb } = await import('@/lib/db/client');
    await leaveStaff(getDb() as unknown as DrizzleDb, session).catch(() => undefined);
    await noteStaff(session, 'signed_out');
  }

  return NextResponse.json({ ok: true });
}
