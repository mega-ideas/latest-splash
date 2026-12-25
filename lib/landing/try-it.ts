/**
 * The landing's "Try a payment" widget, as data (Jade design, `renderVals` in
 * design/Jade.dc.html and the phone rules in BRIEF §6).
 *
 * Client-safe and pure. Every fee comes from the fee schedule the page reads
 * from the FeeConfig in force (handed down as wire data), never a typed rate;
 * the "open an account" threshold comes from the second-approval default in
 * lib/transfer/plan.ts, handed down by the server page.
 */
import { FEES_OFF_NOTICE, formatUsdc, kindPrice, rateRange } from '../fees/copy.ts';
import { FEE_KIND, splashFee, type FeeKind, type FeeSchedule } from '../fees/schedule.ts';
import { LANE_FLAG, ONE_CLICK_ORIGINS as ALL_ORIGINS, PRICE_EXPOSED_LIMITS, type OriginKind } from '../funding/near-origins.ts';

/**
 * The landing cannot see a server's switches, so a chain that is a lane of
 * its own (LANE_FLAG: BNB Chain, Ethereum) is not offered here until it opens to all.
 */
const ONE_CLICK_ORIGINS = ALL_ORIGINS.filter((o) => !LANE_FLAG[o.chain]);
import { takenSuiHeldStables } from '../funding/sui-stablecoins.ts';

/**
 * The networks a dollar coin is taken on from another wallet through NEAR
 * Intents, straight from the product's own list (lib/funding/near-origins.ts).
 * Coins whose price moves come through TRY_MOVING_COINS below.
 */
function networksOf(token: string, kind: OriginKind = 'stable'): string[] {
  return [...new Set(ONE_CLICK_ORIGINS.filter((o) => o.token === token && o.kind === kind).map((o) => o.chainLabel))];
}

/**
 * USDC that Circle moves to Sui (CCTP), as its own route beside NEAR Intents.
 * Each chain is one the Add funds lane builds a burn for (EVM_BURN_CHAINS in
 * lib/funding/cctp-evm-burn.ts); a test keeps the two in step.
 */
export const TRY_CIRCLE_CHAINS: ReadonlyArray<{ chain: 'ETHEREUM' | 'BASE'; label: string }> = [
  { chain: 'ETHEREUM', label: 'Ethereum' },
  { chain: 'BASE', label: 'Base' },
];
const CIRCLE_NETWORKS = TRY_CIRCLE_CHAINS.map((c) => c.label);

const COIN_NAME: Record<string, string> = { USDG: 'Global Dollar' };

/**
 * More stablecoins a payer can send, beyond USDT and USDC, from the product's
 * own lists and nothing else:
 *  - the other coins the Add funds lane takes by NEAR Intents
 *    (ONE_CLICK_ORIGINS), on the networks it takes them on. They become USDC
 *    on the way in (`kept: false`);
 *  - the dollar coins issued on Sui that the wallet keeps as they are
 *    (takenSuiHeldStables in lib/funding/sui-stablecoins.ts; a paused coin is
 *    left out), on Sui only (`kept: true`).
 */
export type TryMoreCoinDef = { id: string; name: string; peg: 'USD'; networks: readonly string[]; kept: boolean };
export const TRY_MORE_COINS: ReadonlyArray<TryMoreCoinDef> = [
  ...[...new Set(ONE_CLICK_ORIGINS.filter((o) => o.kind === 'stable').map((o) => o.token))]
    .filter((t) => t !== 'USDC' && t !== 'USDT')
    .map((t) => ({ id: t, name: COIN_NAME[t] ?? t, peg: 'USD' as const, networks: networksOf(t), kept: false })),
  ...takenSuiHeldStables().map((c) => ({ id: c.symbol, name: c.name, peg: 'USD' as const, networks: ['Sui'], kept: true })),
];

/**
 * The best known coins whose price moves, of those the product takes (Sky,
 * 23 Dec 2026). Each becomes USDC on the way in, at a rate only a live quote
 * can give, so the widget writes the dollar value and never a coin amount. The
 * names are chosen here; the networks come from the product's list, and a coin
 * it stops taking leaves the widget.
 */
export const TRY_MOVING_COINS: ReadonlyArray<{ id: string; name: string; networks: readonly string[] }> = [
  { id: 'SOL', name: 'Solana' },
  { id: 'ETH', name: 'Ether' },
  { id: 'TRX', name: 'Tron' },
  { id: 'ARB', name: 'Arbitrum' },
]
  .map((c) => ({ ...c, networks: networksOf(c.id, 'volatile') }))
  .filter((c) => c.networks.length > 0);

/** Does this coin's price move? */
export function tryCoinMoves(coin: TryCoin): boolean {
  return TRY_MOVING_COINS.some((c) => c.id === coin);
}

/** The most USDC one top-up in such a coin may bring in: the product's own limit. */
export const TRY_MOVING_MAX_MINOR = PRICE_EXPOSED_LIMITS.volatile.maxOutMinor;

/** A coin issued on Sui that arrives in the Splash wallet and stays that coin. */
export function tryKeptOnSui(coin: TryCoin): boolean {
  return TRY_MORE_COINS.some((c) => c.id === coin && c.kept);
}

export type TryMoreCoin = string;
export type TryCoin = 'USDC' | 'USDT' | TryMoreCoin;
export type TryFrom = 'splash' | 'any';
export type TryTo = 'biz' | 'wallet' | 'bank';

export const TRY_COINS: ReadonlyArray<{
  id: 'USDC' | 'USDT' | 'MYRC';
  label: string;
  soon?: boolean;
}> = [
  { id: 'USDC', label: 'USDC' },
  { id: 'USDT', label: 'USDT' },
  // MYRC is shown, never picked: "Soon" (status words, BRIEF §2).
  { id: 'MYRC', label: 'MYRC', soon: true },
];

/**
 * Networks per coin when paying from another wallet, from the same list the
 * product takes money in by. USDC already on Sui needs no route. BTC is not
 * offered: the product does not take it yet.
 */
export const TRY_NETWORKS: Readonly<Record<TryCoin, readonly string[]>> = {
  USDC: ['Sui', ...networksOf('USDC'), ...CIRCLE_NETWORKS],
  USDT: networksOf('USDT'),
  ...Object.fromEntries([...TRY_MORE_COINS, ...TRY_MOVING_COINS].map((c): [string, readonly string[]] => [c.id, c.networks])),
};

/** How a coin on a network reaches the Splash wallet: already there, through NEAR Intents, or moved by Circle. */
export type TryRoute = 'sui' | 'near' | 'circle';

export function tryRouteOf(coin: TryCoin, network: string): TryRoute {
  if ((coin === 'USDC' || tryKeptOnSui(coin)) && network === 'Sui') return 'sui';
  if (coin === 'USDC' && CIRCLE_NETWORKS.includes(network)) return 'circle';
  return 'near';
}

/** A coin's networks, grouped by the route that brings them in, in the order shown. */
export function tryNetworkGroups(coin: TryCoin): Array<{ route: TryRoute; label: string; networks: string[] }> {
  const groups: Array<{ route: TryRoute; label: string; networks: string[] }> = [
    { route: 'sui', label: 'Already on Sui', networks: [] },
    { route: 'near', label: 'Through NEAR Intents', networks: [] },
    { route: 'circle', label: 'Via Circle (CCTP)', networks: [] },
  ];
  for (const n of TRY_NETWORKS[coin] ?? []) groups.find((g) => g.route === tryRouteOf(coin, n))!.networks.push(n);
  return groups.filter((g) => g.networks.length > 0);
}

/** The peg of a coin that has one. Ask tryCoinMoves first. */
export function tryCoinPeg(coin: TryCoin): 'USD' | 'EUR' {
  return TRY_MORE_COINS.find((c) => c.id === coin)?.peg ?? 'USD';
}

export const TRY_AMOUNTS = [1_000, 5_000, 25_000] as const;

const USDC = 1_000_000n;

/**
 * A typed amount: digits and at most one decimal point, two decimals at most.
 * Returns whole USDC minor units, or null for anything else (empty included).
 */
export function parseTryAmount(raw: string): bigint | null {
  const s = raw.replace(/,/g, '').trim();
  if (!/^\d{1,12}(\.\d{0,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  return BigInt(whole) * USDC + BigInt(frac.padEnd(2, '0')) * 10_000n;
}

/** What a phone keyboard may leave in the field: digits, one point, two decimals. */
export function cleanTryAmountInput(raw: string): string {
  let out = raw.replace(/[^\d.]/g, '');
  const dot = out.indexOf('.');
  if (dot >= 0)
    out =
      out.slice(0, dot + 1) +
      out
        .slice(dot + 1)
        .replace(/\./g, '')
        .slice(0, 2);
  return out.slice(0, 15);
}

export type TryState = {
  coin: TryCoin;
  from: TryFrom;
  network: string;
  amountMinor: bigint;
  to: TryTo;
  /** A typed amount (the phone field). Above the threshold it asks for an account instead of quoting. */
  typed?: boolean;
};

export type TryResult = {
  fee: string;
  feeNote: string;
  arrives: string;
  route: string;
  approvals: string;
  cta: string;
  /** Above the threshold: the fee is replaced and the button opens an account. */
  overThreshold: boolean;
  converts: boolean;
};

const DEST: Record<TryTo, string> = {
  biz: 'lands with the Splash business or user',
  wallet: 'goes out to their wallet on Sui',
  bank: 'a payout partner pays their bank',
};

export function tryPayment(s: TryState, { schedule, feesOn, thresholdMinor }: { schedule: FeeSchedule; feesOn: boolean; thresholdMinor: bigint }): TryResult {
  const network = TRY_NETWORKS[s.coin].includes(s.network) ? s.network : TRY_NETWORKS[s.coin][0];
  const via = s.from === 'any' ? tryRouteOf(s.coin, network) : 'sui';
  // USDC that Circle moves stays USDC: it is moved, not converted.
  const converts = via === 'near';
  const moved = via === 'circle';
  const overThreshold = s.amountMinor > thresholdMinor;
  const moves = tryCoinMoves(s.coin);
  const fee = (kind: number) =>
    feesOn
      ? splashFee({
          kind,
          principalMinor: s.amountMinor,
          discountBps: 0,
          schedule,
        })
      : 0n;
  const usdc = (minor: bigint) => (minor === 0n ? 'Free' : `${formatUsdc(minor)} USDC`);

  let feeText: string;
  let feeNote: string;
  let arrives: string;
  if (s.to === 'biz') {
    feeText = usdc(fee(FEE_KIND.SPLASH_BUSINESS));
    feeNote =
      kindPrice(schedule, FEE_KIND.SPLASH_BUSINESS) === 'Free'
        ? 'Free between Splash businesses and users'
        : `${kindPrice(schedule, FEE_KIND.SPLASH_BUSINESS)} between Splash businesses`;
    arrives = 'In seconds';
  } else if (s.to === 'wallet') {
    // Paying out goes to a wallet on Sui. Other chains are not open yet (Soon).
    feeText = usdc(fee(FEE_KIND.WALLET));
    feeNote = `${kindPrice(schedule, FEE_KIND.WALLET)} to a Sui wallet. Other chains soon.`;
    arrives = 'In seconds';
  } else {
    feeText = feesOn ? `${usdc(fee(FEE_KIND.BANK_PAYOUT))} + partner quote` : 'Partner quote';
    feeNote = "The payout partner's fee is shown separately before you approve";
    arrives = 'From Q1 2027';
  }
  if ((converts || moved) && s.to !== 'bank') arrives = 'In a few minutes';
  if (!feesOn && s.to === 'wallet') feeNote = FEES_OFF_NOTICE;

  const src = `${s.coin}${s.from === 'any' ? ` from your own wallet on ${network}` : ' in your Splash wallet'}`;
  // A coin issued on Sui is kept as it is; Splash pays out in USDC only, from the USDC balance.
  const route = tryKeptOnSui(s.coin)
    ? `${src} lands in your Splash wallet and stays ${s.coin}. Payments go out in USDC, from your USDC balance: settles on Sui, then ${DEST[s.to]}.`
    : converts
    ? `${src} becomes USDC through NEAR Intents${moves ? ', at a live rate you see before you send' : ''}, settles on Sui, then ${DEST[s.to]}.`
    : moved
      ? `${src} moves to Sui by Circle's CCTP, settles on Sui, then ${DEST[s.to]}.`
      : `Settles on Sui, then ${DEST[s.to]}.`;
  const approvals = overThreshold
    ? `Above ${formatUsdc(thresholdMinor).replace(/\.00$/, '')} USDC, a second owner approves`
    : s.to === 'biz'
      ? 'Your spending rule covers it'
      : '1 owner approves';

  if (moves && s.amountMinor > TRY_MOVING_MAX_MINOR) {
    const most = formatUsdc(TRY_MOVING_MAX_MINOR).replace(/\.00$/, '');
    return {
      fee: `Up to ${most} USDC at a time`,
      feeNote: `The price of ${s.coin} moves, so one payment in it brings in ${most} USDC at most. A stablecoin can bring in more.`,
      arrives,
      route,
      approvals,
      cta: 'Open an account',
      overThreshold,
      converts,
    };
  }
  if (overThreshold && s.typed) {
    return {
      fee: 'Open an account',
      feeNote: 'Open an account to see the fee for a payment this size.',
      arrives,
      route,
      approvals,
      cta: 'Open an account',
      overThreshold,
      converts,
    };
  }
  return {
    fee: feeText,
    feeNote,
    arrives,
    route,
    approvals,
    cta: s.to === 'bank' ? 'Join the bank payout list' : 'Approve and send',
    overThreshold,
    converts,
  };
}

/** The proof fee on a payment to a Sui wallet, in USDC, as the schedule will charge it once fees start. */
export function proofFeeOf(schedule: FeeSchedule, amountMinor: bigint): string {
  return `${formatUsdc(splashFee({ kind: FEE_KIND.WALLET, principalMinor: amountMinor, discountBps: 0, schedule }))} USDC`;
}

/** The pay-to options. The wallet line carries the schedule's own rate. */
export function tryPayToOptions(schedule: FeeSchedule, feesOn: boolean) {
  const biz = kindPrice(schedule, FEE_KIND.SPLASH_BUSINESS);
  return [
    {
      id: 'biz' as const,
      label: 'A Splash business or user',
      sub: `${biz} · in seconds`,
      short: biz,
      tag: 'Ready',
    },
    {
      id: 'wallet' as const,
      label: 'A wallet on Sui',
      sub: `${feesOn ? `From ${rateRange(schedule[FEE_KIND.WALLET])}` : 'No Splash fee yet'} · in seconds`,
      short: feesOn ? `From ${rateRange(schedule[FEE_KIND.WALLET])}` : 'No fee yet',
      tag: 'Ready',
    },
    {
      id: 'bank' as const,
      label: 'A bank account',
      sub: 'PHP or IDR · partner quote',
      short: 'Q1 2027',
      tag: 'Q1 2027',
    },
  ];
}

/**
 * The sample payee for each route (design copy; obviously sample businesses).
 * `record` is what the payment's receipt in History shows; no numbers.
 */
export const TRY_PAYEE: Record<TryTo, { initials: string; name: string; sub: string; check: string; record: string }> = {
  biz: {
    initials: 'KT',
    name: 'Kinabalu Trading Co.',
    sub: '@kinabalu-trading · verified business',
    check: 'Name checked when they joined',
    record: 'Receipt in History: payee, amount, fee, who approved and the Sui transaction',
  },
  wallet: {
    initials: 'MF',
    name: 'Manila Freight Corp.',
    sub: '0x5b7e…41ac · USDC on Sui',
    check: 'Travel rule details go with it',
    record: 'Receipt in History: wallet address, amount, fee, who approved and the Sui transaction',
  },
  bank: {
    initials: 'PN',
    name: 'PT Nusantara Logistik',
    sub: 'Bank account ··7890 · IDR',
    check: 'Paid by a payout partner',
    record: "Receipt in History: the partner's quote and payout reference, beside who approved",
  },
};

export type FeeRow = {
  payment: string;
  arrives: string;
  status: 'Ready' | 'Q1 2027' | 'Soon';
  fee: string;
  note?: string;
};

/**
 * The landing's Fees table: what Splash charges today, from the schedule in
 * force. While the FeeConfig's fees are off, a paid kind says so and its note
 * gives the price that applies once fees start, from the same schedule.
 */
export function landingFeeRows(schedule: FeeSchedule, feesOn: boolean): FeeRow[] {
  const off = (kind: FeeKind) => (feesOn ? undefined : `Then ${kindPrice(schedule, kind)}, after 24 hours' public notice.`);
  return [
    {
      payment: 'Splash business or user',
      arrives: 'In seconds',
      status: 'Ready',
      fee: kindPrice(schedule, FEE_KIND.SPLASH_BUSINESS),
    },
    {
      payment: 'To a Sui wallet',
      arrives: 'In seconds',
      status: 'Ready',
      fee: feesOn ? kindPrice(schedule, FEE_KIND.WALLET) : 'No Splash fee yet',
      note: off(FEE_KIND.WALLET),
    },
    {
      payment: 'To a wallet on another chain',
      arrives: 'Seconds to minutes',
      status: 'Soon',
      fee: feesOn ? kindPrice(schedule, FEE_KIND.CROSS_CHAIN) : 'No Splash fee yet',
      note: off(FEE_KIND.CROSS_CHAIN),
    },
    {
      payment: 'Paid in from any wallet',
      arrives: 'In a few minutes',
      status: 'Ready',
      fee: 'No Splash fee',
      note: "The route's own fee is shown before you send.",
    },
    {
      payment: 'To a bank',
      arrives: 'Shown before you approve',
      status: 'Q1 2027',
      fee: feesOn ? kindPrice(schedule, FEE_KIND.BANK_PAYOUT) : 'No Splash fee yet',
      note: [off(FEE_KIND.BANK_PAYOUT), "Plus the payout partner's quote, passed through at cost."].filter(Boolean).join(' '),
    },
    {
      payment: 'Network cost',
      arrives: 'Not applicable',
      status: 'Ready',
      fee: 'Included, paid in USDC',
    },
  ];
}

/** The short price on the "Any wallet on Sui" lane. Other chains are Soon. */
export function anyWalletPrice(schedule: FeeSchedule, feesOn: boolean): string {
  if (!feesOn) return 'No Splash fee yet';
  return `${rateRange(schedule[FEE_KIND.WALLET])} · other chains soon`;
}
