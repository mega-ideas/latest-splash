import { quoteMyrcSwap } from '@/lib/server/funding-myrc';
import { readJsonBody } from '@/lib/server/http';
import { fundingResponse, fundingRoute, limitFunding, requireFundingChannel } from '@/lib/server/wallet-funding-route';
import { requireFundsAccess } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * POST { amount, from }
 *
 * What `amount` MYRC in `from`, one of the business's own proven wallets on
 * Arbitrum, changes to in USDC right now, and the swap that wallet would send
 * itself, paid back to the same wallet. The browser builds the allowance, for
 * the exact amount. Off unless FUNDING_MYRC_ENABLED and NEAR Intents, which
 * brings in USDC on Arbitrum, are on. Nothing is stored and nothing is sent.
 */
export async function POST(request: Request) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const noAccess = await requireFundsAccess(f.route, 'add_funds', 'add funds');
  if (noAccess) return noAccess;
  const limited = await limitFunding(f);
  if (limited) return limited;
  const body = await readJsonBody(request);
  // The USDC comes in as a NEAR Intents top-up, so the same channel must be open to this business.
  const locked = await requireFundingChannel(f, 'swap');
  if (locked) return locked;
  return fundingResponse(await quoteMyrcSwap(f.deps, { amount: body.amount, from: body.from }));
}
