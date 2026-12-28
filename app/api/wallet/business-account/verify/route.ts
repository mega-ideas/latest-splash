import { NextResponse } from 'next/server';

import { verifyOpenedAccount } from '@/lib/server/business-account-opening';
import { liveAccountOpening } from '@/lib/server/business-account-deps';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/server/rate-limit';
import { asResponse, NO_STORE, walletSession } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * Try again: Splash marks the business's open account verified on Sui
 * (`verify_business`, with Splash's AdminCap). An owner may ask; it is
 * idempotent (an account already verified sends nothing), it runs only while
 * the business check is complete, and it changes nothing about the check
 * itself. The org comes from the session.
 */
export async function POST(request: Request) {
  const gate = await walletSession(request);
  if (gate.response) return gate.response;
  const { orgId, authority } = gate.session;
  if (authority.role !== 'OWNER') return NextResponse.json({ error: 'Only an owner can ask Splashz to verify the business account.' }, { status: 403, headers: NO_STORE });
  const message = 'Too many wallet requests. Try again shortly.';
  const limited =
    (await enforceRateLimit({ rule: RATE_LIMITS.walletRequestUser, key: authority.userId, message })) ??
    (await enforceRateLimit({ rule: RATE_LIMITS.walletRequestOrg, key: orgId, message }));
  if (limited) return limited;
  const live = await liveAccountOpening();
  if (!live.ok) {
    console.warn(`[account-opening] org ${orgId}: ${live.error}`);
    return NextResponse.json({ error: 'Your account is open on Sui. Splashz still has to mark it verified; try again shortly.' }, { status: 503, headers: NO_STORE });
  }
  try {
    return asResponse(await verifyOpenedAccount(live.deps, { orgId }));
  } catch (error) {
    console.error(`[account-opening] org ${orgId}: verify retry failed: ${error instanceof Error ? error.message.replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, '[address]') : 'failed'}`);
    return NextResponse.json({ error: 'Something went wrong on our side. Nothing was changed. Try again.', code: 'server_error' }, { status: 500, headers: NO_STORE });
  }
}
