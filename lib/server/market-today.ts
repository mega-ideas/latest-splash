/**
 * Market today (Home, Sky 20 Dec 2026): a few prices a business paying in
 * USDC watches, each from a source the app already reads, each with where it
 * came from and when. Nothing here is a default, a constant or a sandbox
 * figure. A price that could not be read says so and carries no number.
 *
 *   USDC peg     DeepBook V3 on Sui, the same reading settlement checks
 *                (lib/server/peg.ts): USDC against the most traded dollar
 *                stablecoin book, its mid and how far it sits from 1.
 *   USDY price   Ondo's own USDYOracleWrapper on Ethereum
 *                (lib/server/ondo-oracle.ts, through lib/server/usdy.ts), with
 *                the time the oracle says the price applies to. A hand-set
 *                USDY_REDEMPTION_USD is configuration, not a market reading,
 *                and is not shown.
 *   USDC to PHP, USDC to IDR
 *                the payout partner's own quote for a reference amount, the
 *                same quote a payment gets (lib/server/landing-quote.ts). A
 *                sandbox partner's rate is never shown here, in any runtime.
 *                Not on Home for now (Sky, 28 Dec 2026: stablecoins first);
 *                Withdraw shows the bank rate instead. BANK_RATES_ON_HOME.
 *
 * Left out, because the app has no source for them: USD to MYR, SGD, THB and
 * VND (pilot routes with no partner quote), and a USDT price in dollars
 * (nothing on Sui prices in dollars without an oracle).
 *
 * Each source is cached on its own (the peg 30 s, partner rates 60 s, the
 * oracle 5 min), so Home's visitors cost the upstreams one read per window.
 */
import { QUOTABLE_ROUTES, type QuotableCurrency } from '@/lib/landing/routes';
import { payoutPartner } from '@/lib/payouts/registry';
import { landingQuote } from '@/lib/server/landing-quote';
import { getPegStatus, type PegStatus } from '@/lib/server/peg';
import { labelFor } from '@/lib/server/signed-partners';
import { getUsdyRedemptionPrice, navPriceUsd, type NavReading } from '@/lib/server/usdy';

export type MarketItem = {
  id: string;
  label: string;
  /** 'ok' carries a value; 'unavailable' carries a reason and no value. */
  state: 'ok' | 'unavailable';
  value: string | null;
  unit: string | null;
  /** One short line under the value: how far from the peg, how old, what amount. */
  detail: string | null;
  /** 'good' and 'warn' only where the reading itself says so (on or off the peg, a stale price). */
  tone: 'good' | 'warn' | 'plain';
  source: string;
  /** When the source observed or quoted it, ISO. Null when there is no reading. */
  asOf: string | null;
};

export type MarketToday = { generatedAt: string; items: MarketItem[]; leftOut: string[] };

/** What 1,000 USDC is quoted at: the rate a partner gives depends on the amount, so the amount is said. */
export const REFERENCE_USDC_MINOR = 1_000n * 1_000_000n;

export const LEFT_OUT = ['USD to MYR, SGD, THB and VND: pilot routes, no partner quote to read', 'USDT in dollars: no dollar price on Sui without an oracle'];

/** PHP and IDR on Home. Off while Splashz starts with stablecoins only. */
export const BANK_RATES_ON_HOME = false;

const TTL = { peg: 30_000, fx: 60_000, usdy: 5 * 60_000 } as const;

export type MarketDeps = {
  peg: () => Promise<PegStatus & { asOf?: string | null }>;
  usdy: () => Promise<NavReading>;
  fx: (currency: QuotableCurrency) => Promise<{ rate: string | null; sandbox: boolean }>;
  partnerLabel: (currency: QuotableCurrency) => string;
  now: () => Date;
};

export function liveMarketDeps(): MarketDeps {
  return {
    peg: () => getPegStatus(),
    usdy: () => getUsdyRedemptionPrice(),
    fx: async (currency) => {
      const route = QUOTABLE_ROUTES.find((r) => r.currency === currency)!;
      // sandboxAllowed false: a sandbox partner's made-up rate never reaches Home.
      return landingQuote({ currency, amountMinor: REFERENCE_USDC_MINOR }, { partner: () => payoutPartner(route.partner), sandboxAllowed: false, partnerLabel: labelFor(route.partner) });
    },
    partnerLabel: (currency) => labelFor(QUOTABLE_ROUTES.find((r) => r.currency === currency)!.partner),
    now: () => new Date(),
  };
}

type Slot<T> = { at: number; value: Promise<T> };
const slots = new Map<string, Slot<unknown>>();

/** One read per key per window; a read that failed is not kept, so the next visit tries again. */
function cached<T>(key: string, ttlMs: number, nowMs: number, read: () => Promise<T>): Promise<T> {
  const hit = slots.get(key) as Slot<T> | undefined;
  if (hit && nowMs - hit.at < ttlMs) return hit.value;
  const value = read();
  slots.set(key, { at: nowMs, value });
  value.catch(() => slots.delete(key));
  return value;
}

/** For tests: forget every cached reading. */
export function clearMarketCache() {
  slots.clear();
}

function pegItem(peg: (PegStatus & { asOf?: string | null }) | null, at: string): MarketItem {
  const base = { id: 'usdc-peg', label: 'USDC peg', unit: null, source: 'DeepBook order book on Sui' } as const;
  const book = peg?.deepbook;
  if (!peg || !book || book.source !== 'deepbook' || !Number.isFinite(book.midPrice)) {
    return { ...base, state: 'unavailable', value: null, detail: 'DeepBook did not answer, so the peg is not measured right now.', tone: 'plain', asOf: null };
  }
  const pair = book.pair.replace('_', '/');
  return {
    ...base,
    state: 'ok',
    value: book.midPrice.toFixed(4),
    detail: `${pair} mid, ${book.deviationBps} bps from 1. ${book.pegged ? 'On the peg.' : 'Off the peg: payments wait until it is back.'}`,
    tone: book.pegged ? 'good' : 'warn',
    asOf: peg.asOf ?? at,
  };
}

function usdyItem(nav: NavReading | null): MarketItem {
  const base = { id: 'usdy', label: 'USDY price', unit: 'USD', source: "Ondo's USDY price oracle" } as const;
  // Only Ondo's own oracle is a market reading; a configured price is not shown here.
  if (!nav || nav.priceMicros === null || !nav.source.startsWith('ondo:') || nav.status === 'UNAVAILABLE' || !nav.asOf) {
    return { ...base, state: 'unavailable', value: null, detail: "Ondo's oracle did not answer, so there is no price to show.", tone: 'plain', asOf: null };
  }
  const stale = nav.status === 'STALE';
  return {
    ...base,
    state: 'ok',
    value: navPriceUsd(nav.priceMicros),
    detail: stale ? 'The last price the oracle published; it is more than 6 hours old.' : 'What one USDY is worth, as Ondo publishes it.',
    tone: stale ? 'warn' : 'plain',
    asOf: nav.asOf,
  };
}

function fxItem(currency: QuotableCurrency, quote: { rate: string | null; sandbox: boolean } | null, who: string, at: string): MarketItem {
  const who1 = who.charAt(0).toUpperCase() + who.slice(1);
  const base = { id: `fx-${currency}`, label: `USDC to ${currency}`, unit: `${currency} per USDC`, source: `${who1}, quoted for 1,000 USDC` } as const;
  if (!quote || quote.sandbox || quote.rate === null || !(Number(quote.rate) > 0)) {
    return { ...base, state: 'unavailable', value: null, detail: 'Not quoted right now. A payment gets its rate when you send.', tone: 'plain', asOf: null };
  }
  return { ...base, state: 'ok', value: quote.rate, detail: 'The rate a payment to a bank would get now, after the partner\u2019s spread.', tone: 'plain', asOf: at };
}

export async function marketToday(deps: MarketDeps = liveMarketDeps(), bankRates: boolean = BANK_RATES_ON_HOME): Promise<MarketToday> {
  const routes = bankRates ? QUOTABLE_ROUTES : [];
  const now = deps.now();
  const nowMs = now.getTime();
  const at = now.toISOString();
  const settle = <T>(p: Promise<T>) => p.then((v) => v, () => null);
  const [peg, nav, ...fx] = await Promise.all([
    settle(cached('peg', TTL.peg, nowMs, async () => ({ ...(await deps.peg()), readAt: at }))),
    settle(cached('usdy', TTL.usdy, nowMs, deps.usdy)),
    ...routes.map((r) => settle(cached(`fx:${r.currency}`, TTL.fx, nowMs, async () => ({ ...(await deps.fx(r.currency)), readAt: at })))),
  ]);
  return {
    generatedAt: at,
    items: [
      pegItem(peg, (peg as { readAt?: string } | null)?.readAt ?? at),
      usdyItem(nav),
      ...routes.map((r, i) => fxItem(r.currency, fx[i], deps.partnerLabel(r.currency), (fx[i] as { readAt?: string } | null)?.readAt ?? at)),
    ],
    leftOut: LEFT_OUT,
  };
}
