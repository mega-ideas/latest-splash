/**
 * The wallet watcher's schedule (lib/server/wallet-watch.ts holds the rule): matches everything each business wallet signed
 * with what its owners approved on Splashz. Every fifteen minutes; each run
 * starts an hour before the last finished one, and one with too much to read is an error, never a clean look.
 *
 * Fails closed: without CRON_SECRET nobody is authorised. When any business could not be read it answers 502, so the
 * scheduler's own failure alerting sees a watcher that is not watching.
 */
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { graphqlOperatorReader } from '@/lib/server/operator-outflow-monitor';
import { liveWalletContext } from '@/lib/server/wallet-deps';
import { runWalletWatch, type WalletRead } from '@/lib/server/wallet-watch';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  const provided = Buffer.from(token);
  const expected = Buffer.from(secret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/** The wallet the business's own account names now. One without an account or a wallet yet is passed over. */
async function readWallet(orgId: string): Promise<WalletRead> {
  const live = await liveWalletContext(orgId);
  if (!live.ok) return { ok: false, skip: live.status === 409, error: live.error };
  const { wallet } = await live.ctx.readAccount();
  return wallet ? { ok: true, wallet } : { ok: false, skip: true, error: 'no wallet yet' };
}

async function handle(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ success: false, error: 'unauthorized' }, { status: 401 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ success: false, error: 'DATABASE_URL is not configured' }, { status: 502 });
  const { getDb } = await import('@/lib/db/client');
  const result = await runWalletWatch({ db: getDb() as never, readWallet, readSends: graphqlOperatorReader(fetch, undefined, { maxPages: 12, whole: true }) });
  if (!result.ok) {
    console.error('[cron/wallet-watch] the watcher did not run:', result.reason);
    return NextResponse.json({ success: false, error: result.reason }, { status: 502 });
  }
  if (result.errors.length > 0) return NextResponse.json({ ...result, success: false, error: `${result.errors.length} business(es) could not be watched` }, { status: 502 });
  return NextResponse.json({ ...result, success: true });
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
