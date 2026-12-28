import { NextResponse } from 'next/server';
import { normalizeStructTag } from '@mysten/sui/utils';

import { kybGateEnabled, readOrgKybState } from '@/lib/compliance/org-kyb';
import { suiHeldStable } from '@/lib/funding/sui-stablecoins';
import { validClientKey } from '@/lib/funding/wallet-funding';
import { recordedWalletMembers } from '@/lib/server/business-wallet';
import { HELD_CONVERSION_ROUTES, planHeldConversion, quoteHeldConversion, type HeldConvertible } from '@/lib/server/funding-conversion';
import { listHeldConversions, readDeepbookTakerFee, requestHeldConversion } from '@/lib/server/held-conversion';
import { readJsonBody } from '@/lib/server/http';
import { readSharedRef } from '@/lib/server/wallet-deps';
import { isBusinessOwner, heldUsdcMinor } from '@/lib/server/wallet-funding-store';
import { asResponse, bigintField, limitWalletRequests, NO_STORE, refusal, requireOwner, walletRoute } from '@/lib/server/wallet-route';
import { refuseOutsideLaunchScope } from '@/lib/server/launch-scope';

export const dynamic = 'force-dynamic';

/**
 * Converting a kept coin to USDC (Sky, 20 Dec 2026; lib/server/held-conversion.ts).
 *
 * GET   this business's conversions: each is the signing request its owners
 *       signed, with its outcome (any member may read).
 * POST  an owner only, with an Idempotency-Key header (or `clientKey`):
 *         { action: 'quote', asset, amountInMinor }
 *           the price, DeepBook's fee, the price impact and the minimum. Nothing
 *           is built.
 *         { action: 'ask', asset, amountInMinor, minOutMinor, quoteRef, expiresAt }
 *           the quote the owner accepted. Refused when the business is not
 *           verified, the quote has expired or was altered, the book no longer
 *           pays the minimum, or held coins would be used. Otherwise the swap is
 *           built and the owners are asked to sign it.
 *       FDUSD and USDB answer "no route yet".
 *
 * The org and the wallet come from the session (walletRoute), never the request.
 */
export async function GET(request: Request) {
  const gate = await walletRoute(request);
  if (gate.response) return gate.response;
  const conversions = await listHeldConversions(gate.route.db, gate.route.orgId);
  return NextResponse.json({ conversions }, { headers: NO_STORE });
}

/** Sky: nothing moves before KYB is ACTIVE. Off only where the money gate is off outside production; unreadable is not ACTIVE. */
async function kybActive(orgId: string): Promise<boolean> {
  if (!kybGateEnabled() && process.env.NODE_ENV !== 'production') return true;
  return (await readOrgKybState(orgId)) === 'ACTIVE';
}

function network(): string {
  return (process.env.SUI_NETWORK ?? '').trim().toLowerCase() === 'mainnet' ? 'mainnet' : 'testnet';
}

export async function POST(request: Request) {
  const gate = await walletRoute(request);
  if (gate.response) return gate.response;
  const closed = refuseOutsideLaunchScope();
  if (closed) return closed;
  const route = gate.route;
  const notOwner = requireOwner(route, 'convert a kept coin to USDC');
  if (notOwner) return notOwner;
  const limited = await limitWalletRequests(route);
  if (limited) return limited;
  const body = await readJsonBody(request);
  const def = suiHeldStable(body.asset);
  if (!def || !(def.asset in HELD_CONVERSION_ROUTES)) return refusal(400, 'Only suiUSDe, FDUSD and USDB kept in your wallet are converted here.', 'bad_conversion');
  const asset = def.asset as HeldConvertible;
  const amountInMinor = bigintField(body.amountInMinor);
  if (amountInMinor === null) return refusal(400, 'Enter an amount to convert.', 'bad_conversion');
  const readFee = (r: Parameters<typeof readDeepbookTakerFee>[0]) => readDeepbookTakerFee(r);

  if (body.action === 'quote') {
    const quoted = await quoteHeldConversion({ asset, amountInMinor, network: network() }, undefined, readFee);
    if (!quoted.ok) return refusal(quoted.status, quoted.error, quoted.code);
    const q = quoted.quote;
    return NextResponse.json(
      {
        quote: {
          asset: q.asset, symbol: def.symbol, pool: q.pool, poolId: q.poolId,
          amountInMinor: q.amountInMinor.toString(), tradedMinor: q.tradedMinor.toString(), feeMinor: q.feeMinor.toString(), feeRateE9: q.feeRateE9.toString(),
          unsoldMinor: q.unsoldMinor.toString(), estimatedOutMinor: q.estimatedOutMinor.toString(), minOutMinor: q.minOutMinor.toString(),
          valueLossBps: q.valueLossBps, slippageBps: q.slippageBps, source: q.source, quoteRef: q.quoteRef, expiresAt: q.expiresAt.toISOString(),
        },
      },
      { headers: NO_STORE },
    );
  }

  if (body.action !== 'ask') return refusal(400, 'Ask for a quote, then accept it.', 'bad_conversion');
  const idempotencyKey = validClientKey(request.headers.get('idempotency-key') ?? body.clientKey);
  if (!idempotencyKey) return refusal(400, 'Every conversion carries its own idempotency key.', 'bad_key');
  const minOutMinor = bigintField(body.minOutMinor);
  const expiresAt = new Date(String(body.expiresAt ?? ''));
  if (minOutMinor === null || typeof body.quoteRef !== 'string') return refusal(400, 'Accept a quote first.', 'bad_conversion');

  let wallet: string | null;
  try {
    wallet = (await route.ctx.readAccount()).wallet;
  } catch {
    return refusal(502, 'The wallet could not be read just now. Nothing was converted.', 'no_chain');
  }
  if (!wallet) return refusal(409, 'This business has no wallet yet.', 'no_wallet');
  const members = await recordedWalletMembers(route.db, route.orgId, wallet);
  if (!members) return refusal(409, 'The wallet’s signers could not be found. Nothing was converted.', 'no_signers');
  const owner = wallet;

  const planned = await planHeldConversion(
    {
      isOwner: (userId) => isBusinessOwner(route.db, route.orgId, userId),
      kybActive: () => kybActive(route.orgId),
      // Only the address balance can be sold (redeem_funds), and never what is held until it clears.
      spendableMinor: async () => {
        const { suiClient } = await import('@/lib/sui');
        const coinType = normalizeStructTag(def.coinType);
        const { balance } = await suiClient.core.getBalance({ owner, coinType });
        const held = await heldUsdcMinor(route.db, { orgId: route.orgId, usdcType: coinType });
        const total = BigInt(balance.coinBalance) + BigInt(balance.addressBalance);
        const free = total > held ? total - held : 0n;
        const inBalance = BigInt(balance.addressBalance);
        return free < inBalance ? free : inBalance;
      },
      readFee,
      network: network(),
    },
    { userId: route.authority.userId, accepted: { asset, amountInMinor, minOutMinor, quoteRef: body.quoteRef, expiresAt } },
  );
  if (!planned.ok) return refusal(planned.status, planned.error, planned.code);

  let pool;
  try {
    pool = await readSharedRef(planned.plan.route.poolId);
  } catch {
    return refusal(502, 'The DeepBook pool could not be read just now. Nothing was converted.', 'no_chain');
  }
  const result = await requestHeldConversion(route.ctx, { orgId: route.orgId, wallet: members, plan: planned.plan, pool, idempotencyKey });
  return asResponse(result, result.ok ? { request: result.request } : undefined);
}
