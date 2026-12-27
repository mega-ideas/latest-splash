/**
 * The facts content/help.ts answers from, read from the code that enforces
 * them: the prices the public site shows (publicPrices), the networks whose
 * switches are on, the standard limits, the batch size and the support
 * address. Zeke and the Support page use it, so neither types its own.
 *
 * Server only.
 */
import { BRAND, named } from '../../content/brand.ts';
import type { HelpFacts } from '../../content/help.ts';
import { treasuryCustodyRefusal, treasuryRedemptionText } from '../agent/zeke-lane-guard.ts';
import { BATCH_MAX_PAYMENTS } from '../batch/sheet.ts';
import { formatRate, formatUsdc, formatUsdcBound, kindPrice, pricingLine } from '../fees/copy.ts';
import { publicPrices } from '../fees/fee-config.ts';
import { FEE_CEILING_BPS, FEE_KIND, splashFee, type FeeKind, type FeeSchedule } from '../fees/schedule.ts';
import { CHAIN_LABEL, CHECKED_LANES, ONE_CLICK_ORIGINS, originReadable } from '../funding/near-origins.ts';
import { bankPrice } from '../landing/bank-price.ts';
import { DEFAULT_LIMITS } from '../limits/rules.ts';
import { nearBscPayoutEnabled } from '../payouts/near-bsc.ts';
import { gaslessEnabled } from '../payments/stablecoin-lane.ts';
import { DEFAULT_SECOND_APPROVAL_MINOR } from '../transfer/plan.ts';
import { launchScope } from './launch-scope.ts';

/**
 * Splashz holds no balance for a business (v2 D9), so there is no figure to
 * read out. Zeke's answer about a balance.
 */
export const NO_SPLASH_BALANCE =
  "Splashz holds no balance for your business, so I have no figure of my own to show. Your USDC and USDY are in your business's own Splashz Wallet, read from Sui on the Wallet and Treasury pages.";

/** Money out to a wallet just saved waits this long (founder's decision, 27 Dec 2026). */
export const NEW_WALLET_WAIT_HOURS = 24;

/** The currencies bank payouts open with, and when (founder, 26 Dec 2026). */
export const BANK_PAYOUT_CURRENCIES = ['ringgit', 'rupiah'] as const;
export const BANK_PAYOUTS_OPEN = 'the first quarter of 2027';

type Env = Record<string, string | undefined>;

const isOn = (env: Env, name: string) => (env[name] ?? '').trim().toLowerCase() === 'true';

const CCTP_CHAINS: ReadonlyArray<[flag: string, chain: string]> = [
  ['FUNDING_CCTP_ETHEREUM_ENABLED', 'Ethereum'],
  ['FUNDING_CCTP_BASE_ENABLED', 'Base'],
  ['FUNDING_CCTP_ARBITRUM_ENABLED', 'Arbitrum'],
  ['FUNDING_CCTP_SOLANA_ENABLED', 'Solana'],
];

/** Coins and networks switched on for Add money, other than USDC on Sui. */
function openOrigins(env: Env): Array<{ token: string; chain: string; note?: string }> {
  const near = isOn(env, 'FUNDING_NEAR_INTENTS_ENABLED')
    ? ONE_CLICK_ORIGINS.filter((o) => originReadable(o.id, env, new Set(CHECKED_LANES))).map((o) => ({ token: o.token, chain: o.chainLabel, note: o.note }))
    : [];
  const circle = CCTP_CHAINS.filter(([flag]) => isOn(env, flag)).map(([, chain]) => ({ token: 'USDC', chain }));
  return [...near, ...circle];
}

/** Networks that are slow to make a payment final, with the minutes their own note states. */
function slowChains(origins: ReturnType<typeof openOrigins>): Array<{ chain: string; minutes: string }> {
  const found = new Map<string, string>();
  for (const origin of origins) {
    const minutes = origin.note?.match(/takes about (\d+) minutes/)?.[1];
    if (minutes) found.set(origin.chain, minutes);
  }
  return [...found].map(([chain, minutes]) => ({ chain, minutes }));
}

/** The dollar amount a question names, in USDC minor units, or null. "5,000 USDC", "5.000 USDC", "5k usd". */
export function amountIn(message: string): bigint | null {
  const match = message.match(/(\d{1,3}(?:[.,]\d{3})+|\d+)(?:\.(\d{1,2}))?\s?(k)?\s?(?:usdc|usdt|usd|dollars?)/i);
  if (!match) return null;
  const whole = BigInt(match[1].replace(/[.,]/g, '')) * (match[3] ? 1000n : 1n);
  const minor = whole * 1_000_000n + BigInt((match[2] ?? '').padEnd(6, '0'));
  return minor > 0n && minor <= 1_000_000_000_000_000n ? minor : null;
}

function amountSentence(schedule: FeeSchedule, feesOn: boolean, amount: bigint): string {
  const fee = (kind: FeeKind) => `${formatUsdc(splashFee({ kind, principalMinor: amount, discountBps: 0, schedule }))} USDC`;
  const lead = feesOn ? '' : `No ${BRAND.name} fee is charged yet. Once fees start: `;
  return `${lead}On ${formatUsdcBound(amount)} USDC the ${BRAND.name} fee is ${fee(FEE_KIND.WALLET)} to a Sui wallet, `
    + `${fee(FEE_KIND.EXCHANGE)} to an exchange or a wallet on another network, and ${fee(FEE_KIND.BANK_PAYOUT)} to a bank before the off-ramp quote. Between ${BRAND.name} businesses it is ${fee(FEE_KIND.SPLASH_BUSINESS)}.`;
}

export async function helpFacts({ message = '', env = process.env }: { message?: string; env?: NodeJS.ProcessEnv } = {}): Promise<HelpFacts> {
  const { schedule, feesOn } = await publicPrices(env);
  const origins = openOrigins(env);
  const bank = bankPrice(schedule);
  const amount = amountIn(message);
  const stablecoin = launchScope() === 'stablecoin';
  const near = isOn(env, 'FUNDING_NEAR_INTENTS_ENABLED');
  // IDRX and MYRC are changed in the business's own wallet, on mainnet only (lib/server/funding-coin-swap.ts).
  const swaps = near && (env.SUI_NETWORK ?? '').trim().toLowerCase() === 'mainnet';
  return {
    priceLine: named(pricingLine(schedule, { feesOn })),
    businessPrice: kindPrice(schedule, FEE_KIND.SPLASH_BUSINESS),
    feesOn,
    walletPrice: kindPrice(schedule, FEE_KIND.WALLET),
    outsidePrice: kindPrice(schedule, FEE_KIND.EXCHANGE),
    bankPrice: kindPrice(schedule, FEE_KIND.BANK_PAYOUT),
    bankFrom: bank.from,
    bankAllIn: bank.allIn,
    ceiling: formatRate(FEE_CEILING_BPS),
    amountExample: amount === null ? null : amountSentence(schedule, feesOn, amount),
    home: 'Sui',
    homeCoin: 'SUI',
    gasless: gaslessEnabled(env),
    origins: origins.map(({ token, chain }) => ({ token, chain })),
    slow: slowChains(origins),
    localCoins: [
      { name: 'MYRC', open: swaps && isOn(env, 'FUNDING_MYRC_ENABLED') },
      { name: 'IDRX', open: swaps && isOn(env, 'FUNDING_IDRX_ENABLED') },
    ],
    otherChainPayoutOpen: nearBscPayoutEnabled(env),
    otherChain: CHAIN_LABEL.BSC,
    limits: {
      perPayment: `${formatUsdcBound(DEFAULT_LIMITS.per_payment)} USDC`,
      daily: `${formatUsdcBound(DEFAULT_LIMITS.daily)} USDC`,
      monthly: `${formatUsdcBound(DEFAULT_LIMITS.monthly)} USDC`,
      days: DEFAULT_LIMITS.days.toString(),
    },
    secondApproval: `${formatUsdcBound(DEFAULT_SECOND_APPROVAL_MINOR)} USDC`,
    batchMax: BATCH_MAX_PAYMENTS,
    newWalletWaitHours: NEW_WALLET_WAIT_HOURS,
    bankCurrencies: BANK_PAYOUT_CURRENCIES,
    bankOpens: BANK_PAYOUTS_OPEN,
    launchStablecoin: stablecoin,
    supportEmail: BRAND.supportEmail,
    noBalance: NO_SPLASH_BALANCE,
    treasury: treasuryCustodyRefusal(),
    treasuryRedemption: treasuryRedemptionText(env),
    treasuryOpen: !stablecoin,
  };
}
