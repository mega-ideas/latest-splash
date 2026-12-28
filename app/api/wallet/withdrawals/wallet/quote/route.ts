import { refuseUnlessCompanyApproved } from '@/lib/server/company-gate';
import { readJsonBody } from '@/lib/server/http';
import { quoteOwnWithdrawal } from '@/lib/server/own-wallet-withdrawals';
import { transferOutDepsFor } from '@/lib/server/transfer-out-deps';
import { fundingResponse, fundingRoute, limitFunding } from '@/lib/server/wallet-funding-route';
import { requireFundsAccess } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * POST { sourceId, amountMinor }  what a withdrawal to a saved wallet would
 *      send, what arrives and who pays the network fee. Nothing is made.
 */
export async function POST(request: Request) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const { route } = gate.funding;
  const noAccess = await requireFundsAccess(route, 'withdraw', 'withdraw to a saved wallet');
  if (noAccess) return noAccess;
  const limited = await limitFunding(gate.funding);
  if (limited) return limited;
  const unchecked = await refuseUnlessCompanyApproved(route.orgId);
  if (unchecked) return unchecked;
  const body = await readJsonBody(request);
  return fundingResponse(await quoteOwnWithdrawal(transferOutDepsFor({ orgId: route.orgId, ctx: route.ctx, db: route.db }), { sourceId: body.sourceId, amountMinor: body.amountMinor }));
}
