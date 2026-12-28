/**
 * Converting a kept coin to USDC (Sky, 20 Dec 2026): suiUSDe in the business
 * wallet is sold for USDC on its DeepBook pool, in one transaction the
 * wallet's owners sign with their passkeys, like every other wallet request.
 *
 *   quote    lib/server/funding-conversion.ts quoteHeldConversion: the book,
 *            DeepBook's own fee for a swap that brings no DEEP, the minimum.
 *   ask      an owner accepts the quote (planHeldConversion: owner only, KYB
 *            ACTIVE, quote not expired and not altered, the book still pays
 *            the minimum, no held coin used); the exact swap is built here
 *            (lib/server/sui-v2-builders.ts heldConversionTx) and opened as a
 *            `held_conversion` signing request, keyed by the owner's
 *            idempotency key so a retry never asks twice.
 *   sign     the owners sign the bytes, decoded on their devices by the strict
 *            reader (lib/wallet/wallet-tx-describe.ts, expect.deepbookSwap).
 *   outcome  the request records who asked, who signed, the digest and
 *            whether it landed. It is the conversion's record (receipts and
 *            history read it, `listHeldConversions`).
 *
 * The minimum is on chain: if the swap would give less, DeepBook reverts and
 * nothing is sold. Gas is the sponsor's, as for every wallet request.
 */
import 'server-only';

import { normalizeSuiAddress } from '@mysten/sui/utils';

import { SUI_HELD_STABLES } from '@/lib/funding/sui-stablecoins';
import { HELD_CONVERSION_SIGN_TTL_MS, type HeldConversionPlan, type HeldConversionRoute } from '@/lib/server/funding-conversion';
import { heldConversionTx, type SharedRef } from '@/lib/server/sui-v2-builders';
import type { PlanFailure, WalletContext, WalletMembers } from '@/lib/server/business-wallet';
import { openSigningRequest, type RequestView, type SigningFailure } from '@/lib/server/wallet-signing';
import { listSigningRequests, type DrizzleDb } from '@/lib/server/wallet-signing-store';
import type { DeepbookSwapExpectation } from '@/lib/wallet/wallet-tx-describe';
import { MultiSigPublicKey } from '@mysten/sui/multisig';
import { fromBase64 } from '@mysten/sui/utils';

const six = (minor: bigint) => (Number(minor) / 1e6).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });

/** The swap the bytes must be, from the plan: stored with the request and checked on every read. */
export function conversionExpectation(plan: HeldConversionPlan, wallet: string): DeepbookSwapExpectation {
  const base = SUI_HELD_STABLES.find((s) => s.asset === plan.asset);
  return {
    packageId: plan.route.packageId,
    poolId: plan.route.poolId,
    baseType: plan.route.baseType,
    quoteType: plan.route.quoteType,
    deepType: plan.route.deepType,
    baseSymbol: base?.symbol ?? plan.asset,
    quoteSymbol: 'USDC',
    amountInMinor: plan.amountInMinor.toString(),
    minOutMinor: plan.minOutMinor.toString(),
    wallet: normalizeSuiAddress(wallet),
  };
}

/** What every signer is shown in words, from the plan the owner accepted. */
export function conversionSummary(plan: HeldConversionPlan, symbol: string) {
  const q = plan.fresh;
  return {
    headline: `Convert ${six(plan.amountInMinor)} ${symbol} to USDC on DeepBook`,
    lines: [
      `At least ${six(plan.minOutMinor)} USDC, or nothing is sold.`,
      `About ${six(q.estimatedOutMinor)} USDC at the price when this was asked.`,
      `DeepBook trading fee about ${six(q.feeMinor)} ${symbol}, taken in ${symbol}.`,
      ...(q.unsoldMinor > 0n ? [`About ${six(q.unsoldMinor)} ${symbol} is too small to sell and stays in the wallet.`] : []),
      'Network fee on Sui: paid by Splashz. Splashz charges nothing to convert.',
    ],
  };
}

/** Build the swap and ask the wallet's owners to sign it. */
export async function requestHeldConversion(
  ctx: WalletContext,
  input: { orgId: string; wallet: WalletMembers; plan: HeldConversionPlan; pool: SharedRef; idempotencyKey: string },
): Promise<{ ok: true; request: RequestView } | SigningFailure | PlanFailure> {
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(input.idempotencyKey)) return { ok: false, status: 400, code: 'bad_key', error: 'every conversion carries its own idempotency key' };
  if (normalizeSuiAddress(input.pool.objectId) !== normalizeSuiAddress(input.plan.route.poolId)) return { ok: false, status: 400, code: 'wrong_pool', error: 'the pool read is not the conversion’s pool' };
  if (!ctx.signing.sponsor) return { ok: false, status: 503, code: 'no_sponsor', error: 'business wallet transactions need a gas sponsor, and none is configured' };
  const gas = await ctx.signing.sponsor.gasFor();
  const wallet = normalizeSuiAddress(new MultiSigPublicKey(fromBase64(input.wallet.multisigPublicKey)).toSuiAddress());
  let bytes: Uint8Array;
  try {
    bytes = await heldConversionTx({
      wallet,
      deepbookPackageId: input.plan.route.packageId,
      pool: input.pool,
      baseType: input.plan.route.baseType,
      quoteType: input.plan.route.quoteType,
      deepType: input.plan.route.deepType,
      amountInMinor: input.plan.amountInMinor,
      minOutMinor: input.plan.minOutMinor,
      gas,
    });
  } catch (error) {
    const e = error as { code?: string; message?: string };
    return { ok: false, status: 400, code: e.code ?? 'bad_conversion', error: e.message ?? 'the conversion could not be built' };
  }
  const symbol = SUI_HELD_STABLES.find((s) => s.asset === input.plan.asset)?.symbol ?? input.plan.asset;
  return openSigningRequest(ctx.signing, {
    orgId: input.orgId,
    requestedBy: input.plan.requestedBy,
    purpose: 'held_conversion',
    dedupeKey: `convert:${input.idempotencyKey}`,
    transactionBytes: bytes,
    signer: { kind: 'multisig', ...input.wallet },
    gasMode: 'sponsored',
    ttlMs: HELD_CONVERSION_SIGN_TTL_MS,
    conversion: conversionExpectation(input.plan, wallet),
    summaryText: conversionSummary(input.plan, symbol),
  });
}

/** A conversion as the Wallet page lists it: the request is the record. */
export type HeldConversionRecord = {
  id: string;
  status: string;
  symbol: string;
  amountInMinor: string;
  minOutMinor: string;
  digest: string | null;
  createdAt: string;
  error: string | null;
};

export async function listHeldConversions(db: DrizzleDb, orgId: string): Promise<HeldConversionRecord[]> {
  const rows = await listSigningRequests(db, orgId);
  return rows
    .filter((r) => r.purpose === 'held_conversion')
    .map((r) => {
      const swap = (r.summary as { deepbookSwap?: DeepbookSwapExpectation } | null)?.deepbookSwap;
      return {
        id: r.id,
        status: r.status,
        symbol: swap?.baseSymbol ?? 'suiUSDe',
        amountInMinor: swap?.amountInMinor ?? '0',
        minOutMinor: swap?.minOutMinor ?? '0',
        digest: r.executedDigest ?? null,
        createdAt: new Date(r.createdAt).toISOString(),
        error: r.error ?? null,
      };
    });
}

/**
 * The pool's taker fee (1e9), read the way Mysten's SDK reads it
 * (PoolQueries.poolTradeParams): a simulation of `pool::pool_trade_params`.
 * A simulation only reads; nothing is signed or sent. Null when it cannot be
 * read, and then nothing is quoted. No stand-in value, mock or not.
 */
export async function readDeepbookTakerFee(route: HeldConversionRoute, env: NodeJS.ProcessEnv = process.env): Promise<bigint | null> {
  if (env.USE_MOCK_APIS === 'true') return null;
  if ((env.SUI_NETWORK ?? '').trim().toLowerCase() !== 'mainnet') return null;
  try {
    const [{ suiClient }, { Transaction }, { bcs }] = await Promise.all([import('@/lib/sui'), import('@mysten/sui/transactions'), import('@mysten/sui/bcs')]);
    const tx = new Transaction();
    tx.setSender(normalizeSuiAddress('0x0'));
    tx.moveCall({ target: `${normalizeSuiAddress(route.packageId)}::pool::pool_trade_params`, typeArguments: [route.baseType, route.quoteType], arguments: [tx.object(route.poolId)] });
    const res = (await suiClient.core.simulateTransaction({ transaction: tx, include: { commandResults: true } })) as unknown as { commandResults?: Array<{ returnValues: Array<{ bcs: Uint8Array }> }> };
    const value = res.commandResults?.[0]?.returnValues?.[0]?.bcs;
    return value ? BigInt(bcs.U64.parse(value)) : null;
  } catch {
    return null;
  }
}
