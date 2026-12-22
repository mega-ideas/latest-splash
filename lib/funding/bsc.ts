/**
 * BNB Chain (BSC, chain id 56) in the NEAR Intents top-up lane: pure helpers.
 * No I/O, no key, no Node module.
 *
 * The coins, the node and the lane switch are in near-origins.ts, beside the
 * other EVM chains: BNB Chain is read by the same EVM path as Arbitrum
 * (lib/server/funding-near-origin.ts), and an address there is checked by the
 * same EIP-55 rule (near-intents.ts isEvmAddress). What is BNB Chain's own is
 * here: the check that the route's live token list still names the coins
 * Splash takes there, and its 18 decimals against USDC's 6 on Sui.
 */
import { ONE_CLICK_ASSETS, ROUTE_CHAIN } from './near-origins.ts';

export const BSC_CHAIN_ID = 56;
/** USDT and USDC on BNB Chain both have 18 decimals. USDC on Sui has 6. */
export const BSC_STABLE_DECIMALS = 18;

/** The route assets Splash takes on BNB Chain. Both must pass the token list check, or neither is offered. */
export const BSC_ROUTE_ASSETS = [ONE_CLICK_ASSETS.BSC_USDT, ONE_CLICK_ASSETS.BSC_USDC] as const;

export type BscTokenListCheck = { ok: true; assetIds: string[] } | { ok: false; reason: string };

type TokenEntry = { assetId?: unknown; blockchain?: unknown; symbol?: unknown; decimals?: unknown; contractAddress?: unknown };

/**
 * Whether the route's token list (the parsed body of GET /v0/tokens) still
 * names each BNB Chain coin Splash takes: its exact asset id, once, on
 * `bsc`, not marked DEPRECATED, with 18 decimals and the expected token
 * contract. Any difference refuses the lane, with the reason.
 */
export function checkBscTokenList(body: unknown): BscTokenListCheck {
  if (!Array.isArray(body)) return { ok: false, reason: 'The route\'s token list could not be read.' };
  for (const want of BSC_ROUTE_ASSETS) {
    const name = `${want.symbol} on BNB Chain (${want.assetId})`;
    const found = body.filter((t): t is TokenEntry => Boolean(t) && typeof t === 'object' && (t as TokenEntry).assetId === want.assetId);
    if (found.length === 0) return { ok: false, reason: `${name} is not on the route's token list.` };
    if (found.length > 1) return { ok: false, reason: `${name} is on the route's token list more than once.` };
    const [t] = found;
    if (t.blockchain !== ROUTE_CHAIN.BSC) return { ok: false, reason: `${name} is listed on another chain than ${ROUTE_CHAIN.BSC}.` };
    if (typeof t.symbol !== 'string' || /deprecated/i.test(t.symbol)) return { ok: false, reason: `${name} is marked DEPRECATED on the route's token list.` };
    if (t.symbol.trim().toUpperCase() !== want.symbol) return { ok: false, reason: `${name} is listed as ${t.symbol.slice(0, 40)}, not ${want.symbol}.` };
    if (t.decimals !== BSC_STABLE_DECIMALS) return { ok: false, reason: `${name} is listed with ${String(t.decimals).slice(0, 10)} decimals, not ${BSC_STABLE_DECIMALS}.` };
    if (typeof t.contractAddress !== 'string' || t.contractAddress.toLowerCase() !== want.contract) return { ok: false, reason: `${name} is listed with another token contract than ${want.contract}.` };
  }
  return { ok: true, assetIds: BSC_ROUTE_ASSETS.map((a) => a.assetId) };
}

/**
 * An amount of a dollar coin with `decimals`, in USDC's 6, exactly. Null when
 * it does not fit 6 decimals (any remainder below one USDC minor unit is
 * refused, never cut off), or is below zero.
 * Bigint only: no floating point.
 */
export function exactSixDecimals(amount: bigint, decimals: number): bigint | null {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36 || amount < 0n) return null;
  if (decimals <= 6) return amount * 10n ** BigInt(6 - decimals);
  const step = 10n ** BigInt(decimals - 6);
  return amount % step === 0n ? amount / step : null;
}

/** BNB Chain USDT or USDC (18 decimals) as USDC minor units on Sui (6), or null when it does not round trip. */
export function bscToUsdcMinor(units: bigint): bigint | null {
  return exactSixDecimals(units, BSC_STABLE_DECIMALS);
}

/** USDC minor units (6 decimals) as BNB Chain USDT or USDC units (18). Always exact. */
export function usdcMinorToBsc(minor: bigint): bigint {
  if (minor < 0n) throw new RangeError('An amount cannot be below zero.');
  return minor * 10n ** BigInt(BSC_STABLE_DECIMALS - 6);
}

/** A decimal amount as typed ("2000", "0.000001") in BNB Chain units, or null when it is not one. Up to 18 decimal places. */
export function parseBscAmount(text: unknown): bigint | null {
  const s = typeof text === 'string' ? text.trim() : '';
  const m = /^(\d{1,15})(?:\.(\d{1,18}))?$/.exec(s);
  if (!m) return null;
  return BigInt(m[1]) * 10n ** BigInt(BSC_STABLE_DECIMALS) + BigInt((m[2] ?? '').padEnd(BSC_STABLE_DECIMALS, '0'));
}

/** BNB Chain units as a plain decimal, with no trailing zeros. */
export function formatBscAmount(units: bigint): string {
  if (units < 0n) throw new RangeError('An amount cannot be below zero.');
  const one = 10n ** BigInt(BSC_STABLE_DECIMALS);
  const frac = (units % one).toString().padStart(BSC_STABLE_DECIMALS, '0').replace(/0+$/, '');
  return frac ? `${units / one}.${frac}` : `${units / one}`;
}
