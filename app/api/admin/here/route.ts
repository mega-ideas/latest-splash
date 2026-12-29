import { NextResponse } from 'next/server';

import { getAdminSession } from '@/lib/server/admin-auth';
import { readJsonBody } from '@/lib/server/http';
import { sayHere } from '@/lib/server/staff-log';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * { page }: an open console says it is there. The answer is who else is signed in, and the last change on that page. It writes only
 * when this person was last seen, and changes nothing a customer or another staff member has.
 */
export async function POST(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Staff authentication required' }, { status: 401, headers: NO_STORE });
  if (!process.env.DATABASE_URL) return NextResponse.json({ people: [], last: null }, { headers: NO_STORE });
  const body = await readJsonBody(request);
  const { getDb } = await import('@/lib/db/client');
  return NextResponse.json(await sayHere(getDb() as unknown as DrizzleDb, session, body.page), { headers: NO_STORE });
}
