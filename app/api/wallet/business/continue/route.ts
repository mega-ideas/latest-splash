import { NextResponse } from 'next/server';

import { resumeWalletSteps, stalledStepOf } from '@/lib/server/wallet-continue';
import { asResponse, limitWalletRequests, NO_STORE, requireOwner, walletRoute } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * Continue setup (20 Dec 2026): when a wallet step executed and the step that
 * follows it was never opened, the Wallet page offers an owner to open it.
 *
 * GET   whether the org's last executed wallet step is missing its next step
 *       (any member of the business may read it).
 * POST  an owner opens that next step again (lib/server/wallet-continue.ts).
 *       It is built from what the server stored on the executed step, never
 *       from the request; the owners still sign it with their passkeys, and
 *       a request already waiting is never opened twice.
 *
 * The business is the session's (walletRoute); nothing is read from the request.
 */
export async function GET(request: Request) {
  const gate = await walletRoute(request);
  if (gate.response) return gate.response;
  const { db, orgId } = gate.route;
  const stalled = await stalledStepOf(db, orgId);
  return NextResponse.json({ stalled: stalled ? { purpose: stalled.purpose, next: stalled.next } : null }, { headers: NO_STORE });
}

export async function POST(request: Request) {
  const gate = await walletRoute(request);
  if (gate.response) return gate.response;
  const route = gate.route;
  const notOwner = requireOwner(route, 'continue the wallet setup');
  if (notOwner) return notOwner;
  const limited = await limitWalletRequests(route);
  if (limited) return limited;
  const result = await resumeWalletSteps(route.ctx, route.db, route.orgId);
  return asResponse(result, result.ok ? { request: result.request } : undefined);
}
