import { requestReceivingKey } from '@/lib/server/funding-receiving-keys';
import { fundingResponse, fundingRoute, limitFunding, requireFundingChannel, requireFundingOwner } from '@/lib/server/wallet-funding-route';

export const dynamic = 'force-dynamic';

/**
 * POST  an owner asks for their own passkey to be added to the business's
 *       receiving account. Nothing reaches NEAR Intents until an owner whose
 *       passkey is already on the account approves it (keys/:id).
 */
export async function POST(request: Request) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const owner = requireFundingOwner(f, 'have a passkey on the receiving account');
  if (owner) return owner;
  const limited = await limitFunding(f);
  if (limited) return limited;
  const locked = await requireFundingChannel(f, 'swap');
  if (locked) return locked;
  return fundingResponse(await requestReceivingKey(f.deps, f.route.authority.userId), 201);
}
