/**
 * The receiving account: the route requests and the checks on its answers.
 * Wire format only. No I/O, no key.
 *
 * The receiving account is the business's own account at NEAR Intents,
 * opened with its own passkey (lib/funding/intents-account.ts). It has
 * permanent addresses, one per chain, that the business can keep and send to
 * at any time. What arrives is credited to the account in the coin that was
 * sent. It becomes USDC in the Splash Wallet only when the passkey approves
 * a move.
 *
 * Source: docs.near-intents.org, "Reusable deposit addresses" and "Signed
 * intent execution", read 2026-12-19.
 *
 * Read from the live route on 2026-12-19 with a throwaway account (answers
 * saved in tests/fixtures, one-click-*-move-tron-usdt.json): it prices a
 * move, signs the quote, and writes the move as one `transfer` of the coin
 * to the quote's own account.
 *
 * NOT known from a real run, because it needs a passkey sign-in on the live
 * site with the partner key: whether the route gives a permanent address on
 * Tron, and whether what is sent there is credited in full. Both are handled
 * by refusing what is not recognised: a chain with no usable address is not
 * shown, and a move is never for more than the account holds.
 */
import { isChainAddress, isIntentsAccount, ONE_CLICK_ASSETS, ONE_CLICK_MAX_SLIPPAGE_BPS, ONE_CLICK_ORIGINS, OneClickError, type OneClickOrigin, type OneClickQuoteRequest } from './near-intents.ts';
import { ROUTE_CHAIN, type OriginChain } from './near-origins.ts';
import { hasDuplicateKeys, INTENTS_CONTRACT } from './intents-account.ts';

/** The route's own fixed date for an address that does not close. A date taken from the clock would close it. */
export const REUSABLE_DEADLINE = '2038-01-01T00:00:00.000Z';
export const RECEIVING_ACCOUNT = /^0x[0-9a-f]{40}$/;
/** How long the route has to complete a move once it is approved. */
export const RECEIVING_MOVE_WINDOW_MS = 20 * 60 * 1000;
/** The longest a written move may stay signable. On 2026-12-19 the route kept a quote paid from an account open 72 hours past the deadline asked for. */
export const RECEIVING_MOVE_MAX_OPEN_MS = 4 * 24 * 60 * 60 * 1000;

/** The request that makes (once) the permanent addresses of `accountId`. */
export function buildReusableAddressRequest(accountId: string) {
  if (!RECEIVING_ACCOUNT.test(accountId)) throw new OneClickError('That is not a receiving account.', 'bad_request');
  return {
    dry: false,
    swapType: 'ANY_INPUT',
    originAsset: '1cs_v1:any',
    depositType: 'INTENTS',
    destinationAsset: '1cs_v1:original',
    amount: '0',
    slippageTolerance: 50,
    recipient: accountId,
    recipientType: 'INTENTS',
    refundTo: accountId,
    refundType: 'INTENTS',
    deadline: REUSABLE_DEADLINE,
  } as const;
}

export type ReceivingAddress = { chain: OriginChain; chainLabel: string; address: string; coins: string[] };

/**
 * The permanent addresses Splash will show, out of the route's list. Only
 * chains whose sender Splash can read (Tron, Solana, Arbitrum, Robinhood
 * Chain, and BNB Chain, Ethereum and Base while their lanes are on), only an address that is a real address on that chain (on an EVM
 * chain: 0x and 40 hex digits, its checksum good if it carries one), and never
 * one that needs a memo: a wallet transfer cannot be relied on to carry one.
 * `chains` limits it to the chains this server can read now.
 */
export function readReceivingAddresses(list: unknown, chains?: readonly OriginChain[]): ReceivingAddress[] {
  if (!Array.isArray(list)) return [];
  const out: ReceivingAddress[] = [];
  const all = [...new Set(ONE_CLICK_ORIGINS.map((o) => o.chain))];
  for (const chain of all) {
    if (chains && !chains.includes(chain)) continue;
    const entries = list.filter((e) => e && typeof e === 'object' && (e as { blockchain?: unknown }).blockchain === ROUTE_CHAIN[chain]) as Array<{ address?: unknown; memo?: unknown }>;
    // One address per chain, or none: two different answers for one chain are not shown.
    if (entries.length !== 1) continue;
    const { address, memo } = entries[0];
    if (memo != null && memo !== '') continue;
    if (!isChainAddress(chain, address)) continue;
    const origins = ONE_CLICK_ORIGINS.filter((o) => o.chain === chain);
    out.push({ chain, chainLabel: origins[0].chainLabel, address: address as string, coins: origins.map((o) => o.token) });
  }
  return out;
}

/** The route's raw address list in a create answer, when it is the answer to `sent` for this account. */
export function reusableAddressesOfCreate(body: unknown, accountId: string): unknown[] | null {
  const b = body as { quote?: { chainDepositAddresses?: unknown }; quoteRequest?: Record<string, unknown> } | null;
  if (!b || typeof b !== 'object' || !b.quote || typeof b.quote !== 'object') return null;
  const echo = b.quoteRequest;
  if (echo && typeof echo === 'object') {
    if (echo.recipient !== accountId || echo.refundTo !== accountId || echo.recipientType !== 'INTENTS' || echo.destinationAsset !== '1cs_v1:original') return null;
  }
  return Array.isArray(b.quote.chainDepositAddresses) ? b.quote.chainDepositAddresses : null;
}

/**
 * One page of the account's quotes: the permanent address list if it is on
 * this page, and where the next page is. An item made out to another account
 * is never taken.
 */
export function reusableAddressesOfList(body: unknown, accountId: string): { addresses: unknown[] | null; next: string | null } {
  const b = body as { data?: unknown; links?: { next?: unknown } } | null;
  if (!b || typeof b !== 'object') throw new OneClickError('The route gave no list that can be read.', 'bad_answer');
  const next = typeof b.links?.next === 'string' && b.links.next ? b.links.next : null;
  for (const item of Array.isArray(b.data) ? b.data : []) {
    const a = (item as { attributes?: Record<string, unknown> } | null)?.attributes;
    if (!a || typeof a !== 'object') continue;
    if (a.originAsset !== '1cs_v1:any' || a.destinationAsset !== '1cs_v1:original') continue;
    if (a.recipient !== undefined && a.recipient !== accountId) continue;
    if (Array.isArray(a.chainDepositAddresses)) return { addresses: a.chainDepositAddresses, next };
  }
  return { addresses: null, next };
}

/**
 * The quote request for a move: a coin held in the receiving account in,
 * USDC on Sui out, to the business's own Splash Wallet. If the route cannot
 * convert, the coin goes back to the receiving account.
 */
export function buildReceivingMoveQuoteRequest(input: { dry: boolean; origin: OneClickOrigin; amountIn: bigint; recipient: string; accountId: string; slippageBps: number; deadline: Date; now: Date }): OneClickQuoteRequest {
  if (input.amountIn <= 0n) throw new OneClickError('The amount must be more than zero.', 'bad_request');
  if (!/^0x[0-9a-f]{64}$/.test(input.recipient) || /^0x0{64}$/.test(input.recipient)) throw new OneClickError('The destination is not a Sui wallet address.', 'bad_request');
  if (!ONE_CLICK_ORIGINS.some((o) => o.id === input.origin)) throw new OneClickError('That coin is not one this route takes.', 'bad_request');
  if (!RECEIVING_ACCOUNT.test(input.accountId)) throw new OneClickError('That is not a receiving account.', 'bad_request');
  if (!Number.isInteger(input.slippageBps) || input.slippageBps < 0 || input.slippageBps > ONE_CLICK_MAX_SLIPPAGE_BPS) throw new OneClickError(`Slippage must be 0 to ${ONE_CLICK_MAX_SLIPPAGE_BPS / 100}%.`, 'bad_request');
  if (!(input.deadline.getTime() > input.now.getTime())) throw new OneClickError('The deadline has already passed.', 'bad_request');
  return {
    dry: input.dry,
    swapType: 'EXACT_INPUT',
    slippageTolerance: input.slippageBps,
    originAsset: ONE_CLICK_ASSETS[input.origin].assetId,
    depositType: 'INTENTS',
    destinationAsset: ONE_CLICK_ASSETS.SUI_USDC.assetId,
    amount: input.amountIn.toString(),
    refundTo: input.accountId,
    refundType: 'INTENTS',
    recipient: input.recipient,
    recipientType: 'DESTINATION_CHAIN',
    deadline: input.deadline.toISOString(),
  };
}

/**
 * Whether the message the route wrote for a move is the move the business
 * agreed to, and nothing else. It is shown to the passkey only if it is
 * signed by this account for the NEAR Intents contract, is still in time, and
 * does exactly one thing: transfer `amountIn` of the one coin to the account
 * the route's signed quote named. Any other action, coin, amount, receiver
 * or extra field refuses it.
 */
export function isReceivingMovePayload(payload: unknown, expect: { accountId: string; depositAccount: string; origin: OneClickOrigin; amountIn: bigint; notAfter: Date; now: Date }): payload is string {
  if (typeof payload !== 'string' || payload.length > 4096) return false;
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return false;
  }
  if (!p || typeof p !== 'object' || Array.isArray(p) || hasDuplicateKeys(payload)) return false;
  if (Object.keys(p).sort().join(',') !== 'deadline,intents,nonce,signer_id,verifying_contract') return false;
  if (p.signer_id !== expect.accountId || p.verifying_contract !== INTENTS_CONTRACT) return false;
  if (typeof p.nonce !== 'string' || Buffer.from(p.nonce, 'base64').length !== 32) return false;
  const deadline = typeof p.deadline === 'string' ? new Date(p.deadline).getTime() : Number.NaN;
  // In time, and open no longer than the route's own signed quote is.
  if (!Number.isFinite(deadline) || deadline <= expect.now.getTime() || deadline > expect.notAfter.getTime() || deadline > expect.now.getTime() + RECEIVING_MOVE_MAX_OPEN_MS) return false;
  if (!Array.isArray(p.intents) || p.intents.length !== 1) return false;
  const intent = p.intents[0] as Record<string, unknown> | null;
  if (!intent || typeof intent !== 'object' || Array.isArray(intent)) return false;
  // `memo` is a note the contract records; it moves nothing.
  if (Object.keys(intent).some((k) => !['intent', 'receiver_id', 'tokens', 'memo'].includes(k))) return false;
  if (intent.intent !== 'transfer' || intent.receiver_id !== expect.depositAccount || !isIntentsAccount(expect.depositAccount)) return false;
  if (intent.memo !== undefined && (typeof intent.memo !== 'string' || intent.memo.length > 256)) return false;
  const tokens = intent.tokens as Record<string, unknown> | null;
  if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) return false;
  const ids = Object.keys(tokens);
  return ids.length === 1 && ids[0] === ONE_CLICK_ASSETS[expect.origin].assetId && tokens[ids[0]] === expect.amountIn.toString();
}

