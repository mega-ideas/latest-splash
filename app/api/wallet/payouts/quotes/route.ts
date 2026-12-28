import { previewBscPayout } from '@/lib/server/bsc-payouts';
import { bscPayoutDepsFor } from '@/lib/server/bsc-payouts-deps';
import { refuseUnlessCompanyApproved } from '@/lib/server/company-gate';
import { readJsonBody } from '@/lib/server/http';
import { quotePartnerPayout } from '@/lib/server/partner-payouts';
import { limitWalletRequests, requireWithdrawalRequester } from '@/lib/server/wallet-route';
import { withdrawalResponse, withdrawalRoute } from '@/lib/server/withdrawals-deps';
import { refuseOutsideLaunchScope } from '@/lib/server/launch-scope';

export const dynamic = 'force-dynamic';

/**
 * POST { beneficiaryId, amountMinor }: a quote for a supplier payout, only
 * once the wallet holds the USDC and Splash's fee. The partner's rate and
 * each of its own fee lines, Splash's bank-payout fee (`maxFeeMinor`, to be
 * sent back as shown) and when the rate lapses. Nothing is stored.
 *
 * POST { destination: { type: 'near_intents_bsc', recipientId, token }, amountMinor }:
 * a price for paying a saved supplier on BNB Chain (USDT or USDC) through NEAR
 * Intents, after a fresh screening of the supplier: amount in, amount out,
 * the least amount out, Splash's WALLET fee, the rate and Splash's deadline.
 * A price only: nothing is made at the route and nothing is stored.
 */
export async function POST(request: Request) {
  const gate = await withdrawalRoute(request);
  if (gate.response) return gate.response;
  const asker = requireWithdrawalRequester(gate.route);
  if (asker) return asker;
  const unchecked = await refuseUnlessCompanyApproved(gate.route.orgId);
  if (unchecked) return unchecked;
  const closed = refuseOutsideLaunchScope();
  if (closed) return closed;
  const limited = await limitWalletRequests(gate.route);
  if (limited) return limited;
  const body = await readJsonBody(request);
  const destination = body.destination && typeof body.destination === 'object' ? (body.destination as Record<string, unknown>) : null;
  if (destination?.type === 'near_intents_bsc') {
    const deps = await bscPayoutDepsFor(gate.route);
    return withdrawalResponse(await previewBscPayout(deps, gate.route.authority.userId, { recipientId: destination.recipientId, token: destination.token, amountMinor: body.amountMinor }));
  }
  return withdrawalResponse(await quotePartnerPayout(gate.deps, { beneficiaryId: body.beneficiaryId, amountMinor: body.amountMinor }));
}
