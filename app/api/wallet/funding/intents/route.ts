import { readJsonBody } from '@/lib/server/http';
import { clientIp } from '@/lib/server/rate-limit';
import { createFundingIntent, listFundingIntents } from '@/lib/server/wallet-funding';
import { intentInputFrom } from '@/lib/server/wallet-funding-input';
import { fundingResponse, fundingRoute, limitFunding, requireFundingChannel } from '@/lib/server/wallet-funding-route';
import { refusal, requireFundsAccess } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/**
 * GET   this business's top-ups, newest first (for someone with Add funds).
 * POST  one top-up. Send an `Idempotency-Key` header (or `clientKey`): the
 *       same key returns the same top-up and never opens a second one, and a
 *       key reused for a different top-up is refused. Send
 *       `acceptedArrivesMinMinor`, the least the quote you accepted said
 *       would arrive: if the fresh quote is worse, nothing is made and the
 *       new quote comes back to look at. `purpose: 'transfer_top_up'` with
 *       `transferRef` is Transfer's step 3.
 */
export async function GET(request: Request) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const noAccess = await requireFundsAccess(gate.funding.route, 'add_funds', 'see top-ups');
  if (noAccess) return noAccess;
  return fundingResponse({ ok: true, intents: await listFundingIntents(gate.funding.deps) });
}

export async function POST(request: Request) {
  const gate = await fundingRoute(request);
  if (gate.response) return gate.response;
  const f = gate.funding;
  const noAccess = await requireFundsAccess(f.route, 'add_funds', 'add funds');
  if (noAccess) return noAccess;
  const limited = await limitFunding(f);
  if (limited) return limited;
  const input = intentInputFrom(await readJsonBody(request), { userId: f.route.authority.userId, idempotencyKey: request.headers.get('idempotency-key') });
  if (!input) return refusal(400, 'Choose how to add funds.', 'bad_channel');
  const locked = await requireFundingChannel(f, input.channel);
  if (locked) return locked;
  // Every top-up says where its money is from (lib/funding/declaration.ts): `declaration: { sourceOfFunds, note?, ownFunds: true }`.
  if (input.declaration === null || input.declaration === undefined) return refusal(400, 'Say where this money is from, and confirm it is your own.', 'declaration_required');
  const result = await createFundingIntent(f.deps, { ...input, userIp: clientIp(request) });
  return fundingResponse(result, result.ok && result.created ? 201 : 200);
}
