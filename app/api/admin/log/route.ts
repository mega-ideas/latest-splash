import { NextResponse } from 'next/server';

import { getAdminSession } from '@/lib/server/admin-auth';
import { partAsked, readStaffLog } from '@/lib/server/staff-log';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/** The staff log, newest first. ?who=staff:<id>&part=lost-codes&before=<seq>. Every staff member reads all of it. */
export async function GET(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Staff authentication required' }, { status: 401, headers: NO_STORE });
  if (!process.env.DATABASE_URL) return NextResponse.json({ error: 'DATABASE_URL is not set' }, { status: 503, headers: NO_STORE });
  const ask = new URL(request.url).searchParams;
  const before = Number(ask.get('before'));
  const { getDb } = await import('@/lib/db/client');
  const page = await readStaffLog(getDb() as unknown as DrizzleDb, {
    actor: ask.get('who')?.slice(0, 80) || null,
    part: partAsked(ask.get('part')),
    before: Number.isSafeInteger(before) && before > 0 ? before : null,
  });
  return NextResponse.json(page, { headers: NO_STORE });
}
