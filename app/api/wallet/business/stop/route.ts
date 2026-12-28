import { NextResponse } from 'next/server';

import { askToLift, askToStop, stopView } from '@/lib/server/account-stop';
import { readJsonBody } from '@/lib/server/http';
import { orgWalletMembers } from '@/lib/server/wallet-deps';
import { asResponse, limitWalletReads, limitWalletRequests, NO_STORE, requireOwner, walletRoute, type WalletRoute } from '@/lib/server/wallet-route';
import { listSigningRequests } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

async function read(route: WalletRoute) {
  const account = await route.ctx.readAccount().catch(() => null);
  if (!account) return null;
  const { candidates } = await orgWalletMembers(route.db, route.orgId, account);
  return { account, me: candidates.find((c) => c.userId === route.authority.userId) };
}
const unreadable = () => NextResponse.json({ error: 'The business account could not be read from Sui just now. Try again.' }, { status: 502, headers: NO_STORE });

/** Whether the business account is stopped, and what this person can do about it. */
export async function GET(request: Request) {
  const gate = await walletRoute(request);
  if (gate.response) return gate.response;
  const route = gate.route;
  const limited = await limitWalletReads(route.authority.userId);
  if (limited) return limited;
  const now = await read(route);
  if (!now) return unreadable();
  const waiting = (await listSigningRequests(route.db, route.orgId, ['collecting'])).find((r) => r.purpose === 'unfreeze_account' && r.expiresAt.getTime() > Date.now());
  return NextResponse.json({ ...stopView(now.account, now.me, route.authority.role === 'OWNER'), owner: route.authority.role === 'OWNER', liftRequestId: waiting?.id ?? null }, { headers: NO_STORE });
}

/** { change: 'stop' | 'lift' }: an owner asks. A stop is signed by them alone; lifting it, by the wallet's signers. */
export async function POST(request: Request) {
  const gate = await walletRoute(request);
  if (gate.response) return gate.response;
  const route = gate.route;
  const { change } = await readJsonBody(request);
  if (change !== 'stop' && change !== 'lift') return NextResponse.json({ error: 'Unknown change.' }, { status: 400, headers: NO_STORE });
  const notOwner = requireOwner(route, change === 'stop' ? 'stop the business account' : 'lift the stop');
  if (notOwner) return notOwner;
  const limited = await limitWalletRequests(route);
  if (limited) return limited;
  const now = await read(route);
  if (!now) return unreadable();
  const input = { orgId: route.orgId, userId: route.authority.userId, ...now };
  const result = change === 'stop' ? await askToStop(route.ctx, input) : await askToLift(route.ctx, route.db, input);
  return asResponse(result, result.ok ? { request: result.request } : undefined);
}
