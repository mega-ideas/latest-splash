import { refuseUnlessCompanyApproved } from '@/lib/server/company-gate';
import { readJsonBody } from '@/lib/server/http';
import { createOwnWithdrawal, listOwnWithdrawals } from '@/lib/server/own-wallet-withdrawals';
import { transferOutDepsFor } from '@/lib/server/transfer-out-deps';
import { fundingResponse, fundingRoute, limitFunding } from '@/lib/server/wallet-funding-route';
import { requireFundsAccess } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * Withdrawals to the business's own saved wallets (0106).
 *
 * GET   the withdrawals, newest first, for the owners and the members an
 *       owner let withdraw.
 * POST  { sourceId, amountMinor } with an Idempotency-Key header (or
 *       `clientKey`). The wallet is named by its id: an address in the
 *       request is ignored. The owners are asked to sign, and the server
 *       checks everything again before each signature. The same key again
 *       answers with the withdrawal it already made.
 */
export async function GET(request: Request) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const { route } = gate.funding;
  const noAccess = await requireFundsAccess(route, 'withdraw', 'see withdrawals');
  if (noAccess) return noAccess;
  return fundingResponse({ ok: true, withdrawals: await listOwnWithdrawals({ db: route.db, orgId: route.orgId, now: () => new Date() }) });
}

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
  const made = await createOwnWithdrawal(transferOutDepsFor({ orgId: route.orgId, ctx: route.ctx, db: route.db }), {
    userId: route.authority.userId,
    clientKey: request.headers.get('idempotency-key') ?? body.clientKey,
    sourceId: body.sourceId,
    amountMinor: body.amountMinor,
  });
  return fundingResponse(made, made.ok && made.created ? 201 : 200);
}
