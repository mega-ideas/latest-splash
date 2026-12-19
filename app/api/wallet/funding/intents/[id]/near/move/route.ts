import { readJsonBody } from '@/lib/server/http';
import { approveReceivingMove, prepareReceivingMove } from '@/lib/server/funding-receiving';
import { fundingResponse, fundingRoute, limitFunding, requireFundingChannel } from '@/lib/server/wallet-funding-route';
import { requireFundsAccess } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * A move out of this business's receiving account into its Splash Wallet,
 * for the person whose passkey controls the account.
 *
 * POST {}               the route writes the move; Splash returns it for the
 *                       passkey only if it is exactly the move that was
 *                       agreed (one coin, one amount, to the route's own
 *                       quoted account).
 * POST { assertion }    the passkey's approval. Splash checks the signature
 *                       and sends it to the route.
 *
 * Where the move stands is read at /intents/:id/near, like any top-up by
 * this route. Splash signs nothing here and holds no key for the account.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const noAccess = await requireFundsAccess(f.route, 'add_funds', 'move money from the receiving account');
  if (noAccess) return noAccess;
  const limited = await limitFunding(f);
  if (limited) return limited;
  const locked = await requireFundingChannel(f, 'swap');
  if (locked) return locked;
  const { id } = await params;
  const body = await readJsonBody(request);
  const userId = f.route.authority.userId;
  if (body.assertion === undefined || body.assertion === null) return fundingResponse(await prepareReceivingMove(f.deps, userId, id), 201);
  return fundingResponse(await approveReceivingMove(f.deps, userId, id, body.assertion));
}
