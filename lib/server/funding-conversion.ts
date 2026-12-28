/**
 * USDT (bridged) and USDsui that arrive in the business wallet become USDC,
 * the one payment asset (D6). The rate is shown first, as a quote, and the
 * peg guard refuses the swap while the coin is off its peg.
 *
 * The peg guard. A conversion sells the coin for USDC on its own DeepBook
 * pool (USDT_USDC, USDSUI_USDC), so the peg that matters is that pool's:
 * lib/server/deepbook.ts getDeepbookPairBook reads exactly that book. The
 * tolerance is splash_core::peg_monitor's own, MAX_DEVIATION_PPM = 3,000 ppm
 * (30 bps), mirrored here so the off-chain refusal is the on-chain one. Both
 * the mid and the bid the swap would actually take must be within it. No
 * reading, a book too wide to read, or a stale quote refuses. peg_monitor's
 * on-chain PegState is not consulted: no v2 path pushes it (there is no
 * dollar oracle, lib/server/peg-attestation.ts), so it is stale by design and
 * would refuse everything; the refusal it encodes is applied here instead.
 *
 * What it does not do yet: sign. The swap runs in the business's own wallet,
 * so its quorum signs it, and the signing request needs a DeepBook swap
 * command that the transaction reader (lib/wallet/wallet-tx-describe.ts)
 * does not understand yet. Until it does, `executeConversion` refuses, and a
 * USDT or USDsui deposit stays as it arrived: nothing moves, nothing is lost.
 */

import { createHash } from 'node:crypto';

import { SUI_HELD_STABLES, type SuiHeldStable } from '../funding/sui-stablecoins.ts';
import { formatRate, type Rate } from '../money.ts';
import { SUI_USDC_COIN_TYPE } from '../payments/stablecoin-lane.ts';
import { getDeepbookBids, getDeepbookPairBook, type DeepbookPairBook, type PoolBids } from './deepbook.ts';

export type ConvertibleAsset = 'USDT' | 'USDSUI';

export const CONVERSION_POOLS: Record<ConvertibleAsset, string> = { USDT: 'USDT_USDC', USDSUI: 'USDSUI_USDC' };

/** splash_core::peg_monitor::MAX_DEVIATION_PPM (3,000 ppm) in basis points. */
export const CONVERSION_PEG_TOLERANCE_BPS = 30n;
export const MAX_CONVERSION_SLIPPAGE_BPS = 50;
const QUOTE_TTL_MS = 5 * 60 * 1000;

export type ConversionQuote = {
  asset: ConvertibleAsset;
  pool: string;
  amountInMinor: bigint;
  /** The bid the swap sells into, as a decimal string. */
  rate: string;
  estimatedOutMinor: bigint;
  /** The swap reverts below this: nothing converts at a worse rate. */
  minOutMinor: bigint;
  slippageBps: number;
  pegDeviationBps: bigint;
  source: DeepbookPairBook['source'];
  quoteRef: string;
  expiresAt: Date;
};

export type ConversionRefusal = { ok: false; status: number; code: 'peg_unverified' | 'off_peg' | 'bad_conversion' | 'quote_expired' | 'conversion_not_built'; error: string };

export type BookReader = (pair: string) => Promise<DeepbookPairBook | null>;

function bpsFromOne(rate: Rate): bigint {
  const ONE = 10n ** BigInt(rate.scale);
  const drift = rate.scaled > ONE ? rate.scaled - ONE : ONE - rate.scaled;
  return (drift * 10_000n + ONE / 2n) / ONE;
}

/**
 * Quote converting `amountInMinor` (6 decimals, as USDT and USDsui on Sui
 * have) into USDC, or refuse. Never returns a quote on a peg it did not read.
 */
export async function quoteConversion(
  input: { asset: ConvertibleAsset; amountInMinor: bigint; slippageBps?: number; now?: Date },
  read: BookReader = (pair) => getDeepbookPairBook(pair),
): Promise<{ ok: true; quote: ConversionQuote } | ConversionRefusal> {
  const slippageBps = input.slippageBps ?? 10;
  if (!(input.asset in CONVERSION_POOLS)) return { ok: false, status: 400, code: 'bad_conversion', error: 'Only USDT and USDsui are converted to USDC.' };
  if (input.amountInMinor <= 0n) return { ok: false, status: 400, code: 'bad_conversion', error: 'The amount must be more than zero.' };
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > MAX_CONVERSION_SLIPPAGE_BPS) {
    return { ok: false, status: 400, code: 'bad_conversion', error: `Slippage must be 0 to ${MAX_CONVERSION_SLIPPAGE_BPS / 100}%.` };
  }
  const pool = CONVERSION_POOLS[input.asset];
  const book = await read(pool);
  if (!book) {
    return { ok: false, status: 503, code: 'peg_unverified', error: `No live price for ${input.asset} against USDC right now, so nothing is converted. Try again shortly.` };
  }
  const bidDeviation = bpsFromOne(book.bid);
  if (book.deviationBps > CONVERSION_PEG_TOLERANCE_BPS || bidDeviation > CONVERSION_PEG_TOLERANCE_BPS) {
    return {
      ok: false,
      status: 409,
      code: 'off_peg',
      error: `${input.asset} is off its peg (${book.deviationBps > bidDeviation ? book.deviationBps : bidDeviation} bps from USDC), so it is not converted. It stays in your wallet as it is.`,
    };
  }
  const now = input.now ?? new Date();
  const ONE = 10n ** BigInt(book.bid.scale);
  const estimatedOutMinor = (input.amountInMinor * book.bid.scaled) / ONE;
  const minOutMinor = (estimatedOutMinor * BigInt(10_000 - slippageBps)) / 10_000n;
  return {
    ok: true,
    quote: {
      asset: input.asset,
      pool,
      amountInMinor: input.amountInMinor,
      rate: formatRate(book.bid),
      estimatedOutMinor,
      minOutMinor,
      slippageBps,
      pegDeviationBps: book.deviationBps,
      source: book.source,
      quoteRef: `cq_${createHash('sha256').update(`${pool}:${input.amountInMinor}:${book.bid.scaled}:${now.getTime()}`).digest('hex').slice(0, 24)}`,
      expiresAt: new Date(now.getTime() + QUOTE_TTL_MS),
    },
  };
}

/**
 * Run an accepted conversion quote. Refuses a stale quote (never refreshed
 * silently at a worse rate) and then, today, refuses to build: see the
 * header.
 */
export async function executeConversion(quote: Pick<ConversionQuote, 'expiresAt'>, now: Date = new Date()): Promise<ConversionRefusal> {
  if (quote.expiresAt.getTime() <= now.getTime()) {
    return { ok: false, status: 409, code: 'quote_expired', error: 'That rate has expired. Ask for a new quote.' };
  }
  return {
    ok: false,
    status: 501,
    code: 'conversion_not_built',
    error: 'Converting in your wallet needs your signers to approve a swap, and that request is not available yet. Nothing was converted.',
  };
}

// ─── The Sui stablecoins kept as they are ────────────────────────────────

/**
 * suiUSDe, FDUSD and USDB arrive and are kept as they are
 * (lib/funding/sui-stablecoins.ts). Sky (20 Dec 2026): they become USDC so
 * they can be spent, by a sale on DeepBook, quoted with a min-output, under
 * the same 3% value-loss limit as a coin whose price moves, approved by an
 * owner's passkey, and refused when there is no route or not enough on the
 * book.
 *
 * Routes. Only pools that exist on DeepBook mainnet, checked against both
 * the public indexer's /get_pools and the pool list in Mysten's own
 * @mysten/deepbook-v3 SDK (src/utils/constants.ts mainnetPools), 20 Dec 2026:
 *
 *   SUIUSDE_USDC  0x0fac1ceb…a94b  base suiUSDe (0x41d5…1402::sui_usde::SUI_USDE), quote USDC, lot 0.1, min 0.1
 *
 * FDUSD and USDB have no DeepBook pool in either list, so they have no route
 * here: they stay kept as they are until Sky picks one.
 *
 * What is quoted. The sale walks the pool's bids best first (the indexer's
 * level-2 book). It is refused when the book cannot take the whole amount,
 * or when what it would pay is more than 3% short of the coin's face value
 * (both coins are dollar stablecoins with 6 decimals). The min-output is the
 * estimate less the slippage asked for, and never below face value less 3%:
 * the swap reverts rather than deliver less. The pool's own taker fee comes
 * out of the estimate; the min-output covers it.
 *
 * Execution, as for USDT and USDsui above, is not built: the swap runs in the
 * business's own wallet and the wallet's transaction reader does not know a
 * DeepBook swap yet. An approved conversion is therefore refused at
 * execution, and the coin stays as it is.
 */
export type HeldConvertible = Exclude<SuiHeldStable, 'AUSD'>;

export type HeldConversionRoute = {
  venue: 'DeepBook';
  pool: string;
  poolId: string;
  /** DeepBook v3's package on mainnet (Mysten's SDK `mainnetPackageIds.DEEPBOOK_PACKAGE_ID`). */
  packageId: string;
  baseType: string;
  quoteType: string;
  /** DEEP's coin type (SDK `mainnetCoins.DEEP.type`): passed empty, so the fee is taken in the coin sold. */
  deepType: string;
  /** The pool's lot and minimum size, in the base coin's 6-decimal units. */
  lotMinor: bigint;
  minMinor: bigint;
};

function heldType(asset: SuiHeldStable): string {
  const def = SUI_HELD_STABLES.find((s) => s.asset === asset);
  if (!def) throw new Error(`no Sui stablecoin ${asset}`);
  return def.coinType;
}

/** DeepBook v3 on mainnet, from Mysten's SDK constants (tests/funding-sui-convert.test.mjs compares them). */
export const DEEPBOOK_MAINNET = Object.freeze({
  packageId: '0xf48222c4e057fa468baf136bff8e12504209d43850c5778f76159292a96f621e',
  deepType: '0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP',
});

export const HELD_CONVERSION_ROUTES: Readonly<Record<HeldConvertible, HeldConversionRoute | null>> = {
  SUI_USDE: {
    venue: 'DeepBook',
    pool: 'SUIUSDE_USDC',
    poolId: '0x0fac1cebf35bde899cd9ecdd4371e0e33f44ba83b8a2902d69186646afa3a94b',
    packageId: DEEPBOOK_MAINNET.packageId,
    baseType: heldType('SUI_USDE'),
    quoteType: SUI_USDC_COIN_TYPE.mainnet,
    deepType: DEEPBOOK_MAINNET.deepType,
    lotMinor: 100_000n,
    minMinor: 100_000n,
  },
  FDUSD: null,
  USDB: null,
};

/** The most of a kept coin's face value a conversion may lose, the DeepBook fee included (Sky, 20 Dec 2026: the same 3%). */
export const HELD_CONVERSION_MAX_LOSS_BPS = 300;
/** Slippage asked for on top of the book's own price, capped at the product's 300 bps. */
export const HELD_CONVERSION_MAX_SLIPPAGE_BPS = 300;
/** How long the owners have to sign a conversion once it is asked for. The swap's minimum holds on chain whenever it lands. */
export const HELD_CONVERSION_SIGN_TTL_MS = 30 * 60 * 1000;
/**
 * DeepBook v3's `fee_penalty_multiplier` (constants.move, 1.25 in 1e9): a swap
 * that brings no DEEP pays the pool's taker fee times this, in the coin sold.
 */
export const DEEPBOOK_INPUT_FEE_MULTIPLIER_E9 = 1_250_000_000n;
const FLOAT_E9 = 1_000_000_000n;
/** A taker fee above this (10%) is not a reading anyone should trade on. */
const MAX_TAKER_FEE_E9 = 100_000_000n;

export type HeldConversionQuote = {
  asset: HeldConvertible;
  pool: string;
  poolId: string;
  baseType: string;
  quoteType: string;
  /** What leaves the wallet's balance: exactly the amount asked for. */
  amountInMinor: bigint;
  /** What DeepBook sells: the amount less its fee, rounded down to the pool's lot. */
  tradedMinor: bigint;
  /** DeepBook's trading fee, in the coin sold (an estimate: the pool's taker fee times DeepBook's 1.25 for paying in the coin sold). */
  feeMinor: bigint;
  /** The fee rate applied, in 1e9 (DeepBook's own scale). */
  feeRateE9: bigint;
  /** Too small to sell (under one lot): sent back to the wallet in the same transaction. */
  unsoldMinor: bigint;
  estimatedOutMinor: bigint;
  minOutMinor: bigint;
  /** Short of face value at the estimate, fee included, in basis points. */
  valueLossBps: number;
  slippageBps: number;
  source: PoolBids['source'];
  quoteRef: string;
  expiresAt: Date;
};

export type HeldConversionRefusal = {
  ok: false;
  status: number;
  code: 'bad_conversion' | 'no_route' | 'no_reading' | 'no_liquidity' | 'too_thin' | 'quote_expired' | 'quote_changed' | 'owner_only' | 'kyb_not_active' | 'not_enough' | 'bad_minimum';
  error: string;
};

export type BidsReader = (pool: string) => Promise<PoolBids | null>;
/** The pool's taker fee in 1e9 (DeepBook's `pool_trade_params`), or null if it cannot be read. */
export type TakerFeeReader = (route: HeldConversionRoute) => Promise<bigint | null>;

const HELD_NAME: Record<HeldConvertible, string> = { SUI_USDE: 'suiUSDe', FDUSD: 'FDUSD', USDB: 'USDB' };

function heldRefuse(status: number, code: HeldConversionRefusal['code'], error: string): HeldConversionRefusal {
  return { ok: false, status, code, error };
}

/** FDUSD and USDB: no DeepBook market against USDC, so they stay as they are. */
export function noRouteMessage(asset: HeldConvertible): string {
  return `No route yet: there is no DeepBook market for ${HELD_NAME[asset]} against USDC, so it cannot be converted. It stays in your wallet as it is.`;
}

/** The ref a quote carries: binds the pool, amount, minimum and expiry it was made for. */
export function heldQuoteRef(poolId: string, amountInMinor: bigint, minOutMinor: bigint, expiresAt: Date): string {
  return `hq_${createHash('sha256').update(`${poolId}:${amountInMinor}:${minOutMinor}:${expiresAt.getTime()}`).digest('hex').slice(0, 24)}`;
}

/**
 * Quote selling a kept coin for USDC on its DeepBook pool, or refuse. Mainnet
 * only: the pools are. The arithmetic is DeepBook's own for a swap that brings
 * no DEEP (pool.move swap_exact_quantity): the amount is divided by
 * 1 + fee×1.25, rounded down to the lot, sold into the bids; the fee and any
 * remainder are in the coin sold.
 */
export async function quoteHeldConversion(
  input: { asset: unknown; amountInMinor: bigint; slippageBps?: number; network?: string; now?: Date },
  read: BidsReader = (pool) => getDeepbookBids(pool),
  readFee?: TakerFeeReader,
): Promise<{ ok: true; quote: HeldConversionQuote } | HeldConversionRefusal> {
  const asset = String(input.asset ?? '') as HeldConvertible;
  if (!(asset in HELD_CONVERSION_ROUTES)) return heldRefuse(400, 'bad_conversion', 'Only suiUSDe, FDUSD and USDB kept in your wallet are converted here.');
  if ((input.network ?? 'mainnet') !== 'mainnet') return heldRefuse(409, 'no_route', 'These coins are converted only on Sui mainnet.');
  const route = HELD_CONVERSION_ROUTES[asset];
  if (!route) return heldRefuse(409, 'no_route', noRouteMessage(asset));
  const slippageBps = input.slippageBps ?? 50;
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > HELD_CONVERSION_MAX_SLIPPAGE_BPS) {
    return heldRefuse(400, 'bad_conversion', `Slippage must be 0 to ${HELD_CONVERSION_MAX_SLIPPAGE_BPS / 100}%.`);
  }
  const amountInMinor = input.amountInMinor;
  if (amountInMinor <= 0n || amountInMinor > 18_446_744_073_709_551_615n) return heldRefuse(400, 'bad_conversion', `Enter an amount of ${HELD_NAME[asset]} to convert.`);
  const fee = readFee ? await readFee(route) : null;
  if (fee === null || fee < 0n || fee > MAX_TAKER_FEE_E9) return heldRefuse(503, 'no_reading', `DeepBook's fee for ${HELD_NAME[asset]} could not be read right now, so nothing is converted. Try again shortly.`);
  const feeRateE9 = (fee * DEEPBOOK_INPUT_FEE_MULTIPLIER_E9) / FLOAT_E9;
  let tradedMinor = (amountInMinor * FLOAT_E9) / (FLOAT_E9 + feeRateE9);
  tradedMinor -= tradedMinor % route.lotMinor;
  if (tradedMinor < route.minMinor) {
    return heldRefuse(400, 'bad_conversion', `Convert at least ${Number(route.minMinor) / 1e6} ${HELD_NAME[asset]} plus DeepBook's fee.`);
  }
  const feeMinor = (tradedMinor * feeRateE9 + FLOAT_E9 - 1n) / FLOAT_E9;
  const unsoldMinor = amountInMinor > tradedMinor + feeMinor ? amountInMinor - tradedMinor - feeMinor : 0n;
  const book = await read(route.pool);
  if (!book) return heldRefuse(503, 'no_reading', `No live price for ${HELD_NAME[asset]} against USDC right now, so nothing is converted. Try again shortly.`);
  let left = tradedMinor;
  let out = 0n;
  for (const level of book.bids) {
    if (left === 0n) break;
    const take = level.quantityMinor < left ? level.quantityMinor : left;
    out += (take * level.priceE9) / FLOAT_E9;
    left -= take;
  }
  if (left > 0n) return heldRefuse(409, 'no_liquidity', `The DeepBook market cannot take that much ${HELD_NAME[asset]} right now. Try a smaller amount.`);
  // Against everything that leaves the balance, less what comes back unsold.
  const sold = amountInMinor - unsoldMinor;
  const valueLossBps = Number(sold > out ? ((sold - out) * 10_000n + sold - 1n) / sold : 0n);
  if (valueLossBps > HELD_CONVERSION_MAX_LOSS_BPS) {
    return heldRefuse(409, 'too_thin', `Selling that much ${HELD_NAME[asset]} now would lose ${(valueLossBps / 100).toFixed(2)}% of its value, more than the ${HELD_CONVERSION_MAX_LOSS_BPS / 100}% Splashz allows. Try a smaller amount or later.`);
  }
  const floor = (sold * BigInt(10_000 - HELD_CONVERSION_MAX_LOSS_BPS)) / 10_000n;
  const withSlippage = (out * BigInt(10_000 - slippageBps)) / 10_000n;
  const minOutMinor = withSlippage > floor ? withSlippage : floor;
  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + QUOTE_TTL_MS);
  return {
    ok: true,
    quote: {
      asset, pool: route.pool, poolId: route.poolId, baseType: route.baseType, quoteType: route.quoteType,
      amountInMinor, tradedMinor, feeMinor, feeRateE9, unsoldMinor, estimatedOutMinor: out, minOutMinor, valueLossBps, slippageBps, source: book.source,
      quoteRef: heldQuoteRef(route.poolId, amountInMinor, minOutMinor, expiresAt),
      expiresAt,
    },
  };
}

/** What an owner accepted: the amount, the minimum, and the quote they came from. */
export type AcceptedHeldConversion = Pick<HeldConversionQuote, 'asset' | 'amountInMinor' | 'minOutMinor' | 'quoteRef' | 'expiresAt'>;

/** A conversion ready to be built: the exact swap the owners will be asked to sign. */
export type HeldConversionPlan = {
  asset: HeldConvertible;
  route: HeldConversionRoute;
  amountInMinor: bigint;
  /** The accepted minimum: the swap reverts below it. */
  minOutMinor: bigint;
  /** The fresh quote taken at the moment of asking, for the signers' summary. */
  fresh: HeldConversionQuote;
  quoteRef: string;
  requestedBy: string;
};

/**
 * An owner asks the wallet's signers to convert at the quote they accepted.
 * Refuses a non-owner, a business that is not verified, an expired or altered
 * quote, a minimum below what Splash allows, more than the wallet can spend,
 * and a book that no longer pays the accepted minimum: it is never re-asked
 * silently at a worse rate.
 */
export async function planHeldConversion(
  deps: { isOwner: (userId: string) => Promise<boolean>; kybActive: () => Promise<boolean>; spendableMinor: (asset: HeldConvertible) => Promise<bigint>; readBids?: BidsReader; readFee?: TakerFeeReader; network?: string; now?: Date },
  input: { userId: string; accepted: AcceptedHeldConversion },
): Promise<{ ok: true; plan: HeldConversionPlan } | HeldConversionRefusal> {
  const now = deps.now ?? new Date();
  const { accepted } = input;
  const asset = String(accepted.asset ?? '') as HeldConvertible;
  if (!(asset in HELD_CONVERSION_ROUTES)) return heldRefuse(400, 'bad_conversion', 'Only suiUSDe, FDUSD and USDB kept in your wallet are converted here.');
  const route = HELD_CONVERSION_ROUTES[asset];
  if (!route) return heldRefuse(409, 'no_route', noRouteMessage(asset));
  if (!(await deps.isOwner(input.userId))) return heldRefuse(403, 'owner_only', 'Only an owner can convert a kept coin to USDC.');
  // Sky: nothing moves before the business is verified. A state that cannot be read is not verified.
  let active = false;
  try {
    active = await deps.kybActive();
  } catch {
    active = false;
  }
  if (!active) return heldRefuse(403, 'kyb_not_active', 'Your business must finish verification before anything in the wallet is converted.');
  if (!(accepted.expiresAt instanceof Date) || Number.isNaN(accepted.expiresAt.getTime()) || accepted.expiresAt.getTime() <= now.getTime()) {
    return heldRefuse(409, 'quote_expired', 'That rate has expired. Ask for a new quote.');
  }
  if (accepted.quoteRef !== heldQuoteRef(route.poolId, accepted.amountInMinor, accepted.minOutMinor, accepted.expiresAt)) {
    return heldRefuse(400, 'bad_conversion', 'That is not the quote you were shown. Ask for a new quote.');
  }
  const spendable = await deps.spendableMinor(asset);
  if (accepted.amountInMinor > spendable) return heldRefuse(409, 'not_enough', `The wallet has ${Number(spendable) / 1e6} ${HELD_NAME[asset]} it can convert. Held coins stay until they are cleared.`);
  const fresh = await quoteHeldConversion({ asset, amountInMinor: accepted.amountInMinor, slippageBps: 0, network: deps.network, now }, deps.readBids, deps.readFee);
  if (!fresh.ok) return fresh;
  const floor = ((fresh.quote.amountInMinor - fresh.quote.unsoldMinor) * BigInt(10_000 - HELD_CONVERSION_MAX_LOSS_BPS)) / 10_000n;
  if (accepted.minOutMinor < floor) return heldRefuse(400, 'bad_minimum', `The least you accept cannot be below ${HELD_CONVERSION_MAX_LOSS_BPS / 100}% under face value.`);
  if (fresh.quote.estimatedOutMinor < accepted.minOutMinor) {
    return heldRefuse(409, 'quote_changed', 'The market moved below the rate you accepted. Nothing was converted. Ask for a new quote.');
  }
  return { ok: true, plan: { asset, route, amountInMinor: accepted.amountInMinor, minOutMinor: accepted.minOutMinor, fresh: fresh.quote, quoteRef: accepted.quoteRef, requestedBy: input.userId } };
}
