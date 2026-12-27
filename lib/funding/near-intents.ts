/**
 * NEAR Intents' 1Click Swap API, as far as funding needs it: a token on
 * another chain in, USDC on Sui out, delivered to the business's own wallet.
 * This file is the wire format only: it builds a quote request and reads the
 * route's answers. It asks nothing of the network and holds no key.
 *
 * Source: docs.near-intents.org (OpenAPI 0.1.10) and live answers from
 * https://1click.chaindefuser.com on 2026-12-19. The fixtures in
 * tests/fixtures are those answers.
 *
 * What the route promises, and does not:
 *   amountOut      an estimate. It is not a locked rate.
 *   minAmountOut   the least it will deliver. Below it, it refunds.
 *   deadline       two dates (NEAR's developers, 22 Dec 2026). The one asked
 *                  for is when refunds start. The one answered is 72 hours
 *                  later: the address goes dead then, and money sent after
 *                  "may be lost". Splash closes at the one it asked for
 *                  (closesAt), and keeps the later one only to follow a refund.
 *   EXACT_INPUT    less than `amount` arrives: refunded after the deadline,
 *                  less `refundFee`. More arrives: the extra is refunded.
 *
 * The route gives no sender. Its status names the origin transaction; who
 * sent it is read from that chain (lib/funding/tron.ts) before a deposit can
 * clear.
 *
 * The route's signature on a quote is checked in near-intents-signature.ts,
 * before a price or a deposit address is shown (lib/server/funding-near.ts).
 */

import { fromBase58 } from '@mysten/sui/utils';

import { evmChecksumHolds } from '../payments/cctp.ts';
import { CHAIN_LABEL, isEvmOriginChain, isPriceExposed, ONE_CLICK_ASSETS, ONE_CLICK_ORIGINS, oneClickOriginOf as originDefOf, PRICE_EXPOSED_LIMITS, type OneClickOrigin, type OriginChain, type OriginKind } from './near-origins.ts';
import { isTronAddress } from './tron.ts';

export { ONE_CLICK_ASSETS, ONE_CLICK_ORIGINS, type OneClickOrigin, type OriginChain } from './near-origins.ts';

export const ONE_CLICK_BASE_URL = 'https://1click.chaindefuser.com';

export function oneClickOriginOf(chain: unknown, token: unknown): OneClickOrigin | null {
  return originDefOf(chain, token)?.id ?? null;
}

/**
 * An EVM account address: 0x and 40 hex digits, never the zero address. A
 * mixed-case address carries its EIP-55 checksum in its letter case and must
 * pass it; an all-lower or all-upper one carries none and is taken as typed.
 */
export function isEvmAddress(value: unknown): value is string {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) return false;
  const body = value.slice(2);
  if (/^0{40}$/.test(body)) return false;
  if (body === body.toLowerCase() || body === body.toUpperCase()) return true;
  return evmChecksumHolds(body);
}

/** Whether `address` is an address on `chain`. */
export function isChainAddress(chain: OriginChain, address: unknown): address is string {
  if (chain === 'TRON') return isTronAddress(address);
  if (chain === 'SOLANA') return isSolanaAddress(address);
  return isEvmOriginChain(chain) && isEvmAddress(address);
}

/** A Solana account address: 32 bytes in base58. */
export function isSolanaAddress(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false;
  try {
    return fromBase58(value).length === 32;
  } catch {
    return false;
  }
}

/** Whether `address` is an address on the chain `origin` is sent from. */
export function isOriginAddress(origin: OneClickOrigin, address: unknown): address is string {
  return isChainAddress(ONE_CLICK_ASSETS[origin].chain, address);
}

/** An account at NEAR Intents: a named NEAR account, or an implicit one in hex. */
export function isIntentsAccount(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 2 && value.length <= 64 && /^(0x[0-9a-f]{40}|[0-9a-f]{64}|[a-z0-9]+([._-][a-z0-9]+)*)$/.test(value);
}

function originOfAsset(assetId: string): OneClickOrigin | null {
  return ONE_CLICK_ORIGINS.find((o) => ONE_CLICK_ASSETS[o.id].assetId === assetId)?.id ?? null;
}

/** Most slippage Splash will ask for, in basis points: the same ceiling every swap route has. */
export const ONE_CLICK_MAX_SLIPPAGE_BPS = 300;
/** How long a deposit address stays open. The route's default is about ten minutes; a person sending by hand needs longer. */
export const ONE_CLICK_DEPOSIT_WINDOW_MS = 30 * 60 * 1000;

export class OneClickError extends Error {
  readonly code: 'bad_request' | 'below_minimum' | 'route_refused' | 'bad_answer' | 'mismatch';
  /** The route's stated minimum in whole US dollars, when its refusal named one. */
  readonly minimumUsd: number | null;
  constructor(message: string, code: OneClickError['code'], minimumUsd: number | null = null) {
    super(message);
    this.name = 'OneClickError';
    this.code = code;
    this.minimumUsd = minimumUsd;
  }
}

export type OneClickQuoteInput = {
  /** true asks for a price only: no deposit address is made and nothing is committed. */
  dry: boolean;
  origin: OneClickOrigin;
  /** In the origin token's smallest unit. */
  amountIn: bigint;
  /** The business's own Sui wallet. Read from the chain by the caller, never from a request. */
  recipient: string;
  /** Where the route sends money back to, on the origin chain. The business's own proven wallet there. */
  refundTo: string;
  slippageBps: number;
  /** When the deposit address closes. */
  deadline: Date;
  now: Date;
};

/**
 * When Splash stops taking money for a quote: the deadline it asked for, never
 * the later one the route answers with. Money sent between the two is
 * refunded instead of converted. An earlier answer from the route wins.
 */
export function closesAt(asked: Date, answered: Date): Date {
  return answered.getTime() < asked.getTime() ? answered : asked;
}

export type OneClickQuoteRequest = {
  dry: boolean;
  swapType: 'EXACT_INPUT';
  slippageTolerance: number;
  originAsset: string;
  /** INTENTS: paid from the business's own receiving account at the route (lib/funding/receiving-account.ts). */
  depositType: 'ORIGIN_CHAIN' | 'INTENTS';
  destinationAsset: string;
  amount: string;
  refundTo: string;
  refundType: 'ORIGIN_CHAIN' | 'INTENTS';
  recipient: string;
  recipientType: 'DESTINATION_CHAIN';
  deadline: string;
};

const SUI_ADDRESS = /^0x[0-9a-f]{64}$/;

/**
 * The quote request for one top-up. Everything the route could be steered by
 * is fixed here: the destination is USDC on Sui at `recipient`, delivered on
 * chain (never left in an account at the route), refunds go back on the
 * origin chain, and no fee for Splash is attached.
 */
export function buildOneClickQuoteRequest(input: OneClickQuoteInput): OneClickQuoteRequest {
  if (input.amountIn <= 0n) throw new OneClickError('The amount must be more than zero.', 'bad_request');
  if (!SUI_ADDRESS.test(input.recipient) || /^0x0{64}$/.test(input.recipient)) throw new OneClickError('The destination is not a Sui wallet address.', 'bad_request');
  if (!ONE_CLICK_ORIGINS.some((o) => o.id === input.origin)) throw new OneClickError('That coin is not one this route takes.', 'bad_request');
  if (!isOriginAddress(input.origin, input.refundTo)) throw new OneClickError(`The refund address is not a ${CHAIN_LABEL[ONE_CLICK_ASSETS[input.origin].chain]} address.`, 'bad_request');
  if (!Number.isInteger(input.slippageBps) || input.slippageBps < 0 || input.slippageBps > ONE_CLICK_MAX_SLIPPAGE_BPS) {
    throw new OneClickError(`Slippage must be 0 to ${ONE_CLICK_MAX_SLIPPAGE_BPS / 100}%.`, 'bad_request');
  }
  if (!(input.deadline.getTime() > input.now.getTime())) throw new OneClickError('The deadline has already passed.', 'bad_request');
  return {
    dry: input.dry,
    swapType: 'EXACT_INPUT',
    slippageTolerance: input.slippageBps,
    originAsset: ONE_CLICK_ASSETS[input.origin].assetId,
    depositType: 'ORIGIN_CHAIN',
    destinationAsset: ONE_CLICK_ASSETS.SUI_USDC.assetId,
    amount: input.amountIn.toString(),
    refundTo: input.refundTo,
    refundType: 'ORIGIN_CHAIN',
    recipient: input.recipient,
    recipientType: 'DESTINATION_CHAIN',
    deadline: input.deadline.toISOString(),
  };
}

export type OneClickQuote = {
  dry: boolean;
  amountIn: bigint;
  /** USDC (minor units) the route expects to deliver. An estimate. */
  estimatedOutMinor: bigint;
  /** The least it will deliver. */
  minOutMinor: bigint;
  /** What the route keeps from a refund, in the origin token's smallest unit. */
  refundFeeIn: bigint | null;
  timeEstimateSeconds: number | null;
  /** The route's own dollar values of what goes in and what comes out, when it gives them. Used to see a thin market, never to price a fee. */
  amountInUsd: number | null;
  amountOutUsd: number | null;
  /** Present only on a quote that is not dry. On the origin chain. */
  depositAddress: string | null;
  deadline: Date | null;
  /** The route's own signature, timestamp and id for this quote. Kept whole with the top-up: they settle a dispute. */
  signature: string;
  timestamp: string;
  correlationId: string;
};

function amount(value: unknown, name: string): bigint {
  if (typeof value !== 'string' || !/^\d{1,40}$/.test(value)) throw new OneClickError(`The route's answer had no usable ${name}.`, 'bad_answer');
  return BigInt(value);
}

/** A dollar value the route states as a decimal string, or null when it gives none that reads. */
function usd(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{1,15}(\.\d{1,18})?$/.test(value)) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Whether a quote for a coin whose price moves may be taken, under the limits
 * in near-origins.ts PRICE_EXPOSED_LIMITS: at most the kind's USDC out, and
 * no more of the coin's dollar value lost than its cap. Without the route's
 * dollar values the market cannot be seen, so no price is made. Null: fine.
 * A move of money already in the receiving account skips the size cap
 * (`cap: false`): refusing it would only leave the coin's price exposed.
 */
export function priceExposureRefusal(kind: OriginKind, label: string, q: Pick<OneClickQuote, 'estimatedOutMinor' | 'amountInUsd' | 'amountOutUsd'>, opts: { cap?: boolean } = {}): OneClickError | null {
  if (!isPriceExposed(kind)) return null;
  const limit = PRICE_EXPOSED_LIMITS[kind];
  if (opts.cap !== false && q.estimatedOutMinor > limit.maxOutMinor) {
    const most = (limit.maxOutMinor / 1_000_000n).toLocaleString('en-US');
    return new OneClickError(`One top-up of ${label} may bring in at most ${most} USDC, because its price moves. Send less, or split it.`, 'bad_request');
  }
  if (q.amountInUsd === null || q.amountOutUsd === null || q.amountInUsd <= 0) {
    return new OneClickError(`The route gave no dollar value for ${label}, so its market cannot be checked. No price was made.`, 'bad_answer');
  }
  const lossBps = ((q.amountInUsd - q.amountOutUsd) / q.amountInUsd) * 10_000;
  if (lossBps > limit.maxValueLossBps) {
    return new OneClickError(`The market for ${label} is too thin for this amount: the route would deliver much less than it is worth. Send less, or try later.`, 'bad_request');
  }
  return null;
}

function text(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value || value.length > 2048) throw new OneClickError(`The route's answer had no usable ${name}.`, 'bad_answer');
  return value;
}

/**
 * Read a quote, and refuse it unless it is the quote that was asked for.
 * The route echoes the request back; each field that decides where money
 * goes is compared with what was sent, so an answer for another wallet,
 * another token or another amount is never shown as this top-up's price.
 */
export function parseOneClickQuote(body: unknown, sent: OneClickQuoteRequest): OneClickQuote {
  if (!body || typeof body !== 'object') throw new OneClickError('The route gave no answer that can be read.', 'bad_answer');
  const b = body as { quote?: Record<string, unknown>; quoteRequest?: Record<string, unknown>; signature?: unknown; timestamp?: unknown; correlationId?: unknown };
  const q = b.quote;
  const echo = b.quoteRequest;
  if (!q || typeof q !== 'object' || !echo || typeof echo !== 'object') throw new OneClickError('The route gave no answer that can be read.', 'bad_answer');
  for (const field of ['dry', 'swapType', 'originAsset', 'depositType', 'destinationAsset', 'amount', 'refundTo', 'refundType', 'recipient', 'recipientType'] as const) {
    if (echo[field] !== sent[field]) throw new OneClickError(`The route answered for a different ${field} than was asked.`, 'mismatch');
  }
  const amountIn = amount(q.amountIn, 'amount in');
  if (amountIn !== BigInt(sent.amount)) throw new OneClickError('The route answered for a different amount than was asked.', 'mismatch');
  const estimatedOutMinor = amount(q.amountOut, 'amount out');
  const minOutMinor = amount(q.minAmountOut, 'least amount out');
  if (minOutMinor <= 0n || minOutMinor > estimatedOutMinor) throw new OneClickError('The route\'s least amount does not fit its estimate.', 'bad_answer');
  let depositAddress: string | null = null;
  let deadline: Date | null = null;
  if (!sent.dry) {
    depositAddress = text(q.depositAddress, 'deposit address');
    const origin = originOfAsset(sent.originAsset);
    if (sent.depositType === 'INTENTS') {
      // Paid inside the route, from the receiving account: the address is an account there, not one on a chain.
      if (!isIntentsAccount(depositAddress)) throw new OneClickError('The route\'s deposit account cannot be read.', 'bad_answer');
    } else if (!origin || !isOriginAddress(origin, depositAddress)) throw new OneClickError('The route\'s deposit address is not an address on the chain the money is sent from.', 'bad_answer');
    // A memo would have to travel with the payment; a plain token transfer from a wallet cannot be relied on to carry one.
    if (q.depositMemo != null && q.depositMemo !== '') throw new OneClickError('The route asked for a memo, which this top-up cannot send.', 'bad_answer');
    deadline = new Date(text(q.deadline, 'deadline'));
    if (Number.isNaN(deadline.getTime())) throw new OneClickError('The route\'s deadline cannot be read.', 'bad_answer');
  }
  return {
    dry: sent.dry,
    amountIn,
    estimatedOutMinor,
    minOutMinor,
    refundFeeIn: q.refundFee == null ? null : amount(q.refundFee, 'refund fee'),
    timeEstimateSeconds: typeof q.timeEstimate === 'number' && Number.isFinite(q.timeEstimate) && q.timeEstimate >= 0 ? q.timeEstimate : null,
    amountInUsd: usd(q.amountInUsd),
    amountOutUsd: usd(q.amountOutUsd),
    depositAddress,
    deadline,
    signature: text(b.signature, 'signature'),
    timestamp: text(b.timestamp, 'timestamp'),
    correlationId: text(b.correlationId, 'id'),
  };
}

/**
 * A refusal from the route (HTTP 400 with a `message`), as an error Splash
 * can show. The route's words are not passed on: they are its own, written
 * for developers. Only a stated minimum is lifted out of them.
 */
export function oneClickRefusal(status: number, body: unknown): OneClickError {
  const message = body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string' ? (body as { message: string }).message : '';
  const minimum = /minimum swap amount is \$\s?([\d,]+(?:\.\d+)?)/i.exec(message);
  if (minimum) {
    const usd = Number(minimum[1].replace(/,/g, ''));
    if (Number.isFinite(usd) && usd > 0) {
      // Counted in US dollars at the coin's price: 100 USDT at 0.9992 is refused, 100.09 passes (NEAR's developers, 22 Dec 2026). One percent more clears it.
      const enough = Math.ceil(usd + usd / 100);
      return new OneClickError(`The route's minimum for this is ${usd.toLocaleString('en-US')} US dollars at the coin's current price. A dollar coin can be worth slightly less than a dollar, so enter about ${enough.toLocaleString('en-US')} US dollars' worth or more.`, 'below_minimum', usd);
    }
  }
  return new OneClickError(`The route refused this request (${status}). No price was made.`, 'route_refused');
}

// ─── Status ─────────────────────────────────────────────────────────────────

export const ONE_CLICK_STATUSES = ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING', 'SUCCESS', 'REFUNDED', 'FAILED'] as const;
export type OneClickStatus = (typeof ONE_CLICK_STATUSES)[number];

export type OneClickExecution = {
  status: OneClickStatus;
  updatedAt: string;
  /** Transaction ids on the chain the money came from. Who sent it is read there, not here. */
  originTxIds: string[];
  /** Transaction digests on Sui that delivered the USDC. */
  destinationTxIds: string[];
  depositedIn: bigint | null;
  deliveredOutMinor: bigint | null;
  refundedIn: bigint | null;
  refundReason: string | null;
};

function hashes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => (v && typeof v === 'object' ? (v as { hash?: unknown }).hash : null)).filter((h): h is string => typeof h === 'string' && h.length > 0 && h.length <= 128);
}

function optionalAmount(value: unknown): bigint | null {
  return typeof value === 'string' && /^\d{1,40}$/.test(value) ? BigInt(value) : null;
}

export function parseOneClickExecution(body: unknown): OneClickExecution {
  if (!body || typeof body !== 'object') throw new OneClickError('The route gave no status that can be read.', 'bad_answer');
  const b = body as { status?: unknown; updatedAt?: unknown; swapDetails?: Record<string, unknown> };
  if (typeof b.status !== 'string' || !(ONE_CLICK_STATUSES as readonly string[]).includes(b.status)) throw new OneClickError('The route gave a status Splashz does not know.', 'bad_answer');
  const d = b.swapDetails && typeof b.swapDetails === 'object' ? b.swapDetails : {};
  return {
    status: b.status as OneClickStatus,
    updatedAt: typeof b.updatedAt === 'string' ? b.updatedAt : '',
    originTxIds: hashes(d.originChainTxHashes),
    destinationTxIds: hashes(d.destinationChainTxHashes),
    depositedIn: optionalAmount(d.depositedAmount),
    deliveredOutMinor: optionalAmount(d.amountOut),
    refundedIn: optionalAmount(d.refundedAmount),
    refundReason: typeof d.refundReason === 'string' && d.refundReason ? d.refundReason.slice(0, 200) : null,
  };
}

/**
 * Where a top-up stands, in Splash's own words. The route saying SUCCESS
 * means it delivered; it does not mean the money is spendable. That is
 * decided after the sender is read from the origin chain and screened.
 */
export type RouteStage = 'waiting' | 'seen' | 'short' | 'converting' | 'delivered' | 'refunded' | 'failed';

export function routeStage(status: OneClickStatus): RouteStage {
  switch (status) {
    case 'PENDING_DEPOSIT':
      return 'waiting';
    case 'KNOWN_DEPOSIT_TX':
      return 'seen';
    case 'INCOMPLETE_DEPOSIT':
      return 'short';
    case 'PROCESSING':
      return 'converting';
    case 'SUCCESS':
      return 'delivered';
    case 'REFUNDED':
      return 'refunded';
    case 'FAILED':
      return 'failed';
  }
}

/** A status after which the route does nothing more by itself. */
export function routeStageIsFinal(stage: RouteStage): boolean {
  return stage === 'delivered' || stage === 'refunded' || stage === 'failed';
}
