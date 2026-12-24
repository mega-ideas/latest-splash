import { readJsonBody } from '@/lib/server/http';
import { attachCctpBurn, cctpTopUpStatus, CctpInboundUnavailable, inboundIrisFromEnv } from '@/lib/server/funding-cctp';
import { fundingResponse, fundingRoute, limitFunding, requireFundingChannel } from '@/lib/server/wallet-funding-route';
import { refusal, requireFundsAccess } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * A CCTP V2 top-up of this business, for someone with Add funds.
 *
 * GET   where it stands: awaiting_burn, attesting, ready_to_mint (with the
 *       Sui transaction that mints it), arrived, or mismatch with the reason.
 * POST  `{ txHash }`: the burn's transaction hash on the source chain.
 *
 * Neither moves money. The mint pays only the wallet written in the burn,
 * and the top-up arrives when its deposit is read from Sui.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const noAccess = await requireFundsAccess(f.route, 'add_funds', 'see a top-up');
  if (noAccess) return noAccess;
  const { id } = await params;
  let iris;
  try {
    iris = inboundIrisFromEnv(f.deps.network, f.deps.env);
  } catch (error) {
    if (error instanceof CctpInboundUnavailable) return refusal(503, error.message, error.code);
    throw error;
  }
  return fundingResponse(await cctpTopUpStatus({ db: f.deps.db, orgId: f.deps.orgId, network: f.deps.network, now: f.deps.now, iris }, id));
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const noAccess = await requireFundsAccess(f.route, 'add_funds', 'add funds');
  if (noAccess) return noAccess;
  const limited = await limitFunding(f);
  if (limited) return limited;
  const locked = await requireFundingChannel(f, 'cctp');
  if (locked) return locked;
  const body = (await readJsonBody(request)) as { txHash?: unknown } | null;
  const { id } = await params;
  return fundingResponse(await attachCctpBurn({ db: f.deps.db, orgId: f.deps.orgId, network: f.deps.network, now: f.deps.now }, { intentId: id, txHash: String(body?.txHash ?? '') }));
}
