/**
 * Held money looked at again (lib/server/funding-recheck.ts). Cross-tenant by
 * design; each row is acted on within its own org. It follows NEAR Intents
 * top-ups whose page was closed, and looks again at held deposits whose hold
 * can end without a person. A hold for a person stays held. A held deposit the
 * owners already sent back is marked as sent back, if that was missed.
 *
 * Run it every five minutes. It signs nothing and moves no money. It answers
 * 502 without a database, or when a row could not be worked on (that row is
 * tried again later, and stays held until then).
 */
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { recheckHeldMoneyForStaff } from '@/lib/server/funding-recheck';
import { depositReturnExecuted } from '@/lib/server/transfer-out-deps';
import { fundingDepsForOrg } from '@/lib/server/wallet-funding-deps';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  const provided = Buffer.from(token);
  const expected = Buffer.from(secret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function handle(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ success: false, error: 'unauthorized' }, { status: 401 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ success: false, error: 'DATABASE_URL is not set' }, { status: 502 });
  const { getDb } = await import('@/lib/db/client');
  const db = getDb() as unknown as DrizzleDb;
  // First: money that went back is not held money any more, so it is not looked at again.
  await depositReturnExecuted(db).catch((error) => console.error(`[held-deposits] returns could not be settled: ${error instanceof Error ? error.message : String(error)}`));
  const checked = await recheckHeldMoneyForStaff({ db, depsFor: fundingDepsForOrg, now: () => new Date() });
  if (checked.errors > 0) return NextResponse.json({ success: false, checked, error: `${checked.errors} held deposits or top-ups could not be checked. They stay held and are tried again.` }, { status: 502 });
  return NextResponse.json({ success: true, checked });
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
