import { receivingProof } from '@/lib/server/funding-receiving';
import { fundingResponse, fundingRoute, limitFunding, requireFundingChannel, requireFundingOwner } from '@/lib/server/wallet-funding-route';

export const dynamic = 'force-dynamic';

/**
 * POST  the message an owner's passkey signs to open the receiving account.
 *       It proves the passkey controls the account and carries no action:
 *       signing it moves nothing and permits nothing. Good for four minutes.
 */
export async function POST(request: Request) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const owner = requireFundingOwner(f, 'open the receiving account');
  if (owner) return owner;
  const limited = await limitFunding(f);
  if (limited) return limited;
  const locked = await requireFundingChannel(f, 'swap');
  if (locked) return locked;
  return fundingResponse(await receivingProof(f.deps, f.route.authority.userId));
}
