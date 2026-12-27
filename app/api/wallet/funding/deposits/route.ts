import { readJsonBody } from '@/lib/server/http';
import { listDepositsWithReturns } from '@/lib/server/deposit-returns';
import { recordDeposit, syncWalletDeposits, type FundingDeps } from '@/lib/server/wallet-funding';
import { fundingResponse, fundingRoute, limitFunding } from '@/lib/server/wallet-funding-route';
import { refusal, requireFundsAccess } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/** How long the list waits for the chain. The read goes on; the next look shows what it found. */
const WATCH_MS = 4_000;

/**
 * Money nobody reported, from a wallet nobody saved, is found here too, so the
 * owners see it held and not only when a payment turns out too large. The list
 * is shown either way: what cannot be spent is decided by every payment itself.
 */
async function lookForArrivals(deps: FundingDeps): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((done) => { timer = setTimeout(done, WATCH_MS); });
  await Promise.race([syncWalletDeposits(deps).then(() => undefined, () => undefined), late]);
  clearTimeout(timer);
}

/**
 * GET   money that arrived in this business's wallet: held, cleared, blocked
 *       or sent back, and why; and for held money whether an owner can send it
 *       back (`back`, lib/server/deposit-returns.ts). The wallet is read
 *       first, so money nobody reported is in the list.
 * POST { digest, intentId? }  record what a Sui transaction delivered to the
 *       wallet. Only the digest is taken from the request: the amount, the
 *       coin and the sender are read from the chain. Recorded once per
 *       transaction and coin, however often it is sent; screened on arrival.
 */
export async function GET(request: Request) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  await lookForArrivals(gate.funding.deps);
  return fundingResponse({ ok: true, deposits: await listDepositsWithReturns(gate.funding.deps) });
}

export async function POST(request: Request) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const noAccess = await requireFundsAccess(f.route, 'add_funds', 'record a deposit');
  if (noAccess) return noAccess;
  const limited = await limitFunding(f);
  if (limited) return limited;
  const body = await readJsonBody(request);
  const digest = typeof body.digest === 'string' ? body.digest.trim() : '';
  if (!digest) return refusal(400, 'Send the Sui transaction digest.', 'bad_digest');
  const intentId = typeof body.intentId === 'string' && body.intentId ? body.intentId : undefined;
  const result = await recordDeposit(f.deps, { digest, intentId });
  return fundingResponse(result, result.ok && result.deposits.some((d) => d.created) ? 201 : 200);
}
