/**
 * The front of every /api/wallet/funding route (v2 §4.3): the wallet route's
 * gate (signed-in customer, org from the SESSION, own membership, the live
 * wallet context for that org only, lib/server/wallet-route.ts), then the
 * funding deps for that org. Nothing here reads an org, an account, a wallet
 * address or an amount that arrived from the request.
 */
import 'server-only';

import { NextResponse } from 'next/server';

import { kybGateEnabled, readOrgKybState } from '@/lib/compliance/org-kyb';
import type { KybLifecycleState } from '@/lib/compliance/kyb-state';
import { fundingChannelAccess } from '@/lib/funding/access';
import type { FundingChannel } from '@/lib/funding/wallet-funding';
import { refuseUnlessCompanyApproved } from '@/lib/server/company-gate';
import { fundingDepsFor } from '@/lib/server/wallet-funding-deps';
import type { FundingDeps } from '@/lib/server/wallet-funding';
import { limitWalletRequests, NO_STORE, walletRoute, type WalletRoute } from '@/lib/server/wallet-route';

export type FundingRoute = { route: WalletRoute; deps: FundingDeps };

export async function fundingRoute(request: Request): Promise<{ funding: FundingRoute; response: null } | { funding: null; response: Response }> {
  const gate = await walletRoute(request);
  if (gate.response) return { funding: null, response: gate.response };
  const route = gate.route;
  return { funding: { route, deps: fundingDepsFor({ orgId: route.orgId, ctx: route.ctx, db: route.db }) }, response: null };
}

/*
 * Adding funds, recording a deposit, looking again and cancelling a top-up ask
 * for the Add funds access an owner granted (`requireFundsAccess`, wallet-route).
 * Anyone can SEND money to the wallet from any wallet; this is about who may
 * use the dashboard's Add funds. A deposit still follows the screening and holds.
 */

/** Funding sources decide where the business's money may come from: owners only. */
export function requireFundingOwner(f: FundingRoute, what: string): Response | null {
  if (f.route.authority.role === 'OWNER') return null;
  return NextResponse.json({ error: `Only an owner can ${what}.`, code: 'owner_only' }, { status: 403, headers: NO_STORE });
}

/**
 * May this business add money this way at its verification level
 * (lib/funding/access.ts)? Nothing is quoted or opened before verification.
 * It follows the money gate (FEATURE_KYB_GATE) like every other money route:
 * with the gate off nothing is locked, except for a business staff paused. A
 * state that cannot be read is treated as not verified.
 */
export async function requireFundingChannel(f: FundingRoute, channel: FundingChannel): Promise<Response | null> {
  if (!kybGateEnabled()) return refuseUnlessCompanyApproved(f.route.orgId);
  let state: KybLifecycleState;
  try {
    state = await readOrgKybState(f.route.orgId);
  } catch {
    state = 'REGISTERED';
  }
  const access = fundingChannelAccess(state, channel);
  if (access.allowed) return null;
  return NextResponse.json({ error: access.reason, code: 'kyb_not_active', kybState: state, channel }, { status: 403, headers: NO_STORE });
}

export async function limitFunding(f: FundingRoute): Promise<Response | null> {
  return limitWalletRequests(f.route);
}

/** A service result as a response: a refusal keeps its extra fields (a changed quote, say). */
export function fundingResponse(result: { ok: boolean } & Record<string, unknown>, okStatus = 200): Response {
  const { ok, status, ...rest } = result as { ok: boolean; status?: number } & Record<string, unknown>;
  if (!ok) return NextResponse.json(rest, { status: typeof status === 'number' ? status : 400, headers: NO_STORE });
  return NextResponse.json(rest, { status: okStatus, headers: NO_STORE });
}
