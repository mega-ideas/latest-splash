/**
 * Paying a supplier on BNB Chain (BSC, chain id 56) through NEAR Intents
 * 1Click (BSC build spec section 5). The business's Sui wallet pays USDC to the
 * deposit address of a quote; the route delivers USDT or USDC to the
 * supplier's own address on BNB Chain. This file is the route as a payout
 * partner: the quote request (payout direction), reading the route's answers,
 * and the adapter with the partner verbs (quote, createPayout, status,
 * returnOrReverse). It holds no key and reads no setting but the flag; the
 * route itself is lib/server/funding-near.ts's, the same one funding uses.
 *
 * What is fixed here, whatever a request says:
 *   origin       USDC on Sui (SUI_USDC, 6 decimals), paid on chain (ORIGIN_CHAIN).
 *   destination  USDT or USDC on BNB Chain (18 decimals), delivered on chain to
 *                the supplier (DESTINATION_CHAIN). EXACT_INPUT.
 *   refund       back on Sui (ORIGIN_CHAIN) to the business's own Sui wallet,
 *                the wallet that sends. Never a typed address, never the
 *                passkey account (decision B, 22 Dec 2026).
 *   deadline     Splash's own: now plus PAYOUT_NEAR_BSC_QUOTE_WINDOW_MINUTES.
 *                The route answers with a later one of its own; that is kept,
 *                and never enforced in place of Splash's (decision C).
 *
 * What the route says is a claim. "SUCCESS" is not "paid": a payout is paid
 * only once Splash has read the delivery on BNB Chain itself
 * (lib/payouts/bsc-delivery.ts). The route has no webhook (docs.near-intents.org,
 * 1Click status is polled), so handleWebhook refuses everything.
 */
import { normalizeSuiAddress } from '@mysten/sui/utils';
import { keccak_256 } from '@noble/hashes/sha3.js';

import { BSC_CHAIN_ID, BSC_STABLE_DECIMALS } from '../funding/bsc.ts';
import { isEvmAddress, OneClickError, parseOneClickExecution, parseOneClickQuote, type OneClickExecution, type OneClickQuoteRequest } from '../funding/near-intents.ts';
import { verifyOneClickQuote } from '../funding/near-intents-signature.ts';
import { CHAIN_LABEL, ONE_CLICK_ASSETS } from '../funding/near-origins.ts';
import { isProductionRuntime } from '../server/runtime-mode.ts';
import { PayoutPartnerUnavailable, WebhookRejected } from './partner.ts';

export const NEAR_BSC_PARTNER_ID = 'near_bsc' as const;
/** Said on every screen and receipt, in plain words. */
export const BNB_CHAIN = CHAIN_LABEL.BSC;
export const BSC_TOKENS = ['USDT', 'USDC'] as const;
export type BscToken = (typeof BSC_TOKENS)[number];
export const isBscToken = (v: unknown): v is BscToken => v === 'USDT' || v === 'USDC';

/** The route's asset on BNB Chain for each token, and its token contract there (lower case). */
export const BSC_TOKEN_ASSET: Readonly<Record<BscToken, { assetId: string; contract: string; decimals: number }>> = {
  USDT: { assetId: ONE_CLICK_ASSETS.BSC_USDT.assetId, contract: ONE_CLICK_ASSETS.BSC_USDT.contract, decimals: ONE_CLICK_ASSETS.BSC_USDT.decimals },
  USDC: { assetId: ONE_CLICK_ASSETS.BSC_USDC.assetId, contract: ONE_CLICK_ASSETS.BSC_USDC.contract, decimals: ONE_CLICK_ASSETS.BSC_USDC.decimals },
};

/** Stable to stable: the route may deliver at most this much under its estimate before it refunds instead. */
export const PAYOUT_SLIPPAGE_BPS = 50;
export const QUOTE_WINDOW_DEFAULT_MINUTES = 1440;
const QUOTE_WINDOW_MIN = 5;
/** A signing request stays open at most a day (lib/server/wallet-signing.ts), so the price cannot stand longer. */
const QUOTE_WINDOW_MAX = 1440;

/** Splash's own deadline for a price, in milliseconds from when it is asked. */
export function quoteWindowMs(env: Record<string, string | undefined>): number {
  const raw = (env.PAYOUT_NEAR_BSC_QUOTE_WINDOW_MINUTES ?? '').trim();
  const n = raw === '' ? QUOTE_WINDOW_DEFAULT_MINUTES : Number(raw);
  const minutes = Number.isInteger(n) ? Math.min(QUOTE_WINDOW_MAX, Math.max(QUOTE_WINDOW_MIN, n)) : QUOTE_WINDOW_DEFAULT_MINUTES;
  return minutes * 60_000;
}

/** Off unless the server switches it on. */
export function nearBscPayoutEnabled(env: Record<string, string | undefined>): boolean {
  return (env.PAYOUT_NEAR_BSC_ENABLED ?? '').trim().toLowerCase() === 'true';
}

// ─── Addresses ──────────────────────────────────────────────────────────────

/** A supplier's BNB Chain address as typed, checked (EIP-55 when mixed case) and in lower case, or null. */
export function supplierAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  return isEvmAddress(raw) ? raw.toLowerCase() : null;
}

/** The address as shown: with its EIP-55 checksum in the letter case. */
export function checksumAddress(address: string): string {
  const body = address.slice(2).toLowerCase();
  const hash = keccakHex(body);
  let out = '0x';
  for (let i = 0; i < body.length; i += 1) out += Number.parseInt(hash[i], 16) >= 8 ? body[i].toUpperCase() : body[i];
  return out;
}

function keccakHex(text: string): string {
  return Buffer.from(keccak_256(new TextEncoder().encode(text))).toString('hex');
}

const SUI_ADDRESS = /^0x[0-9a-f]{64}$/;

// ─── Ownership proof (EIP-191 personal_sign) ────────────────────────────────

export const PROOF_WINDOW_MS = 30 * 60_000;

/**
 * What the supplier signs with the address to prove it is theirs. It names
 * the business, the address, the chain, a one-time nonce and when it stops
 * counting, so a signature for one business or one address proves nothing
 * for another.
 */
export function proofChallengeText(input: { orgId: string; recipientId: string; address: string; nonce: string; expiresAt: Date }): string {
  return [
    'Splashz: prove this address on BNB Chain is yours.',
    `Address: ${checksumAddress(input.address)}`,
    `Chain: BNB Chain (chain id ${BSC_CHAIN_ID})`,
    `For business: ${input.orgId}`,
    `Recipient: ${input.recipientId}`,
    `Nonce: ${input.nonce}`,
    `Valid until: ${input.expiresAt.toISOString()}`,
    'Signing this moves no money and approves nothing.',
  ].join('\n');
}

/** A 65-byte signature written as 0x + 130 hex, or null. */
export function signatureBytes(value: unknown): Uint8Array | null {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(value.trim())) return null;
  return new Uint8Array(Buffer.from(value.trim().slice(2), 'hex'));
}

// ─── The quote request, payout direction ────────────────────────────────────

export type PayoutQuoteInput = {
  /** true asks for a price only: no deposit address is made. */
  dry: boolean;
  token: BscToken;
  /** USDC on Sui, minor units (6 decimals). Exactly what the Sui payment pays the deposit address. */
  amountMinor: bigint;
  /** The supplier's address on BNB Chain. */
  supplier: string;
  /** The business's own Sui wallet: it sends, and the route refunds to it. */
  refundTo: string;
  /** Splash's own deadline. */
  deadline: Date;
  now: Date;
};

/**
 * The quote request for one payout. Separate from funding's
 * buildOneClickQuoteRequest (which is Sui-bound only); the same wire shape,
 * the other way round. Everything the route could be steered by is fixed.
 */
export function buildPayoutQuoteRequest(input: PayoutQuoteInput): OneClickQuoteRequest {
  if (input.amountMinor <= 0n) throw new OneClickError('The amount must be more than zero.', 'bad_request');
  if (!isBscToken(input.token)) throw new OneClickError('A supplier on BNB Chain is paid USDT or USDC.', 'bad_request');
  const supplier = supplierAddress(input.supplier);
  if (!supplier) throw new OneClickError('The supplier address is not a BNB Chain address.', 'bad_request');
  const refundTo = typeof input.refundTo === 'string' ? input.refundTo.trim().toLowerCase() : '';
  if (!SUI_ADDRESS.test(refundTo) || /^0x0{64}$/.test(refundTo)) throw new OneClickError("The refund address is not the business's Sui wallet.", 'bad_request');
  if (!(input.deadline.getTime() > input.now.getTime())) throw new OneClickError('The deadline has already passed.', 'bad_request');
  return {
    dry: input.dry,
    swapType: 'EXACT_INPUT',
    slippageTolerance: PAYOUT_SLIPPAGE_BPS,
    originAsset: ONE_CLICK_ASSETS.SUI_USDC.assetId,
    depositType: 'ORIGIN_CHAIN',
    destinationAsset: BSC_TOKEN_ASSET[input.token].assetId,
    amount: input.amountMinor.toString(),
    refundTo: normalizeSuiAddress(refundTo),
    refundType: 'ORIGIN_CHAIN',
    recipient: supplier,
    recipientType: 'DESTINATION_CHAIN',
    deadline: input.deadline.toISOString(),
  };
}

export type PayoutQuote = {
  dry: boolean;
  token: BscToken;
  amountMinor: bigint;
  /** On BNB Chain, in the token's smallest unit (18 decimals). An estimate. */
  amountOutUnits: bigint;
  /** The least the route delivers. Below it, it refunds. */
  minAmountOutUnits: bigint;
  /** Units of the token per one USDC, in millionths (rounded down). */
  rateMicro: bigint;
  timeEstimateSeconds: number | null;
  /** The quote's deposit address, on Sui. Null on a dry quote. */
  depositAddress: string | null;
  /** The route's own deadline: later than Splash's. Kept, not enforced. */
  routeDeadline: Date | null;
  /** The route's signature, timestamp and id. Kept whole: they settle a dispute. */
  signature: string;
  timestamp: string;
  correlationId: string;
  request: OneClickQuoteRequest;
};

/** Units of the token (18 decimals) per USDC (6), in millionths. */
export function rateMicroOf(amountMinor: bigint, amountOutUnits: bigint): bigint {
  if (amountMinor <= 0n) return 0n;
  return amountOutUnits / (amountMinor * 10n ** BigInt(BSC_STABLE_DECIMALS - 12));
}

/**
 * Read a payout quote, and refuse it unless it is the quote asked for. The
 * echo checks (asset, amount, recipient, refundTo, types) are funding's
 * parseOneClickQuote; the parts that differ on a payout (a deposit address on
 * Sui, not on the chain the money is sent to) are read here.
 */
export function parsePayoutQuote(body: unknown, sent: OneClickQuoteRequest, token: BscToken): PayoutQuote {
  if (!body || typeof body !== 'object') throw new OneClickError('The route gave no answer that can be read.', 'bad_answer');
  const b = body as { quote?: Record<string, unknown>; quoteRequest?: Record<string, unknown> };
  if (!b.quote || typeof b.quote !== 'object' || !b.quoteRequest || typeof b.quoteRequest !== 'object') throw new OneClickError('The route gave no answer that can be read.', 'bad_answer');
  if (b.quoteRequest.dry !== sent.dry) throw new OneClickError('The route answered for a different dry than was asked.', 'mismatch');
  if (b.quoteRequest.destinationAsset !== BSC_TOKEN_ASSET[token].assetId) throw new OneClickError('The route answered for a different token than was asked.', 'mismatch');
  // Funding's reader, as for a price only: it checks the echo and the amounts.
  const read = parseOneClickQuote({ ...b, quoteRequest: { ...b.quoteRequest, dry: true } }, { ...sent, dry: true });
  let depositAddress: string | null = null;
  let routeDeadline: Date | null = null;
  if (!sent.dry) {
    const raw = typeof b.quote.depositAddress === 'string' ? b.quote.depositAddress.trim().toLowerCase() : '';
    if (!SUI_ADDRESS.test(raw) || /^0x0{64}$/.test(raw)) throw new OneClickError("The route's deposit address is not a Sui address.", 'bad_answer');
    if (b.quote.depositMemo != null && b.quote.depositMemo !== '') throw new OneClickError('The route asked for a memo, which a Sui payment cannot carry.', 'bad_answer');
    depositAddress = normalizeSuiAddress(raw);
    routeDeadline = new Date(typeof b.quote.deadline === 'string' ? b.quote.deadline : '');
    if (Number.isNaN(routeDeadline.getTime())) throw new OneClickError("The route's deadline cannot be read.", 'bad_answer');
  }
  return {
    dry: sent.dry,
    token,
    amountMinor: read.amountIn,
    amountOutUnits: read.estimatedOutMinor,
    minAmountOutUnits: read.minOutMinor,
    rateMicro: rateMicroOf(read.amountIn, read.estimatedOutMinor),
    timeEstimateSeconds: read.timeEstimateSeconds,
    depositAddress,
    routeDeadline,
    signature: read.signature,
    timestamp: read.timestamp,
    correlationId: read.correlationId,
    request: sent,
  };
}

// ─── What the route says ────────────────────────────────────────────────────

/**
 * The route's word on a payout, and no more than its word. `delivered` is a
 * claim to be read on BNB Chain; `refunded` is a claim to be read on Sui.
 */
export type RouteClaim =
  | { claim: 'waiting' | 'seen' | 'converting' | 'short'; execution: OneClickExecution }
  | { claim: 'delivered'; execution: OneClickExecution; deliveryTxHashes: string[] }
  | { claim: 'refunded' | 'failed'; execution: OneClickExecution };

export function routeClaim(execution: OneClickExecution): RouteClaim {
  switch (execution.status) {
    case 'PENDING_DEPOSIT':
      return { claim: 'waiting', execution };
    case 'KNOWN_DEPOSIT_TX':
      return { claim: 'seen', execution };
    case 'INCOMPLETE_DEPOSIT':
      return { claim: 'short', execution };
    case 'PROCESSING':
      return { claim: 'converting', execution };
    case 'SUCCESS':
      // The hashes on BNB Chain the route says delivered it: 0x + 64 hex only.
      return { claim: 'delivered', execution, deliveryTxHashes: execution.destinationTxIds.map((h) => h.toLowerCase()).filter((h) => /^0x[0-9a-f]{64}$/.test(h)) };
    case 'REFUNDED':
      return { claim: 'refunded', execution };
    default:
      return { claim: 'failed', execution };
  }
}

// ─── The adapter ────────────────────────────────────────────────────────────

/** The route, as funding wires it (lib/server/funding-near.ts NearRoute). */
export interface NearRouteLike {
  quote(request: OneClickQuoteRequest): Promise<unknown>;
  status(depositAddress: string): Promise<unknown | null>;
}

/**
 * The payout-partner verbs for a chain payout (lib/payouts/partner.ts names
 * them for a bank payout; a chain payout's quote needs the supplier and the
 * refund wallet, which a bank quote has no room for).
 */
export interface NearBscPayoutPartner {
  readonly id: typeof NEAR_BSC_PARTNER_ID;
  readonly rail: 'near_intents';
  readonly mode: 'live';
  readonly chain: 'BSC';
  /** A price only (dry): nothing is made at the route. */
  quote(input: Omit<PayoutQuoteInput, 'dry'>): Promise<PayoutQuote>;
  /** The instruction: a real quote, with its own Sui deposit address. */
  createPayout(input: Omit<PayoutQuoteInput, 'dry'>): Promise<PayoutQuote & { depositAddress: string; routeDeadline: Date }>;
  /** What the route says of a deposit address, or null when it has no record of it. */
  status(input: { depositAddress: string }): Promise<RouteClaim | null>;
  /**
   * Nothing is held at the route before the Sui payment: an unpaid deposit
   * address lapses at its deadline. After the payment the route refunds by
   * itself, to the business's Sui wallet only; Splash cannot reverse it.
   */
  returnOrReverse(input: { sent: boolean }): Promise<{ accepted: boolean; note: string }>;
  /** The route has no webhook: every call is refused. */
  handleWebhook(input: { rawBody: string; signature: string | null; now: Date }): never;
}

export type NearBscOptions = {
  /** The route's signing key, for tests; the route's published key otherwise. */
  signingKey?: string;
};

/**
 * The adapter. `route` is null when the route is not wired (switched off, or
 * production without NEAR_INTENTS_API_KEY): every verb then refuses with
 * partner_not_configured, as a bank partner without credentials does.
 */
export function nearBscAdapter(route: NearRouteLike | null, env: Record<string, string | undefined>, options: NearBscOptions = {}): NearBscPayoutPartner {
  const unconfigured = () => new PayoutPartnerUnavailable(`Paying a supplier on ${BNB_CHAIN} is not set up on this server. Nothing was sent.`, 'partner_not_configured');
  const configured = (): NearRouteLike => {
    if (!nearBscPayoutEnabled(env)) throw new PayoutPartnerUnavailable(`Paying a supplier on ${BNB_CHAIN} is switched off. Nothing was sent.`, 'partner_disabled');
    if (isProductionRuntime(env as NodeJS.ProcessEnv) && !(env.NEAR_INTENTS_API_KEY ?? '').trim()) throw unconfigured();
    if (!route) throw unconfigured();
    return route;
  };
  const ask = async (input: Omit<PayoutQuoteInput, 'dry'>, dry: boolean): Promise<PayoutQuote> => {
    const r = configured();
    const request = buildPayoutQuoteRequest({ ...input, dry });
    const body = await r.quote(request);
    const quote = parsePayoutQuote(body, request, input.token);
    if (!verifyOneClickQuote(body, ...(options.signingKey ? [options.signingKey] : []))) {
      throw new OneClickError("The route's answer did not carry its signature. No price was made.", 'bad_answer');
    }
    return quote;
  };
  return {
    id: NEAR_BSC_PARTNER_ID,
    rail: 'near_intents',
    mode: 'live',
    chain: 'BSC',
    quote: (input) => ask(input, true),
    async createPayout(input) {
      const quote = await ask(input, false);
      if (!quote.depositAddress || !quote.routeDeadline) throw new OneClickError('The route made no deposit address.', 'bad_answer');
      // The route's deadline is later than Splash's; one that is not is a price that would lapse before Splash's own.
      if (quote.routeDeadline.getTime() < input.deadline.getTime()) throw new OneClickError("The route's deadline is before Splashz's. Nothing was made.", 'bad_answer');
      return quote as PayoutQuote & { depositAddress: string; routeDeadline: Date };
    },
    async status({ depositAddress }) {
      const r = configured();
      const body = await r.status(depositAddress);
      if (body === null) return null;
      return routeClaim(parseOneClickExecution(body));
    },
    async returnOrReverse({ sent }) {
      configured();
      return sent
        ? { accepted: false, note: "The route refunds by itself, to the business's own Sui wallet. Splashz cannot reverse a payment already sent." }
        : { accepted: true, note: 'Nothing was paid to the deposit address; it lapses at its deadline.' };
    },
    handleWebhook() {
      throw new WebhookRejected('The route has no webhook; its status is read by Splashz.', 'partner_not_configured');
    },
  };
}
