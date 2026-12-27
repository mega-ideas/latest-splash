/**
 * Other coins in, USDC on Sui out, by NEAR Intents' 1Click route
 * (lib/funding/near-intents.ts holds the wire format).
 *
 *   1. A quote is a dry request: a price, no address. Its signature is
 *      checked before it is shown.
 *   2. The top-up is created with the least the business accepted and its
 *      source-of-funds declaration (wallet-funding.ts).
 *   3. `openNearDeposit` asks the route for a deposit address on the origin
 *      chain. It is shown only if the route signed it, it delivers to this
 *      business's own Sui wallet, and it promises no less than was accepted.
 *   4. `nearTopUpStatus` reads the route's status. When the route says it
 *      delivered, the Sui transaction is read by the deposit reader.
 *
 * Splash holds nothing and signs nothing here: the business sends from its
 * own wallet to the route's address, and the route delivers to the business
 * wallet. A top-up arrives only when its deposit is read from Sui. What the
 * route delivers is HELD by the deposit reader until the sender on the
 * origin chain is confirmed (recordDeposit, channel `swap`).
 */
import { normalizeSuiAddress } from '@mysten/sui/utils';

import {
  buildOneClickQuoteRequest, closesAt, isOriginAddress, ONE_CLICK_ASSETS, ONE_CLICK_BASE_URL, ONE_CLICK_DEPOSIT_WINDOW_MS, ONE_CLICK_ORIGINS, OneClickError,
  oneClickRefusal, parseOneClickExecution, parseOneClickQuote, priceExposureRefusal, routeStage, type OneClickOrigin, type OneClickQuote, type OneClickQuoteRequest, type RouteStage,
} from '../funding/near-intents.ts';
import { exactSixDecimals } from '../funding/bsc.ts';
import { CHECKED_LANES, isPriceExposed, laneSwitchedOn, oneClickOriginOf, originReadable, type OriginChain } from '../funding/near-origins.ts';
import { moveRefundWords, refundCause, topUpRefundWords, type RefundCause } from '../funding/refund-words.ts';
import { checkLaneTokenList } from '../funding/route-tokens.ts';
import { verifyOneClickQuote } from '../funding/near-intents-signature.ts';
import { isProductionRuntime } from './runtime-mode.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';
import { needSavedWallet } from './saved-wallet-lookup.ts';
import * as store from './wallet-funding-store.ts';

type Fetcher = typeof fetch;

export const NEAR_ROUTE_ID = 'near_intents';
export const NEAR_ROUTE_LABEL = 'NEAR Intents';
/** How long a price shown to the business stands before it must be asked again. */
const QUOTE_TTL_MS = 2 * 60 * 1000;
const HTTP_TIMEOUT_MS = 20_000;

export class NearRouteUnavailable extends Error {
  readonly code: string;
  readonly status: number;
  constructor(message: string, code: string, status = 503) {
    super(message);
    this.name = 'NearRouteUnavailable';
    this.code = code;
    this.status = status;
  }
}

/** The route, as two questions (and its token list). Answers come back raw: they are read and checked here. */
export interface NearRoute {
  quote(request: OneClickQuoteRequest): Promise<unknown>;
  /** Null while the route has no record of that address. */
  status(depositAddress: string): Promise<unknown | null>;
  /** The route's token list (GET /v0/tokens), read before a lane in CHECKED_LANES is offered. A route without it offers none of those lanes. */
  tokens?(): Promise<unknown>;
}

/** Off unless the server switches it on. */
export function nearRouteEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.FUNDING_NEAR_INTENTS_ENABLED ?? '').trim().toLowerCase() === 'true';
}

/**
 * The live route, or null when it is switched off or, in production, has no
 * key. The key is the partner's own and is sent only to the route.
 */
export function nearRouteFromEnv(env: NodeJS.ProcessEnv = process.env, fetcher: Fetcher = fetch): NearRoute | null {
  if (!nearRouteEnabled(env)) return null;
  const key = (env.NEAR_INTENTS_API_KEY ?? '').trim();
  if (isProductionRuntime(env) && !key) return null;
  const base = ((env.NEAR_INTENTS_API_URL ?? '').trim() || ONE_CLICK_BASE_URL).replace(/\/+$/, '');
  const headers = (json: boolean): Record<string, string> => ({ Accept: 'application/json', ...(json ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'X-API-Key': key } : {}) });
  const ask = async (url: string, init: RequestInit): Promise<{ status: number; body: unknown }> => {
    let response: Response;
    try {
      response = await fetcher(url, { ...init, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS), cache: 'no-store' });
    } catch {
      throw new NearRouteUnavailable('The route could not be reached. Nothing was made; try again.', 'route_unreachable');
    }
    const body = await response.json().catch(() => null);
    return { status: response.status, body };
  };
  return {
    async quote(request) {
      const { status, body } = await ask(`${base}/v0/quote`, { method: 'POST', headers: headers(true), body: JSON.stringify(request) });
      if (status === 400) throw oneClickRefusal(status, body);
      if (status === 401 || status === 403) throw new NearRouteUnavailable('The route did not accept this server. No price was made.', 'route_not_configured');
      if (status < 200 || status >= 300) throw new NearRouteUnavailable('The route is not answering right now. No price was made.', 'route_unavailable');
      return body;
    },
    async status(depositAddress) {
      const { status, body } = await ask(`${base}/v0/status?depositAddress=${encodeURIComponent(depositAddress)}`, { method: 'GET', headers: headers(false) });
      if (status === 404) return null;
      if (status < 200 || status >= 300) throw new NearRouteUnavailable('The route is not answering right now. Your money is not affected.', 'route_unavailable');
      return body;
    },
    async tokens() {
      const { status, body } = await ask(`${base}/v0/tokens`, { method: 'GET', headers: headers(false) });
      if (status < 200 || status >= 300) throw new NearRouteUnavailable('The route\'s token list is not answering right now.', 'route_unavailable');
      return body;
    },
  };
}

// ─── Lanes checked against the route's token list ───────────────────────────

/** How long a failed token list check stands before it is tried again. A passed one stands for the life of the server. */
const LANE_RECHECK_MS = 5 * 60 * 1000;
const laneChecks = new Map<OriginChain, { ok: boolean; at: number }>();

/** Forget every token list check. For tests. */
export function resetLaneChecks(): void {
  laneChecks.clear();
}

/**
 * The lanes in CHECKED_LANES (BNB Chain, Ethereum, Base) whose asset ids this server has
 * confirmed against the route's live token list. Checked at first use, once
 * per server while it passes; a failed or unreadable list keeps the lane off
 * and is tried again after LANE_RECHECK_MS. A lane switched off is never
 * checked, and never offered. Fails closed: no route, no token list, or any
 * difference in the list, and the lane is not offered.
 */
export async function confirmedLanes(route: NearRoute | null | undefined, env: Record<string, string | undefined> = process.env, now: number = Date.now()): Promise<ReadonlySet<OriginChain>> {
  const out = new Set<OriginChain>();
  for (const chain of CHECKED_LANES) {
    if (!laneSwitchedOn(chain, env)) continue;
    const seen = laneChecks.get(chain);
    if (seen && (seen.ok || now - seen.at < LANE_RECHECK_MS)) {
      if (seen.ok) out.add(chain);
      continue;
    }
    let ok = false;
    try {
      const body = route?.tokens ? await route.tokens() : null;
      const check = checkLaneTokenList(chain, body);
      ok = check.ok;
      if (check.ok) console.info(`[funding-near] ${chain} lane on: route asset ids ${check.assetIds.join(', ')}`);
      else console.warn(`[funding-near] ${chain} lane off: ${route?.tokens ? check.reason : 'the route gives no token list.'}`);
    } catch {
      console.warn(`[funding-near] ${chain} lane off: the route's token list could not be read.`);
    }
    laneChecks.set(chain, { ok, at: now });
    if (ok) out.add(chain);
  }
  return out;
}

/**
 * The coins offered on this server: only those whose payer Splash can read on
 * their chain, and a lane checked against the token list only once
 * `confirmed` (from confirmedLanes) names it.
 */
export function nearOrigins(env: Record<string, string | undefined> = process.env, confirmed?: ReadonlySet<OriginChain>) {
  return ONE_CLICK_ORIGINS.filter((o) => originReadable(o.id, env, confirmed)).map((o) => ({ id: o.id, chain: o.chain, token: o.token, label: o.label, chainLabel: o.chainLabel, decimals: o.decimals, kind: o.kind, ...(o.note ? { note: o.note } : {}) }));
}

/** An amount of a coin with `decimals`, in USDC's six. Rounded down. */
export function toSixDecimals(amount: bigint, decimals: number): bigint {
  return decimals >= 6 ? amount / 10n ** BigInt(decimals - 6) : amount * 10n ** BigInt(6 - decimals);
}

/**
 * A coin amount in its own units as USDC minor units (6 decimals), for the
 * USDT peg guard: exact when it fits 6 decimals, else rounded down. USDT on
 * BNB Chain has 18, so its units are never taken as USDC's.
 */
export function usdcMinorForPeg(amount: bigint, decimals: number): bigint {
  return exactSixDecimals(amount, decimals) ?? toSixDecimals(amount, decimals);
}

/** What the route keeps, in USDC minor units: the coin sent (at a dollar) less the USDC it expects to deliver. */
export function routeCostMinor(amountIn: bigint, decimals: number, estimatedOutMinor: bigint): bigint {
  const sent = toSixDecimals(amountIn, decimals);
  return sent > estimatedOutMinor ? sent - estimatedOutMinor : 0n;
}

/**
 * One quote from the route, read and checked: it must be the answer to what
 * was asked (parseOneClickQuote) and carry the route's signature.
 */
export async function quoteNearRoute(route: NearRoute, input: { dry: boolean; origin: OneClickOrigin; amountIn: bigint; wallet: string; refundTo: string; slippageBps: number; now: Date }): Promise<OneClickQuote> {
  const request = buildOneClickQuoteRequest({
    dry: input.dry,
    origin: input.origin,
    amountIn: input.amountIn,
    recipient: normalizeSuiAddress(input.wallet),
    refundTo: input.refundTo,
    slippageBps: input.slippageBps,
    deadline: new Date(input.now.getTime() + ONE_CLICK_DEPOSIT_WINDOW_MS),
    now: input.now,
  });
  const body = await route.quote(request);
  const quote = parseOneClickQuote(body, request);
  if (!verifyOneClickQuote(body)) throw new OneClickError('The route\'s answer did not carry its signature. No price was made.', 'bad_answer');
  if (!input.dry) {
    if (!quote.deadline || quote.deadline.getTime() <= input.now.getTime()) throw new OneClickError('The route\'s address is already closed. Nothing was made.', 'bad_answer');
  }
  return quote;
}

/** The quote the business sees, in the shape every funding quote has. */
export async function nearFundingQuote(route: NearRoute, input: { wallet: string; sourceChain: unknown; fromToken: unknown; amountIn: unknown; refundTo: unknown; slippageBps: unknown; now: Date; env?: Record<string, string | undefined> }) {
  const origin = oneClickOriginOf(input.sourceChain, input.fromToken);
  if (!origin) throw new OneClickError('Choose the coin and the chain you are sending from.', 'bad_request');
  // A coin whose payer cannot be read on its chain is not taken: its money could never clear.
  const env = input.env ?? process.env;
  if (!originReadable(origin.id, env, await confirmedLanes(route, env))) throw new OneClickError(`${origin.label} is not taken on this server.`, 'bad_request');
  const amountIn = /^\d{1,30}$/.test(String(input.amountIn ?? '')) ? BigInt(String(input.amountIn)) : 0n;
  // A dollar coin with more decimals than USDC's 6 (USDT and USDC on BNB Chain have 18): the amount must fit 6 exactly, never cut off.
  if (origin.kind === 'stable' && origin.decimals > 6 && amountIn > 0n && exactSixDecimals(amountIn, origin.decimals) === null) {
    throw new OneClickError(`Send ${origin.label} with at most 6 decimal places. USDC on Sui has 6, so a smaller part could not be counted.`, 'bad_request');
  }
  const refundTo = String(input.refundTo ?? '').trim();
  if (!isOriginAddress(origin.id, refundTo)) throw new OneClickError(`Enter the ${origin.chainLabel} wallet address you are sending from. If the route cannot convert, it returns the money there.`, 'bad_request');
  const slippageBps = input.slippageBps === undefined || input.slippageBps === null ? 50 : Number(input.slippageBps);
  const q = await quoteNearRoute(route, { dry: true, origin: origin.id, amountIn, wallet: input.wallet, refundTo, slippageBps, now: input.now });
  // A coin whose price moves: the lower cap, and a market deep enough for the amount, before any price is shown.
  const exposed = priceExposureRefusal(origin.kind, origin.label, q);
  if (exposed) throw exposed;
  // Both sides are dollar coins: what the route keeps is the difference, once the coin sent is in USDC's six decimals.
  // A coin whose price moves has no such difference to show; its USDC is the route's estimate until it lands.
  const cost = isPriceExposed(origin.kind) ? 0n : routeCostMinor(q.amountIn, origin.decimals, q.estimatedOutMinor);
  return {
    channel: 'swap' as const,
    destination: normalizeSuiAddress(input.wallet),
    asset: origin.token,
    amountMinor: q.amountIn.toString(),
    arrivesMinMinor: q.minOutMinor.toString(),
    lines: cost > 0n ? [{ payee: 'route' as const, label: `${NEAR_ROUTE_LABEL} route cost (estimate)`, amountMinor: cost.toString() }] : [],
    expiresAt: new Date(input.now.getTime() + QUOTE_TTL_MS).toISOString(),
    sandbox: false,
    detail: {
      route: NEAR_ROUTE_ID,
      label: NEAR_ROUTE_LABEL,
      origin: origin.id,
      originLabel: origin.label,
      fromChain: origin.chain,
      fromDecimals: ONE_CLICK_ASSETS[origin.id].decimals,
      kind: origin.kind,
      // The USDC out is locked only as a floor (arrivesMinMinor); what lands is shown as an estimate until it does.
      priceExposed: isPriceExposed(origin.kind),
      refundTo,
      estimatedOutMinor: q.estimatedOutMinor.toString(),
      slippageBps,
      timeEstimateSeconds: q.timeEstimateSeconds,
      refundFeeIn: q.refundFeeIn === null ? null : q.refundFeeIn.toString(),
      // The route's own dollar values of each side: the cost a payer of a coin whose price moves is shown before sending.
      amountInUsd: q.amountInUsd,
      amountOutUsd: q.amountOutUsd,
      quoteRef: q.correlationId,
    },
  };
}

// ─── The top-up ──────────────────────────────────────────────────────────

export type NearDeps = { db: DrizzleDb; orgId: string; network: 'mainnet' | 'testnet'; now: () => Date; route: NearRoute };

const refuse = (status: number, code: string, error: string) => ({ ok: false as const, status, code, error });

/** `deadline` is when Splash stops taking money for it; `routeDeadline` is when the route's address goes dead (closesAt). */
type StoredDeposit = { address: string; deadline: string; routeDeadline?: string; minOutMinor: string; estimatedOutMinor: string; refundFeeIn: string | null; signature: string; timestamp: string; correlationId: string };
type NearDetail = { route?: string; origin?: string; refundTo?: string; slippageBps?: number; source?: string; receivingAddress?: string; originTxIds?: unknown };
type StoredMove = { payload?: string; sentAt?: string | null; approvedAt?: string | null; intentHash?: string | null; refunded?: boolean };

function refusalOf(error: unknown) {
  if (error instanceof NearRouteUnavailable) return refuse(error.status, error.code, error.message);
  if (error instanceof OneClickError) return refuse(error.code === 'bad_request' || error.code === 'below_minimum' ? 400 : 502, error.code, error.message);
  throw error;
}

async function nearIntent(deps: Pick<NearDeps, 'db' | 'orgId'>, intentId: string) {
  const row = await store.getIntent(deps.db, deps.orgId, intentId);
  if (!row) return refuse(404, 'not_found', 'No such top-up.');
  const detail = ((row.quote as { detail?: NearDetail } | null)?.detail ?? {}) as NearDetail;
  if (row.channel !== 'swap' || detail.route !== NEAR_ROUTE_ID) return refuse(409, 'not_near_route', 'This top-up does not use this route.');
  const origin = ONE_CLICK_ORIGINS.find((o) => o.id === detail.origin);
  if (!origin || typeof detail.refundTo !== 'string') return refuse(409, 'not_near_route', 'This top-up does not use this route.');
  const deposit = ((row.instructions as { deposit?: StoredDeposit } | null)?.deposit ?? null) as StoredDeposit | null;
  // A move out of the receiving account (funding-receiving.ts): paid inside the route, with the passkey's approval.
  const move = detail.source === 'receiving' ? (((row.instructions as { move?: StoredMove } | null)?.move ?? {}) as StoredMove) : null;
  const arrivals = move && typeof detail.receivingAddress === 'string' && Array.isArray(detail.originTxIds)
    ? { address: detail.receivingAddress, txIds: detail.originTxIds.filter((t): t is string => typeof t === 'string') }
    : null;
  return { ok: true as const, row, origin, refundTo: detail.refundTo, slippageBps: Number.isInteger(detail.slippageBps) ? Number(detail.slippageBps) : 50, deposit, move, arrivals };
}

function depositView(deposit: StoredDeposit, origin: (typeof ONE_CLICK_ORIGINS)[number], amountIn: bigint) {
  return { address: deposit.address, deadline: deposit.deadline, chain: origin.chain, chainLabel: origin.chainLabel, token: origin.token, decimals: origin.decimals, kind: origin.kind, amountIn: amountIn.toString(), minOutMinor: deposit.minOutMinor, estimatedOutMinor: deposit.estimatedOutMinor, refundFeeIn: deposit.refundFeeIn };
}

/**
 * Ask the route for this top-up's deposit address. Asked once: a second call
 * returns the same address while it is open. Refused when the route now
 * promises less than the business accepted.
 */
export async function openNearDeposit(deps: NearDeps, intentId: string) {
  const found = await nearIntent(deps, intentId);
  if (!found.ok) return found;
  const { row, origin } = found;
  const now = deps.now();
  if (found.move) return refuse(409, 'receiving_move', 'This is a move from the receiving account. It has no address to send to.');
  // The wallet the route gives money back to must still be one of the business's saved wallets, also when the address is already open.
  const refund = await needSavedWallet(deps.db, deps.orgId, origin.chain, found.refundTo);
  if (!refund.ok) return refuse(refund.status, refund.code, `${refund.error} Do not send to this top-up's address.`);
  if (found.deposit) {
    if (row.status !== 'awaiting_funds' || new Date(found.deposit.deadline).getTime() > now.getTime()) {
      return { ok: true as const, intentId: row.id, deposit: depositView(found.deposit, origin, row.amountMinor), opened: false };
    }
    return refuse(409, 'address_closed', 'This top-up\'s address has closed. Do not send to it; start a new top-up.');
  }
  if (row.status !== 'awaiting_funds') return refuse(409, 'not_open', 'This top-up is no longer waiting for money.');
  // A deposit address is a real one on a real chain: it is made only for mainnet.
  if (deps.network !== 'mainnet') return refuse(409, 'route_mainnet_only', 'This route is only used on mainnet. No address was made.');
  const accepted = BigInt(String((row.quote as { arrivesMinMinor?: string } | null)?.arrivesMinMinor ?? '0'));
  let quote: OneClickQuote;
  try {
    quote = await quoteNearRoute(deps.route, { dry: false, origin: origin.id, amountIn: row.amountMinor, wallet: row.walletAddress, refundTo: found.refundTo, slippageBps: found.slippageBps, now });
  } catch (error) {
    return refusalOf(error);
  }
  if (quote.minOutMinor < accepted) {
    return refuse(409, 'quote_changed', 'The price moved below the one you accepted. No address was made; look at a new price.');
  }
  // The firm quote is held to the same limits as the price the business saw.
  const exposed = priceExposureRefusal(origin.kind, origin.label, quote);
  if (exposed) return refusalOf(exposed);
  const deposit: StoredDeposit = {
    address: quote.depositAddress as string,
    deadline: closesAt(new Date(now.getTime() + ONE_CLICK_DEPOSIT_WINDOW_MS), quote.deadline as Date).toISOString(),
    routeDeadline: (quote.deadline as Date).toISOString(),
    minOutMinor: quote.minOutMinor.toString(),
    estimatedOutMinor: quote.estimatedOutMinor.toString(),
    refundFeeIn: quote.refundFeeIn === null ? null : quote.refundFeeIn.toString(),
    signature: quote.signature,
    timestamp: quote.timestamp,
    correlationId: quote.correlationId,
  };
  // Another request may have opened it meanwhile: the first address stands.
  const again = await nearIntent(deps, intentId);
  if (again.ok && again.deposit) return { ok: true as const, intentId: row.id, deposit: depositView(again.deposit, origin, row.amountMinor), opened: false };
  // The route may still be converting or refunding after its address goes dead: the top-up outlives the address by a day.
  const keepUntil = new Date(Math.max(row.expiresAt?.getTime() ?? 0, (quote.deadline as Date).getTime() + 24 * 60 * 60 * 1000));
  await store.patchIntent(deps.db, deps.orgId, row.id, {
    providerRef: `near:${deposit.address}`,
    instructions: { ...((row.instructions as Record<string, unknown> | null) ?? {}), deposit },
    expiresAt: keepUntil,
  });
  return { ok: true as const, intentId: row.id, deposit: depositView(deposit, origin, row.amountMinor), opened: true };
}

export type NearStage = 'not_opened' | RouteStage | 'closed' | 'checking' | 'arrived';

/**
 * Where the top-up stands. `delivered` names the Sui transactions the route
 * delivered with; the caller hands them to the deposit reader. A refund or a
 * failure at the route ends the top-up.
 */
export async function nearTopUpStatus(deps: NearDeps, intentId: string) {
  const found = await nearIntent(deps, intentId);
  if (!found.ok) return found;
  const { row, origin, deposit } = found;
  const base = {
    ok: true as const,
    intentId: row.id,
    wallet: row.walletAddress,
    deposit: deposit ? depositView(deposit, origin, row.amountMinor) : null,
    /** Present on a move out of the receiving account: whether the passkey has approved it. */
    move: found.move ? { approved: Boolean(found.move.approvedAt), amountIn: row.amountMinor.toString(), failure: row.status === 'failed' ? row.failure ?? null : null } : null,
  };
  const none = { originTxIds: [] as string[], destinationTxIds: [] as string[], deliveredOutMinor: null as string | null, refundedIn: null as string | null, refundCause: null as RefundCause | null };
  if (row.status === 'arrived') return { ...base, ...none, stage: 'arrived' as NearStage };
  if (row.status === 'arriving') return { ...base, ...none, stage: 'checking' as NearStage };
  if (!deposit) return { ...base, ...none, stage: 'not_opened' as NearStage };
  let body: unknown | null;
  try {
    body = await deps.route.status(deposit.address);
  } catch (error) {
    return refusalOf(error);
  }
  const now = deps.now();
  const closed = new Date(deposit.deadline).getTime() <= now.getTime();
  if (body === null) return { ...base, ...none, stage: (closed ? 'closed' : 'waiting') as NearStage };
  let exec;
  try {
    exec = parseOneClickExecution(body);
  } catch (error) {
    return refusalOf(error);
  }
  const stage = routeStage(exec.status);
  const facts = {
    originTxIds: exec.originTxIds,
    destinationTxIds: exec.destinationTxIds,
    deliveredOutMinor: exec.deliveredOutMinor === null ? null : exec.deliveredOutMinor.toString(),
    refundedIn: exec.refundedIn === null ? null : exec.refundedIn.toString(),
    /** Why the money went back, by the route's own code; null unless it did. */
    refundCause: stage === 'refunded' ? refundCause(exec.refundReason) : null,
  };
  if ((stage === 'refunded' || stage === 'failed') && row.status === 'awaiting_funds') {
    const failure = facts.refundCause ? (found.move ? moveRefundWords : topUpRefundWords)(facts.refundCause, origin.token).record : 'The route did not complete this top-up.';
    // A move the route returned: the coin is back in the receiving account, and its arrivals can be named again.
    const returned = stage === 'refunded' && found.move ? { instructions: { ...((row.instructions as Record<string, unknown> | null) ?? {}), move: { ...found.move, refunded: true } } } : {};
    await store.advanceIntent(deps.db, { orgId: deps.orgId, id: row.id, from: ['awaiting_funds'], to: 'failed', patch: { failure, ...returned }, now });
  }
  return { ...base, ...facts, stage: (stage === 'waiting' && closed ? 'closed' : stage) as NearStage };
}

/**
 * What the route says it did for a top-up it has completed: the transactions
 * that paid the deposit address on the origin chain, and the ones that
 * delivered on Sui. Null until the route reports success. These are the
 * route's words; the chains are read before anything is believed.
 */
export async function nearDelivery(deps: NearDeps, intentId: string) {
  const found = await nearIntent(deps, intentId);
  if (!found.ok || !found.deposit) return null;
  let exec;
  try {
    const body = await deps.route.status(found.deposit.address);
    if (body === null) return null;
    exec = parseOneClickExecution(body);
  } catch (error) {
    if (error instanceof NearRouteUnavailable || error instanceof OneClickError) return null;
    throw error;
  }
  if (routeStage(exec.status) !== 'delivered') return null;
  // A move: the money came in earlier, to the business's permanent address. Those are the transactions to read, not the route's.
  if (found.move) return found.arrivals ? { origin: found.origin.id, depositAddress: found.arrivals.address, originTxIds: found.arrivals.txIds, destinationTxIds: exec.destinationTxIds } : null;
  return { origin: found.origin.id, depositAddress: found.deposit.address, originTxIds: exec.originTxIds, destinationTxIds: exec.destinationTxIds };
}
