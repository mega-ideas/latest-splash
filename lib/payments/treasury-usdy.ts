import type { KybLifecycleState } from '../compliance/kyb-state.ts';
import { formatUsdc, laneAccess } from './stablecoin-lane.ts';

/**
 * Treasury in the business's own wallet: USDC on Sui → Ondo USDY on Sui.
 *
 * USDY is a price-accrual token: any yield shows up as its price moving above
 * $1, with nothing paid out — and the rate varies. The business swaps
 * USDC for USDY in its own Splash wallet; Splash never holds either.
 *
 * This module is the arithmetic and the eligibility, and nothing that moves
 * money. Until Ondo eligibility is confirmed for the business it is a
 * preview (SANDBOX): numbers shown, nothing swapped.
 *
 * Every amount is bigint minor units. USDC and USDY on Sui both have 6
 * decimals (read from mainnet coin metadata, 2026-09-24), so a price in
 * micro-USD converts one to the other without rescaling.
 */

export const USDY_COIN_TYPE_SUI = '0x960b531667636f39e85867775f52f6b1f220a058c4de786905bdf761e06a56bb::usdy::USDY';
export const USDY_DECIMALS = 6;

const ONE_MICRO = 1_000_000n;
const PPB = 1_000_000_000n;

/** USDY bought with `usdcMinor` at `priceMicros` (USD per USDY, ×1e6). Rounded down. */
export function usdyForUsdc(usdcMinor: bigint, priceMicros: bigint): bigint {
  if (priceMicros <= 0n) throw new RangeError('USDY price must be positive');
  return (usdcMinor * ONE_MICRO) / priceMicros;
}

/** The USD value of `usdyMinor` at `priceMicros`. Rounded down. */
export function usdcValueOfUsdy(usdyMinor: bigint, priceMicros: bigint): bigint {
  return (usdyMinor * priceMicros) / ONE_MICRO;
}

/** The least a swap may return at `slippageBps`. Rounded down. */
export function minReceived(outMinor: bigint, slippageBps: number): bigint {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 1000) throw new RangeError('slippage must be 0–10%');
  return (outMinor * BigInt(10_000 - slippageBps)) / 10_000n;
}

/**
 * Daily growth, in parts per billion, for an annual rate compounded daily.
 * A RATE, computed once in floating point and then fixed; the money it is
 * applied to never touches a float.
 */
export function dailyGrowthPpb(apyPct: number): bigint {
  if (!Number.isFinite(apyPct) || apyPct < 0 || apyPct > 100) throw new RangeError('APY must be 0–100%');
  return BigInt(Math.round((Math.pow(1 + apyPct / 100, 1 / 365) - 1) * 1e9));
}

/** Value after `days` of daily compounding, rounded DOWN each day — a
 *  projection that errs, it errs low. */
export function projectValue(principalMinor: bigint, apyPct: number, days: number): bigint {
  const g = dailyGrowthPpb(apyPct);
  let v = principalMinor;
  for (let d = 0; d < days; d += 1) v = (v * (PPB + g)) / PPB;
  return v;
}

/**
 * The most a swap may lose against the redemption value — route fees and
 * price impact together — before Splash calls it unfillable. Above this the
 * business is paying the market's thinness, not buying a treasury asset.
 */
export const MAX_MARKET_SHORTFALL_BPS = 100;

/**
 * The most slippage a swap's floor may allow (USDY_SWAP_SLIPPAGE_BPS, read
 * through lib/env.ts, which refuses more). The same as the market shortfall
 * ceiling: a floor looser than the loss Splash already calls unfillable would
 * let a swap the quote refused through at signing.
 */
export const MAX_SWAP_SLIPPAGE_BPS = MAX_MARKET_SHORTFALL_BPS;

/** A Sui DEX quote for the same USDC (lib/server/usdy-liquidity.ts), or why there is none. */
export type MarketInput =
  | { usdyOutMinor: bigint; providers: string[]; asOf: string }
  | { unavailable: string };

export interface TreasuryQuote {
  allowed: boolean;
  /** SANDBOX until Ondo eligibility is confirmed: numbers, no swap. */
  mode: 'SANDBOX' | 'LIVE';
  reasons: string[];
  usdcInMinor: bigint;
  priceMicros: bigint | null;
  priceStatus: 'LIVE' | 'STALE' | 'UNAVAILABLE';
  /** USDY at the redemption rate — what the USDC is worth in USDY, not what a DEX returns. */
  usdyOutMinor: bigint | null;
  minUsdyOutMinor: bigint | null;
  /**
   * What a Sui DEX returns for the same USDC right now: the USDY, its value
   * at the redemption rate, and how far short of the USDC paid that is.
   * null when the market was not checked, or had no route.
   */
  market: { usdyOutMinor: bigint; valueMinor: bigint | null; shortfallBps: number | null; providers: string[]; asOf: string } | null;
  /** Could this size be swapped on Sui near the redemption value? null: not checked. */
  fillable: boolean | null;
  apyPct: number;
  projections: Array<{ days: number; valueMinor: bigint; yieldMinor: bigint }>;
}

export function treasuryQuote(input: {
  state: KybLifecycleState;
  /** ISO alpha-2 of the business. USDY is not offered to US persons. */
  country: string | null;
  usdcInMinor: bigint;
  /** asOf: when the SOURCE observed the price. A price that cannot be aged is not priced from. */
  nav: { status: 'LIVE' | 'STALE' | 'UNAVAILABLE'; priceMicros: bigint | null; asOf?: string | null };
  apyPct: number;
  slippageBps?: number;
  ondoEligibilityConfirmed: boolean;
  /** The live Sui DEX quote for this amount, when the caller checked one. */
  market?: MarketInput | null;
}): TreasuryQuote {
  const reasons: string[] = [];
  const lane = laneAccess(input.state, 'TREASURY');
  if (!lane.allowed) reasons.push(lane.reason);
  if ((input.country ?? '').toUpperCase() === 'US') reasons.push('USDY is not offered to US persons, so it is not available to this business.');
  if (input.usdcInMinor <= 0n) reasons.push('Enter an amount above zero.');
  if (input.nav.status === 'UNAVAILABLE' || input.nav.priceMicros === null) {
    reasons.push('The USDY price is unavailable, so no swap can be priced. Splashz will not guess it.');
  } else if (!input.nav.asOf) {
    // A price with no observation time may be a placeholder (a flat $1.00
    // misprices USDY, which accrues above $1) and cannot be aged at all.
    reasons.push('The USDY price has no observation time, so it cannot be told apart from a placeholder and is not used.');
  }
  const allowed = reasons.length === 0;
  const mode: TreasuryQuote['mode'] = input.ondoEligibilityConfirmed ? 'LIVE' : 'SANDBOX';
  if (allowed && mode === 'SANDBOX') {
    // A reason a customer reads: the issuer by role, never by name, until
    // its agreement is signed (lib/partners/signed-partners.ts).
    reasons.push('Preview only: issuer eligibility for this business is not confirmed yet, so nothing is swapped.');
  }
  if (allowed && input.nav.status === 'STALE') {
    reasons.push('The USDY price is stale, so these numbers are indicative and a swap in is not offered until it updates.');
  }

  const priced = allowed && input.nav.priceMicros !== null;
  const price = input.nav.priceMicros;
  const usdyOut = priced ? usdyForUsdc(input.usdcInMinor, price as bigint) : null;
  const slippageBps = input.slippageBps ?? 50;

  // The market, when checked: what a swap would really return on Sui, valued
  // at the redemption rate, against the USDC paid for it.
  let market: TreasuryQuote['market'] = null;
  let fillable: boolean | null = null;
  if (allowed && input.market) {
    if ('unavailable' in input.market) {
      fillable = false;
      reasons.push(input.market.unavailable);
    } else {
      const valueMinor = price !== null ? usdcValueOfUsdy(input.market.usdyOutMinor, price) : null;
      const shortfallBps = valueMinor !== null && input.usdcInMinor > 0n
        ? Number(((input.usdcInMinor - valueMinor) * 10_000n) / input.usdcInMinor)
        : null;
      market = { ...input.market, valueMinor, shortfallBps };
      fillable = shortfallBps === null ? null : shortfallBps <= MAX_MARKET_SHORTFALL_BPS;
      if (fillable === false && valueMinor !== null && shortfallBps !== null) {
        reasons.push(
          `On Sui right now, ${formatUsdc(input.usdcInMinor)} USDC buys ${formatUsdc(input.market.usdyOutMinor)} USDY on the best route, ` +
          `worth ${formatUsdc(valueMinor)} USDC at the redemption rate, ${formatBps(shortfallBps)} less than you would pay. ` +
          'There is not enough USDY liquidity on Sui for this size, so Splashz would not route it.',
        );
      }
    }
  }

  // A projection starts from what the business would actually hold. When the
  // market was checked, that is the swap's value at the redemption rate —
  // never more than the USDC paid.
  const startMinor = market?.valueMinor != null && market.valueMinor < input.usdcInMinor ? market.valueMinor : input.usdcInMinor;
  return {
    allowed,
    mode,
    reasons,
    usdcInMinor: input.usdcInMinor,
    priceMicros: input.nav.priceMicros,
    priceStatus: input.nav.status,
    usdyOutMinor: usdyOut,
    // The floor a swap would enforce: from the market's own quote when there
    // is one, otherwise from the redemption rate.
    minUsdyOutMinor: market ? minReceived(market.usdyOutMinor, slippageBps) : usdyOut === null ? null : minReceived(usdyOut, slippageBps),
    market,
    fillable,
    apyPct: input.apyPct,
    projections: priced
      ? [30, 90, 365].map((days) => {
          const valueMinor = projectValue(startMinor, input.apyPct, days);
          return { days, valueMinor, yieldMinor: valueMinor - input.usdcInMinor };
        })
      : [],
  };
}

function formatBps(bps: number): string {
  return `${(bps / 100).toFixed(bps >= 1000 ? 0 : 1)}%`;
}

/** A Sui DEX quote for selling USDY back to USDC, or why there is none. */
export type RedeemMarketInput =
  | { usdcOutMinor: bigint; providers: string[]; asOf: string }
  | { unavailable: string };

export interface TreasuryRedeemQuote {
  allowed: boolean;
  /** SANDBOX until issuer eligibility is confirmed: numbers, no swap. */
  mode: 'SANDBOX' | 'LIVE';
  reasons: string[];
  usdyInMinor: bigint;
  priceMicros: bigint | null;
  priceStatus: 'LIVE' | 'STALE' | 'UNAVAILABLE';
  /** What the USDY is worth in USDC at the redemption rate. */
  usdcAtRedemptionMinor: bigint | null;
  /** What a Sui DEX returns for the USDY right now, and how far below the redemption value. */
  market: { usdcOutMinor: bigint; shortfallBps: number | null; providers: string[]; asOf: string } | null;
  fillable: boolean | null;
  minUsdcOutMinor: bigint | null;
}

/**
 * Selling USDY from the business wallet back to USDC.
 *
 * Unlike a swap in, a redemption is never locked by verification or by
 * country: a business that holds USDY can always get out of it. What stops
 * one is a price Splash cannot read, or a market too thin to pay near the
 * redemption value, and the reasons say which.
 */
export function treasuryRedeemQuote(input: {
  usdyInMinor: bigint;
  nav: { status: 'LIVE' | 'STALE' | 'UNAVAILABLE'; priceMicros: bigint | null; asOf?: string | null };
  slippageBps?: number;
  ondoEligibilityConfirmed: boolean;
  market?: RedeemMarketInput | null;
}): TreasuryRedeemQuote {
  const reasons: string[] = [];
  if (input.usdyInMinor <= 0n) reasons.push('Enter an amount above zero.');
  if (input.nav.status === 'UNAVAILABLE' || input.nav.priceMicros === null) {
    reasons.push('The USDY price is unavailable, so no redemption can be priced. Splashz will not guess it.');
  } else if (!input.nav.asOf) {
    reasons.push('The USDY price has no observation time, so it cannot be told apart from a placeholder.');
  }
  const allowed = reasons.length === 0;
  const mode: TreasuryRedeemQuote['mode'] = input.ondoEligibilityConfirmed ? 'LIVE' : 'SANDBOX';
  if (allowed && mode === 'SANDBOX') reasons.push('Preview only: issuer eligibility for this business is not confirmed yet, so nothing is swapped.');
  if (allowed && input.nav.status === 'STALE') reasons.push('The USDY price is stale, so the redemption-rate figure is indicative. The Sui market figure and the least you agree to receive are what bind a redemption.');

  const price = allowed ? input.nav.priceMicros : null;
  const atRedemption = price !== null ? usdcValueOfUsdy(input.usdyInMinor, price) : null;
  const slippageBps = input.slippageBps ?? 50;

  let market: TreasuryRedeemQuote['market'] = null;
  let fillable: boolean | null = null;
  if (allowed && input.market) {
    if ('unavailable' in input.market) {
      fillable = false;
      reasons.push(input.market.unavailable);
    } else {
      const shortfallBps = atRedemption !== null && atRedemption > 0n
        ? Number(((atRedemption - input.market.usdcOutMinor) * 10_000n) / atRedemption)
        : null;
      market = { ...input.market, shortfallBps };
      fillable = shortfallBps === null ? null : shortfallBps <= MAX_MARKET_SHORTFALL_BPS;
      if (fillable === false && atRedemption !== null && shortfallBps !== null) {
        reasons.push(
          `On Sui right now, ${formatUsdc(input.usdyInMinor)} USDY sells for ${formatUsdc(input.market.usdcOutMinor)} USDC on the best route, ` +
          `${formatBps(shortfallBps)} below its redemption value of ${formatUsdc(atRedemption)} USDC. ` +
          'There is not enough liquidity on Sui for this size, so Splashz would not route it.',
        );
      }
    }
  }
  return {
    allowed,
    mode,
    reasons,
    usdyInMinor: input.usdyInMinor,
    priceMicros: input.nav.priceMicros,
    priceStatus: input.nav.status,
    usdcAtRedemptionMinor: atRedemption,
    market,
    fillable,
    minUsdcOutMinor: market ? minReceived(market.usdcOutMinor, slippageBps) : atRedemption === null ? null : minReceived(atRedemption, slippageBps),
  };
}
