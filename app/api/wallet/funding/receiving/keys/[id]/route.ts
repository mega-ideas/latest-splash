import { readJsonBody } from '@/lib/server/http';
import { approveReceivingKeyChange, prepareReceivingKeyChange } from '@/lib/server/funding-receiving-keys';
import { fundingResponse, fundingRoute, limitFunding, requireFundingChannel, requireFundingOwner } from '@/lib/server/wallet-funding-route';

export const dynamic = 'force-dynamic';

/**
 * One passkey on the business's receiving account. Owners only.
 *
 * POST { action: 'add' | 'remove' }  Splash writes the change and returns it
 *                                    for this owner's passkey (which must be
 *                                    on the account). The last passkey an
 *                                    owner can use is never removed.
 * POST { action: 'withdraw' }        withdraw a request; nothing is signed.
 * POST { assertion }                 the passkey's approval: checked here,
 *                                    sent to NEAR Intents by Splash's gas
 *                                    account, then confirmed on the contract.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const owner = requireFundingOwner(f, 'change who can move money out of the receiving account');
  if (owner) return owner;
  const limited = await limitFunding(f);
  if (limited) return limited;
  const locked = await requireFundingChannel(f, 'swap');
  if (locked) return locked;
  const { id } = await params;
  const body = await readJsonBody(request);
  const userId = f.route.authority.userId;
  if (body.assertion === undefined || body.assertion === null) return fundingResponse(await prepareReceivingKeyChange(f.deps, userId, id, body.action), 201);
  return fundingResponse(await approveReceivingKeyChange(f.deps, userId, id, body.assertion));
}
