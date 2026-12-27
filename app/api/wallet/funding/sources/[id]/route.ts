import { readJsonBody } from '@/lib/server/http';
import { passkeyAnswerFrom } from '@/lib/server/passkey-confirm';
import { removeSavedWallet } from '@/lib/server/saved-wallets';
import { savedWalletDepsFor } from '@/lib/server/transfer-out-deps';
import { fundingResponse, fundingRoute, limitFunding, requireFundingOwner } from '@/lib/server/wallet-funding-route';

export const dynamic = 'force-dynamic';

/**
 * DELETE  an owner removes a funding source, at once. Later deposits from it
 *         are held. A saved wallet takes the owner's passkey (428 with what to
 *         sign first), and withdrawals to it that still wait for signatures
 *         are cancelled.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const owner = requireFundingOwner(gate.funding, 'remove a funding source');
  if (owner) return owner;
  const limited = await limitFunding(gate.funding);
  if (limited) return limited;
  const { id } = await params;
  const { orgId, ctx, db, authority } = gate.funding.route;
  return fundingResponse(await removeSavedWallet(savedWalletDepsFor({ orgId, ctx, db }), { userId: authority.userId, sourceId: id, answer: passkeyAnswerFrom(await readJsonBody(request)) }));
}
