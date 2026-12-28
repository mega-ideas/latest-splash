/**
 * The poll for payouts to suppliers on BNB Chain (BSC build spec 5.1 to 5.4).
 * NEAR Intents' 1Click has no webhook: its status is read here, once per
 * payout per run, for every payout whose Sui payment has gone out. Cross-tenant
 * by design; each row is acted on within its own org:
 *
 *   1. the route reports a delivery: Splash reads the delivery transaction on
 *      BNB Chain itself (chain id 56, receipt success, a Transfer from the
 *      token's own contract to the supplier of at least the quote's least
 *      amount, BSC_CONFIRMATIONS deep). Only then is the payout paid. Not this
 *      payout: under review and alerted. The node down: confirming, read again;
 *   2. the route reports a refund: it counts only once the business's own Sui
 *      wallet shows the USDC credited; until then, delayed and alerted;
 *   3. no delivery by Splash's deadline, or the route reports a failure:
 *      "Delayed, we are checking", and ops are alerted, once for each.
 *
 * Run it every five minutes, after /api/cron/wallet-signing (which runs the
 * owners' transaction and records its digest). Nothing here signs or sends.
 */
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { nearBscPayoutEnabled } from '@/lib/payouts/near-bsc';
import { pollBscPayouts } from '@/lib/server/bsc-payouts';
import { bscPollDeps } from '@/lib/server/bsc-payouts-deps';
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
  // Switched off, nothing new is sent; payouts already sent are still followed to the end.
  const { getDb } = await import('@/lib/db/client');
  const polled = await pollBscPayouts(bscPollDeps(getDb() as unknown as DrizzleDb));
  return NextResponse.json({ success: true, lane: nearBscPayoutEnabled(process.env) ? 'on' : 'off', polled });
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
