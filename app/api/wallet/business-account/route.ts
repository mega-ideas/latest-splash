import { NextResponse } from 'next/server';

import { accountOpeningView, openBusinessAccount } from '@/lib/server/business-account-opening';
import { liveAccountOpening } from '@/lib/server/business-account-deps';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/server/rate-limit';
import { asResponse, limitWalletReads, NO_STORE, walletSession } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

const SERVER_FAULT = 'Something went wrong on our side. Nothing was changed. Try again.';

/**
 * The business's account on Sui, before it has a wallet (v2 §4.1, step zero;
 * lib/server/business-account-opening.ts).
 *
 * GET   where opening it stands for the signed-in person: none, opening (a
 *       request waits for the founder's passkey), pending_verify, ready; who
 *       opens it; and the business check's words when it is not complete.
 * POST  the founder opens it: the server builds `submit_application` with the
 *       founder's passkey address as the account's owner and Splash paying
 *       the network fee, and answers the request to sign. Nothing moves and
 *       Splash holds no key; only the founder's passkey can sign it.
 *
 * The org and the person come from the session; nothing is read from the request.
 */
export async function GET(request: Request) {
  const gate = await walletSession(request);
  if (gate.response) return gate.response;
  const { orgId, authority } = gate.session;
  const limited = await limitWalletReads(authority.userId);
  if (limited) return limited;
  const live = await liveAccountOpening();
  if (!live.ok) return NextResponse.json({ error: 'Opening a business account is not switched on here yet.' }, { status: 503, headers: NO_STORE });
  const view = await accountOpeningView(live.deps, { orgId, userId: authority.userId, role: authority.role });
  return NextResponse.json(view, { headers: NO_STORE });
}

export async function POST(request: Request) {
  const gate = await walletSession(request);
  if (gate.response) return gate.response;
  const { orgId, authority } = gate.session;
  if (authority.role !== 'OWNER') return NextResponse.json({ error: 'Only an owner can open the business account.' }, { status: 403, headers: NO_STORE });
  const message = 'Too many wallet requests. Try again shortly.';
  const limited =
    (await enforceRateLimit({ rule: RATE_LIMITS.walletRequestUser, key: authority.userId, message })) ??
    (await enforceRateLimit({ rule: RATE_LIMITS.walletRequestOrg, key: orgId, message }));
  if (limited) return limited;
  const live = await liveAccountOpening();
  if (!live.ok) {
    console.warn(`[account-opening] org ${orgId}: ${live.error}`);
    return NextResponse.json({ error: 'Opening a business account is not switched on here yet. Nothing was changed.' }, { status: 503, headers: NO_STORE });
  }
  try {
    return asResponse(await openBusinessAccount(live.deps, { orgId, userId: authority.userId, role: authority.role }));
  } catch (error) {
    // A fault of ours (the database, the chain read): the reason is the operator's, the owner gets the sentence.
    console.error(`[account-opening] org ${orgId}: opening failed: ${error instanceof Error ? error.message.replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, '[address]') : 'failed'}`);
    return NextResponse.json({ error: SERVER_FAULT, code: 'server_error' }, { status: 500, headers: NO_STORE });
  }
}
