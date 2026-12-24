/**
 * Daily: refresh Splash's copy of OFAC's sanctioned addresses
 * (lib/server/sanctions-list.ts). Driven by the scheduler only, with the
 * CRON_SECRET bearer, and closed when it is unset. A bad download changes
 * nothing: the copy stays as it was, and goes stale after 48 hours.
 */
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import type { DrizzleDb } from '@/lib/server/wallet-signing-store';
import { refreshSanctionsList } from '@/lib/server/sanctions-list';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const header = request.headers.get('authorization') ?? '';
  const provided = Buffer.from(header.startsWith('Bearer ') ? header.slice(7) : '');
  const expected = Buffer.from(secret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function handle(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ success: false, error: 'unauthorized' }, { status: 401 });
  try {
    const { getDb } = await import('@/lib/db/client');
    const result = await refreshSanctionsList(getDb() as unknown as DrizzleDb);
    if (!result.ok) {
      console.warn('[cron/sanctions-list] not refreshed:', result.code, result.error);
      return NextResponse.json({ success: false, error: result.error }, { status: 502 });
    }
    return NextResponse.json({ success: true, published_on: result.publishedOn, addresses: result.addresses, replaced: result.replaced });
  } catch (error) {
    console.error('[cron/sanctions-list] refresh failed:', error);
    return NextResponse.json({ success: false, error: 'refresh failed' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
