import { refuseUnlessCompanyApproved } from '@/lib/server/company-gate';
import { returnDeposit } from '@/lib/server/deposit-returns';
import { readJsonBody } from '@/lib/server/http';
import { transferOutDepsFor } from '@/lib/server/transfer-out-deps';
import { fundingResponse, fundingRoute, limitFunding, requireFundingOwner } from '@/lib/server/wallet-funding-route';

export const dynamic = 'force-dynamic';

/**
 * POST { notAnExchange: true }  an owner sends one held deposit back to the
 *      wallet it came from (0106). The address is the one the chain names;
 *      one in the request is ignored. It is screened first, and the owners
 *      sign it like any payment. Pressing it twice makes one request. Money
 *      from a blocked wallet is never sent back.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const owner = requireFundingOwner(f, 'send held money back');
  if (owner) return owner;
  const limited = await limitFunding(f);
  if (limited) return limited;
  const unchecked = await refuseUnlessCompanyApproved(f.route.orgId);
  if (unchecked) return unchecked;
  const { id } = await params;
  const { orgId, ctx, db, authority } = f.route;
  const body = await readJsonBody(request);
  const made = await returnDeposit(transferOutDepsFor({ orgId, ctx, db }), { userId: authority.userId, depositId: id, notAnExchange: body.notAnExchange });
  return fundingResponse(made, made.ok && made.created ? 201 : 200);
}
