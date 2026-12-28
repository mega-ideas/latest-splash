import { NextResponse } from 'next/server';

import { readJsonBody } from '@/lib/server/http';
import { lostKeyDeps } from '@/lib/server/keys-deps';
import { lostKeyPage, reportLostKey } from '@/lib/server/lost-key';
import { asResponse, limitWalletReads, limitWalletRequests, NO_STORE, requireOwner, walletRoute } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * An owner's lost key (lib/server/lost-key.ts).
 *
 * GET   the open requests of the business, and where the reader stands.
 * POST  { reason, note }: the reader's own key is lost. It signs nothing here
 *       from now on, every owner is told, and Splashz staff check who is asking.
 */
export async function GET(request: Request) {
  const gate = await walletRoute(request);
  if (gate.response) return gate.response;
  const { route } = gate;
  const notOwner = requireOwner(route, 'see lost key requests');
  if (notOwner) return notOwner;
  const limited = await limitWalletReads(route.authority.userId);
  if (limited) return limited;
  const page = await lostKeyPage(lostKeyDeps(route), { orgId: route.orgId, userId: route.authority.userId });
  if ('ok' in page) return asResponse(page);
  return NextResponse.json(page, { headers: NO_STORE });
}

export async function POST(request: Request) {
  const gate = await walletRoute(request);
  if (gate.response) return gate.response;
  const { route } = gate;
  const notOwner = requireOwner(route, 'ask for a new key');
  if (notOwner) return notOwner;
  const limited = await limitWalletRequests(route);
  if (limited) return limited;
  const body = await readJsonBody(request);
  return asResponse(await reportLostKey(lostKeyDeps(route), { orgId: route.orgId, userId: route.authority.userId, reason: body.reason, note: body.note }));
}
