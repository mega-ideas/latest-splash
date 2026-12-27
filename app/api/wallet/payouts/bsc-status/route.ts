import { nearBscPayoutEnabled } from '@/lib/payouts/near-bsc';
import { followBscPayouts, listBscPayouts } from '@/lib/server/bsc-payouts';
import { bscPayoutDepsFor, bscPollDeps } from '@/lib/server/bsc-payouts-deps';
import { requirePayoutReader } from '@/lib/server/wallet-route';
import { withdrawalResponse, withdrawalRoute } from '@/lib/server/withdrawals-deps';

export const dynamic = 'force-dynamic';

/**
 * POST with no fields: look this business's payouts on BNB Chain up now, for
 * a page that is open on them, and answer with the list. A delivery takes
 * about half a minute and the cron runs every five, so without this a
 * supplier who has been paid still shows as on its way.
 *
 * It decides nothing the cron would not: the same poll, for this business
 * only, each payout at most once every few seconds however many pages ask.
 * Nothing here signs or sends.
 */
export async function POST(request: Request) {
  const gate = await withdrawalRoute(request);
  if (gate.response) return gate.response;
  const reader = requirePayoutReader(gate.route);
  if (reader) return reader;
  const deps = await bscPayoutDepsFor(gate.route);
  await followBscPayouts(bscPollDeps(gate.route.db), gate.route.orgId);
  return withdrawalResponse({ ok: true, lane: nearBscPayoutEnabled(process.env), payouts: await listBscPayouts(deps) });
}
