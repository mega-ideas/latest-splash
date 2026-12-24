import { NextResponse } from 'next/server';

import { readJsonBody } from '@/lib/server/http';
import { setStaffPassword } from '@/lib/server/staff-accounts';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

/**
 * POST { token, password }: set a password with the link from the email. No
 * session: the link is the proof. It works once, and signs nobody in, so the
 * person signs in next with the password they just chose.
 */
export async function POST(request: Request) {
  if (!process.env.DATABASE_URL) return NextResponse.json({ error: 'DATABASE_URL is not set' }, { status: 503 });
  const body = await readJsonBody(request);
  const { getDb } = await import('@/lib/db/client');
  const result = await setStaffPassword(getDb() as unknown as DrizzleDb, { token: body.token, password: typeof body.password === 'string' ? body.password : '' });
  if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: result.status });
  return NextResponse.json({ email: result.email });
}
