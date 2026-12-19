import { readJsonBody } from '@/lib/server/http';
import { openReceivingAccount, receivingState } from '@/lib/server/funding-receiving';
import { fundingResponse, fundingRoute, limitFunding, requireFundingChannel, requireFundingOwner } from '@/lib/server/wallet-funding-route';
import { requireFundsAccess } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * This business's receiving account at NEAR Intents: its own account there,
 * opened with one owner's passkey, with permanent addresses on other chains.
 *
 * GET   whether there is one, its addresses, and what it holds (read from
 *       NEAR Intents' contract). For someone with Add funds.
 * POST  an owner opens it: { payload, assertion }, the message from
 *       /receiving/proof and the passkey's answer to it. Splash checks the
 *       signature, the route checks it too, and the addresses are stored.
 *       Calling it again reads the addresses again.
 *
 * Neither moves money. Splash holds no key for the account.
 */
export async function GET(request: Request) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const noAccess = await requireFundsAccess(f.route, 'add_funds', 'see the receiving account');
  if (noAccess) return noAccess;
  return fundingResponse(await receivingState(f.deps, f.route.authority.userId));
}

export async function POST(request: Request) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const owner = requireFundingOwner(f, 'open the receiving account');
  if (owner) return owner;
  const limited = await limitFunding(f);
  if (limited) return limited;
  // Nothing moves before verification, in or out: no address is made for an unverified business.
  const locked = await requireFundingChannel(f, 'swap');
  if (locked) return locked;
  const body = await readJsonBody(request);
  return fundingResponse(await openReceivingAccount(f.deps, f.route.authority.userId, { payload: body.payload, assertion: body.assertion }), 201);
}
