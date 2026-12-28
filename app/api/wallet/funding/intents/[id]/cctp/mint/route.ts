import { CctpInboundUnavailable, inboundIrisFromEnv } from '@/lib/server/funding-cctp';
import { mintRelayerFromEnv, relayCctpMint } from '@/lib/server/funding-cctp-relay';
import { recordDeposit } from '@/lib/server/wallet-funding';
import { fundingResponse, fundingRoute, limitFunding, requireFundingChannel } from '@/lib/server/wallet-funding-route';
import { refusal, requireFundsAccess } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * POST  Splash sends the mint of a CCTP top-up Circle has confirmed, and pays
 *       its gas. Nothing is taken from the request but the top-up's id. The
 *       mint pays only the wallet written in the burn; the arrival is then
 *       read from Sui and recorded as a deposit, screened like any other.
 */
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
  const { id } = await params;

  let iris;
  try {
    iris = inboundIrisFromEnv(f.deps.network, f.deps.env);
  } catch (error) {
    if (error instanceof CctpInboundUnavailable) return refusal(503, error.message, error.code);
    throw error;
  }
  const made = await mintRelayerFromEnv(f.deps.env);
  if (!made.ok) return refusal(503, 'Splashz cannot send this step right now. Your money is safe: it arrives as soon as the step is sent.', 'relayer_unavailable');

  const sent = await relayCctpMint({ db: f.deps.db, orgId: f.deps.orgId, network: f.deps.network, now: f.deps.now, iris, relayer: made.relayer }, id);
  if (!sent.ok) return fundingResponse(sent);
  // The chain is the record: read what the mint delivered and screen it.
  const recorded = await recordDeposit(f.deps, { digest: sent.digest, intentId: id });
  return fundingResponse({ ok: true, digest: sent.digest, mintsMinor: sent.mintsMinor, recorded: recorded.ok, deposits: recorded.ok ? recorded.deposits : [] }, 201);
}
