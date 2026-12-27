import { refuseUnlessCompanyApproved } from '@/lib/server/company-gate';
import { readJsonBody } from '@/lib/server/http';
import { passkeyAnswerFrom } from '@/lib/server/passkey-confirm';
import { allowMoneyOut, stopMoneyOut } from '@/lib/server/saved-wallets';
import { savedWalletDepsFor } from '@/lib/server/transfer-out-deps';
import { fundingResponse, fundingRoute, limitFunding, requireFundingOwner } from '@/lib/server/wallet-funding-route';

export const dynamic = 'force-dynamic';

/**
 * Money out to a saved wallet (0106).
 *
 * POST    an owner allows it, with their passkey (428 with what to sign
 *         first). Where the business has more than one owner the first press
 *         asks and a different owner approves. It starts 24 hours later.
 * DELETE  any owner stops it, at once: during the 24 hours or after. No
 *         passkey, because it only makes things tighter.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const owner = requireFundingOwner(f, 'allow money out to a saved wallet');
  if (owner) return owner;
  const limited = await limitFunding(f);
  if (limited) return limited;
  const unchecked = await refuseUnlessCompanyApproved(f.route.orgId);
  if (unchecked) return unchecked;
  const { id } = await params;
  const { orgId, ctx, db, authority } = f.route;
  return fundingResponse(await allowMoneyOut(savedWalletDepsFor({ orgId, ctx, db }), { userId: authority.userId, sourceId: id, answer: passkeyAnswerFrom(await readJsonBody(request)) }));
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const owner = requireFundingOwner(f, 'stop money out to a saved wallet');
  if (owner) return owner;
  const limited = await limitFunding(f);
  if (limited) return limited;
  const { id } = await params;
  const { orgId, ctx, db, authority } = f.route;
  return fundingResponse(await stopMoneyOut(savedWalletDepsFor({ orgId, ctx, db }), { userId: authority.userId, sourceId: id }));
}
