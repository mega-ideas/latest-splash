import { NextResponse } from 'next/server';

import { NO_STORE, walletSigningRoute } from '@/lib/server/wallet-route';
import { signingInbox } from '@/lib/server/wallet-signing';

export const dynamic = 'force-dynamic';

/**
 * The in-app inbox: wallet transactions waiting on the signed-in person's
 * signature, in their own org, each with its exact bytes, digest and what
 * the bytes do (decoded on the server from the bytes, never from client
 * state).
 */
export async function GET(request: Request) {
  const gate = await walletSigningRoute(request);
  if (gate.response) return gate.response;
  const { orgId, authority, signing } = gate.route;
  const requests = await signingInbox(signing, { orgId, userId: authority.userId });
  return NextResponse.json({ requests }, { headers: NO_STORE });
}
