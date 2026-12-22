import { nearTopUpStatus, openNearDeposit } from '@/lib/server/funding-near';
import { settleNearDelivery } from '@/lib/server/funding-near-origin';
import { recordDeposit } from '@/lib/server/wallet-funding';
import { fundingResponse, fundingRoute, limitFunding, requireFundingChannel } from '@/lib/server/wallet-funding-route';
import { refusal, requireFundsAccess } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';


/**
 * A top-up of this business in another coin (USDT on Tron, USDC or USDT on
 * Solana), converted to USDC on Sui by NEAR Intents, for someone with Add funds.
 *
 * GET   where it stands. When the route says it delivered, the Sui
 *       transaction is read and screened here, as any deposit is, and the
 *       origin chain is read for the wallet that paid.
 * POST  ask the route for the deposit address. No body: everything it needs
 *       was fixed when the top-up was made.
 *
 * Neither moves money. The business sends from its own wallet; the route
 * delivers to the business's own Sui wallet.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const noAccess = await requireFundsAccess(f.route, 'add_funds', 'see a top-up');
  if (noAccess) return noAccess;
  if (!f.deps.nearRoute) return refusal(503, 'This route is not set up on this server.', 'route_not_configured');
  const { id } = await params;
  const deps = { db: f.deps.db, orgId: f.deps.orgId, network: f.deps.network, now: f.deps.now, route: f.deps.nearRoute };
  const status = await nearTopUpStatus(deps, id);
  // Delivered, or delivered and still held: the chains are the record. The
  // Sui transaction is read and screened, and the origin chain is read for
  // the wallet that paid. Until that wallet is confirmed the deposit is held.
  if (!status.ok || (status.stage !== 'delivered' && status.stage !== 'checking')) return fundingResponse(status);
  const settled = await settleNearDelivery(f.deps, id, recordDeposit);
  const shown = settled.recorded > 0 ? await nearTopUpStatus(deps, id) : status;
  // The origin chain's node failed even after a retry: nothing is credited, and the business is told the chain is slow.
  const notice = settled.origin?.state === 'pending' && settled.origin.slow ? settled.origin.notice ?? null : null;
  return fundingResponse(shown.ok && notice ? { ...shown, notice } : shown);
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const noAccess = await requireFundsAccess(f.route, 'add_funds', 'add funds');
  if (noAccess) return noAccess;
  const limited = await limitFunding(f);
  if (limited) return limited;
  const locked = await requireFundingChannel(f, 'swap');
  if (locked) return locked;
  if (!f.deps.nearRoute) return refusal(503, 'This route is not set up on this server. No address was made.', 'route_not_configured');
  const { id } = await params;
  return fundingResponse(await openNearDeposit({ db: f.deps.db, orgId: f.deps.orgId, network: f.deps.network, now: f.deps.now, route: f.deps.nearRoute }, id), 201);
}
