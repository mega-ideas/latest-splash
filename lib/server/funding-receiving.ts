/**
 * The receiving account: a business's own account at NEAR Intents, with
 * permanent addresses on other chains, and the move from it to the Splash
 * Wallet (lib/funding/receiving-account.ts is the wire format,
 * lib/funding/intents-account.ts the passkey rules).
 *
 *   1. Open.  The owner's passkey signs a message with no actions. Splash
 *      checks the signature itself, then the route checks it and gives a
 *      session for that account. With it Splash finds the account's
 *      permanent addresses, or asks the route to make them once. The session
 *      is used for that and dropped. It is never stored.
 *   2. Arrive.  Anyone can send to the addresses. What arrives is credited to
 *      the account in the coin that was sent. It is NOT in the Splash Wallet
 *      and is not under the wallet's approval rules.
 *   3. Move.  The business names the transactions that paid its address.
 *      Splash reads them from the origin chain: final, paid to this address,
 *      one payer. The move is for no more than they paid. Each transaction
 *      can be named once.
 *   4. Approve.  The route writes the move. Splash shows it to the passkey
 *      only if it is exactly one transfer of that coin and amount to the
 *      account the route's signed quote named. The signature is checked here
 *      before it is sent on.
 *   5. Deliver.  The route delivers USDC to the business's own Sui wallet.
 *      It is read from Sui and decided like any deposit: it clears only if
 *      the payer in step 3 is a wallet the business has proven, and
 *      screening passes. Otherwise it is held.
 *
 * Splash never holds this money and cannot move it. It holds no key for the
 * account. Every owner can add their own passkey to it
 * (lib/server/funding-receiving-keys.ts); if every passkey on it is lost,
 * Splash cannot recover what is in it.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import {
  IntentsAccountError, isOwnershipPayload, ownershipPayload, readPasskeyAssertion, webauthnChallenge, type PasskeyAssertion, type SignedWebauthnPayload,
} from '../funding/intents-account.ts';
import { closesAt, ONE_CLICK_ASSETS, ONE_CLICK_BASE_URL, ONE_CLICK_ORIGINS, OneClickError, oneClickRefusal, parseOneClickQuote, priceExposureRefusal, type OneClickQuote } from '../funding/near-intents.ts';
import { isPriceExposed } from '../funding/near-origins.ts';
import { verifyOneClickQuote } from '../funding/near-intents-signature.ts';
import {
  buildReceivingMoveQuoteRequest, buildReusableAddressRequest, isReceivingMovePayload, readReceivingAddresses, RECEIVING_MOVE_WINDOW_MS, reusableAddressesOfCreate, reusableAddressesOfList, type ReceivingAddress,
} from '../funding/receiving-account.ts';
import { oneClickOriginOf, originReadable } from '../funding/near-origins.ts';
import { quoteConversion } from './funding-conversion.ts';
import { NEAR_ROUTE_ID, NEAR_ROUTE_LABEL, NearRouteUnavailable, confirmedLanes, nearRouteEnabled, routeCostMinor, usdcMinorForPeg } from './funding-near.ts';
import type { OriginTransfer } from './funding-near-origin.ts';
import { passkeyOf, receivingKeys, recordOpeningKey, signerFor, type Passkey } from './funding-receiving-keys.ts';
import { intentsRelayFromEnv, type IntentsRelay } from './near-relay.ts';
import { needSavedWallet } from './saved-wallet-lookup.ts';
import * as store from './wallet-funding-store.ts';
import type { FundingDeps, FundingQuote, QuoteInput, Refusal } from './wallet-funding.ts';

type Fetcher = typeof fetch;

export const NEAR_DEFAULT_RPC_URL = 'https://free.rpc.fastnear.com';
const HTTP_TIMEOUT_MS = 20_000;
const QUOTE_TTL_MS = 2 * 60 * 1000;
const MAX_LIST_PAGES = 10;
/** A move names at most this many arrivals (the origin reader's own limit). */
export const MAX_MOVE_ARRIVALS = 5;

/** The route, for a receiving account. Answers come back raw and are checked by the caller. */
export interface ReceivingRoute {
  /** A session for the account whose passkey signed `signed`. Null when the route does not accept the signature. */
  authenticate(signed: SignedWebauthnPayload): Promise<string | null>;
  /** One page of the account's quotes. `next` is a link from the page before. */
  listQuotes(session: string, next: string | null): Promise<unknown>;
  createAddresses(session: string, body: unknown): Promise<{ created: boolean; body: unknown }>;
  generateIntent(body: unknown): Promise<unknown>;
  submitIntent(body: unknown): Promise<unknown>;
}

/** NEAR Intents' contract, read only (view calls on a NEAR node). */
export interface IntentsLedger {
  /** The contract's current 4-byte salt, hex. */
  salt(): Promise<string>;
  /** What `accountId` holds of each token, in the token's smallest unit. */
  balances(accountId: string, tokenIds: string[]): Promise<bigint[]>;
  /** Is this key ("p256:…") on the account now? */
  hasKey(accountId: string, keyText: string): Promise<boolean>;
}

/** relay is null when Splash's NEAR gas account is not set up: then keys cannot be added or removed. */
export type Receiving = { route: ReceivingRoute; ledger: IntentsLedger; relay: IntentsRelay | null };

export function receivingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return nearRouteEnabled(env) && (env.FUNDING_RECEIVING_ACCOUNT_ENABLED ?? '').trim().toLowerCase() === 'true';
}

/**
 * The live route and ledger, or null. Off unless switched on, and never
 * without the partner key: the route makes permanent addresses only for a
 * known partner.
 */
export function receivingFromEnv(env: NodeJS.ProcessEnv = process.env, fetcher: Fetcher = fetch): Receiving | null {
  if (!receivingEnabled(env)) return null;
  const key = (env.NEAR_INTENTS_API_KEY ?? '').trim();
  if (!key) return null;
  const base = ((env.NEAR_INTENTS_API_URL ?? '').trim() || ONE_CLICK_BASE_URL).replace(/\/+$/, '');
  const rpcRaw = (env.NEAR_RPC_URL ?? '').trim();
  const rpc = /^https:\/\/[^\s]+$/.test(rpcRaw) ? rpcRaw : NEAR_DEFAULT_RPC_URL;
  const ask = async (url: string, init: RequestInit): Promise<{ status: number; body: unknown }> => {
    let response: Response;
    try {
      response = await fetcher(url, { ...init, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS), cache: 'no-store' });
    } catch {
      throw new NearRouteUnavailable('NEAR Intents could not be reached. Nothing was changed; try again.', 'route_unreachable');
    }
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  const partner = { Accept: 'application/json', 'X-API-Key': key };
  const json = { ...partner, 'Content-Type': 'application/json' };
  const settled = (status: number, body: unknown, what: string): unknown => {
    if (status === 400) throw oneClickRefusal(status, body);
    if (status === 401 || status === 403) throw new NearRouteUnavailable(`The route did not accept this server. ${what}`, 'route_not_configured');
    if (status < 200 || status >= 300) throw new NearRouteUnavailable(`The route is not answering right now. ${what}`, 'route_unavailable');
    return body;
  };
  const unread = () => new NearRouteUnavailable('NEAR Intents could not be read right now. Nothing was changed.', 'ledger_unavailable');
  const view = async (method: string, args: unknown): Promise<unknown> => {
    const { status, body } = await ask(rpc, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'query', params: { request_type: 'call_function', finality: 'final', account_id: 'intents.near', method_name: method, args_base64: Buffer.from(JSON.stringify(args)).toString('base64') } }),
    });
    const result = (body as { result?: { result?: unknown; error?: unknown } } | null)?.result;
    if (status !== 200 || !result || result.error || !Array.isArray(result.result)) throw unread();
    try {
      return JSON.parse(Buffer.from(result.result as number[]).toString('utf8'));
    } catch {
      throw unread();
    }
  };
  const origin = new URL(base).origin;
  return {
    route: {
      async authenticate(signed) {
        // The user's own proof. The partner key is not part of this request.
        const { status, body } = await ask(`${base}/v0/auth/authenticate`, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ signedData: signed }) });
        if (status === 400 || status === 401) return null;
        if (status < 200 || status >= 300) throw new NearRouteUnavailable('The route is not answering right now. Nothing was opened.', 'route_unavailable');
        const token = (body as { accessToken?: unknown } | null)?.accessToken;
        return typeof token === 'string' && token.length > 0 && token.length <= 8192 ? token : null;
      },
      async listQuotes(session, next) {
        // A link from the route is followed only on the route's own host.
        let url = `${base}/v0/quotes?filter[swapType]=ANY_INPUT`;
        if (next) {
          if (next.startsWith('/') && !next.startsWith('//')) url = `${origin}${next}`;
          else if (next.startsWith(`${origin}/`)) url = next;
          else throw new OneClickError('The route pointed somewhere else for the rest of its list.', 'bad_answer');
        }
        const { status, body } = await ask(url, { method: 'GET', headers: { ...partner, Authorization: `Bearer ${session}` } });
        return settled(status, body, 'Nothing was opened.');
      },
      async createAddresses(session, request) {
        const { status, body } = await ask(`${base}/v0/quote`, { method: 'POST', headers: { ...json, Authorization: `Bearer ${session}` }, body: JSON.stringify(request) });
        // 400 here is also what the second of two overlapping creates gets: the caller lists again.
        if (status === 400) return { created: false, body };
        return { created: true, body: settled(status, body, 'Nothing was opened.') };
      },
      async generateIntent(request) {
        const { status, body } = await ask(`${base}/v0/generate-intent`, { method: 'POST', headers: json, body: JSON.stringify(request) });
        return settled(status, body, 'Nothing was signed.');
      },
      async submitIntent(request) {
        const { status, body } = await ask(`${base}/v0/submit-intent`, { method: 'POST', headers: json, body: JSON.stringify(request) });
        return settled(status, body, 'Look at this move again in a moment before approving again.');
      },
    },
    ledger: {
      async salt() {
        const value = await view('current_salt', {});
        if (typeof value !== 'string' || !/^[0-9a-f]{8}$/.test(value)) throw unread();
        return value;
      },
      async balances(accountId, tokenIds) {
        const value = await view('mt_batch_balance_of', { account_id: accountId, token_ids: tokenIds });
        if (!Array.isArray(value) || value.length !== tokenIds.length || value.some((v) => typeof v !== 'string' || !/^\d{1,40}$/.test(v))) throw unread();
        return (value as string[]).map((v) => BigInt(v));
      },
      async hasKey(accountId, keyText) {
        const value = await view('has_public_key', { account_id: accountId, public_key: keyText });
        if (typeof value !== 'boolean') throw unread();
        return value;
      },
    },
    relay: intentsRelayFromEnv({ ...env, NEAR_RPC_URL: rpc }, fetcher),
  };
}

// ─── Shared ──────────────────────────────────────────────────────────────

const refuse = (status: number, code: string, error: string): Refusal => ({ ok: false, status, code, error });

function refusalOf(error: unknown): Refusal {
  if (error instanceof NearRouteUnavailable) return refuse(error.status, error.code, error.message);
  if (error instanceof OneClickError) return refuse(error.code === 'bad_request' || error.code === 'below_minimum' ? 400 : 502, error.code, error.message);
  if (error instanceof IntentsAccountError) return refuse(400, error.code, error.message);
  throw error;
}

const OFF = () => refuse(503, 'receiving_not_configured', 'The receiving account is not set up on this server.');

function addressesOf(row: store.ReceivingAccountRow): ReceivingAddress[] {
  return Array.isArray(row.addresses) ? (row.addresses as ReceivingAddress[]) : [];
}

// ─── What the screen shows ───────────────────────────────────────────────

export async function receivingState(deps: FundingDeps, userId: string) {
  if (!deps.receiving) return { ok: true as const, enabled: false as const };
  const account = await store.getReceivingAccount(deps.db, deps.orgId);
  const passkey = await passkeyOf(deps, userId);
  if (!account) return { ok: true as const, enabled: true as const, account: null, passkey: { enrolled: Boolean(passkey) } };
  const keys = await receivingKeys(deps, account, userId);
  let balances: Array<{ origin: string; label: string; chain: string; token: string; decimals: number; kind: string; priceExposed: boolean; amountIn: string }> | null = null;
  try {
    const amounts = await deps.receiving.ledger.balances(account.accountId, ONE_CLICK_ORIGINS.map((o) => ONE_CLICK_ASSETS[o.id].assetId));
    // A coin whose price moves is marked: it stays price-exposed until an owner moves it in as USDC.
    balances = ONE_CLICK_ORIGINS.map((o, i) => ({ origin: o.id, label: o.label, chain: o.chain, token: o.token, decimals: o.decimals, kind: o.kind, priceExposed: isPriceExposed(o.kind), amountIn: amounts[i].toString() }));
  } catch (error) {
    if (!(error instanceof NearRouteUnavailable)) throw error;
  }
  return {
    ok: true as const,
    enabled: true as const,
    account: {
      accountId: account.accountId,
      addresses: addressesOf(account),
      openedAt: account.createdAt.toISOString(),
      /** Whether the person asking can move money out of it through Splash: an owner whose passkey is on it. */
      yours: keys.you.signer,
      keys,
      /** Null when NEAR Intents could not be read just now. */
      balances,
    },
    passkey: { enrolled: Boolean(passkey) },
  };
}

// ─── Open ────────────────────────────────────────────────────────────────

/** The message the owner's passkey signs to prove the account is theirs. It carries no action. */
export async function receivingProof(deps: FundingDeps, userId: string) {
  if (!deps.receiving) return OFF();
  const who = await whoSigns(deps, userId);
  if (!who.ok) return who;
  const { passkey, accountId } = who;
  let payload: string;
  try {
    payload = ownershipPayload({ accountId, saltHex: await deps.receiving.ledger.salt(), now: deps.now(), random: randomBytes(7) });
  } catch (error) {
    return refusalOf(error);
  }
  return { ok: true as const, payload, challenge: webauthnChallenge(payload), rpId: passkey.rpId, browserId: passkey.credential.browserId ?? null };
}

async function permanentAddresses(route: ReceivingRoute, session: string, accountId: string): Promise<unknown[] | null> {
  const find = async () => {
    let next: string | null = null;
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const read = reusableAddressesOfList(await route.listQuotes(session, next), accountId);
      if (read.addresses) return read.addresses;
      if (!read.next) return null;
      next = read.next;
    }
    return null;
  };
  const existing = await find();
  if (existing) return existing;
  const made = await route.createAddresses(session, buildReusableAddressRequest(accountId));
  if (made.created) {
    const fromCreate = reusableAddressesOfCreate(made.body, accountId);
    if (fromCreate) return fromCreate;
  }
  // Refused (another request made them at the same moment) or unreadable: the list is the record.
  return find();
}

/**
 * Whose passkey signs, and for which account: before the account exists, the
 * owner opening it (the account is made from their key); after, an owner
 * whose passkey is on it.
 */
async function whoSigns(deps: FundingDeps, userId: string): Promise<{ ok: true; passkey: Passkey; accountId: string } | Refusal> {
  const account = await store.getReceivingAccount(deps.db, deps.orgId);
  if (account) {
    const signer = await signerFor(deps, userId, account);
    return signer.ok ? { ok: true, passkey: signer.passkey, accountId: account.accountId } : signer;
  }
  if (!(await store.isBusinessOwner(deps.db, deps.orgId, userId))) return refuse(403, 'owner_only', 'Only an owner can open the receiving account.');
  const passkey = await passkeyOf(deps, userId);
  if (!passkey) return refuse(409, 'passkey_required', 'Set up your passkey first. The receiving account is opened with it.');
  return { ok: true, passkey, accountId: passkey.accountId };
}

function assertionOf(value: unknown): PasskeyAssertion {
  const v = (value ?? {}) as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === 'string' && x.length <= 8192 ? x : '');
  return { clientDataJSON: s(v.clientDataJSON), authenticatorData: s(v.authenticatorData), signature: s(v.signature) };
}

/**
 * Open the receiving account, or read its addresses again. Nothing is stored
 * unless the passkey's signature is valid here AND the route accepted it for
 * the account Splash derived: an account id the route does not agree with
 * never reaches a screen.
 */
export async function openReceivingAccount(deps: FundingDeps, userId: string, input: { payload: unknown; assertion: unknown }) {
  if (!deps.receiving) return OFF();
  // Addresses are real ones on real chains.
  if (deps.network !== 'mainnet') return refuse(409, 'route_mainnet_only', 'The receiving account is only used on mainnet. Nothing was opened.');
  const who = await whoSigns(deps, userId);
  if (!who.ok) return who;
  const { passkey, accountId } = who;
  const existing = await store.getReceivingAccount(deps.db, deps.orgId);
  const now = deps.now();
  if (typeof input.payload !== 'string' || !isOwnershipPayload(input.payload, accountId, now)) return refuse(400, 'bad_proof', 'That is not the message Splashz asked your passkey to sign, or it is out of time. Try again.');
  let addresses: ReceivingAddress[];
  try {
    const signed = readPasskeyAssertion({ payload: input.payload, publicKey: passkey.publicKey, rpId: passkey.rpId, assertion: assertionOf(input.assertion) });
    const session = await deps.receiving.route.authenticate(signed);
    if (!session) return refuse(502, 'proof_refused', 'NEAR Intents did not accept your passkey for this account. Nothing was opened.');
    // Only chains whose payer this server can read: an address on any other could take money that never clears.
    const confirmed = await confirmedLanes(deps.nearRoute, deps.env);
    const readable = [...new Set(ONE_CLICK_ORIGINS.filter((o) => originReadable(o.id, deps.env, confirmed)).map((o) => o.chain))];
    addresses = readReceivingAddresses(await permanentAddresses(deps.receiving.route, session, accountId), readable);
  } catch (error) {
    return refusalOf(error);
  }
  if (addresses.length === 0) return refuse(502, 'no_addresses', 'NEAR Intents gave no address Splashz can use on a chain it reads. Nothing was opened.');
  const saved = existing
    ? await store.saveReceivingAccount(deps.db, { ...existing, addresses }, now)
    : await store.saveReceivingAccount(deps.db, {
      id: `ra_${randomUUID()}`, orgId: deps.orgId, accountId, credentialId: passkey.credential.id, publicKey: passkey.credential.publicKey, rpId: passkey.rpId, addresses, openedBy: userId,
    }, now);
  await recordOpeningKey(deps, saved);
  return receivingState(deps, userId);
}

// ─── Move: the price ─────────────────────────────────────────────────────

/**
 * Saved wallets only: money in the receiving account moves on to the Splashz
 * wallet only when the wallet that paid it in is one the business saved and
 * proved. Asked when it is priced, when the move is written and when it is
 * sent. Until then the money stays where it is, in the business's own account.
 */
async function payerNotSaved(deps: FundingDeps, chain: string, payer: unknown): Promise<Refusal | null> {
  const saved = await needSavedWallet(deps.db, deps.orgId, chain, typeof payer === 'string' ? payer : null);
  if (saved.ok) return null;
  return refuse(saved.status, saved.code, 'This money came from a wallet you have not saved and proven. Save the wallet that sent it, sign its message, then move the money. It stays in your receiving account until then.');
}

function arrivalIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MOVE_ARRIVALS) return null;
  const ids = value.map((v) => (typeof v === 'string' ? v.trim() : ''));
  if (ids.some((id) => !/^[0-9A-Za-z]{43,128}$/.test(id)) || new Set(ids).size !== ids.length) return null;
  return ids;
}

/**
 * The price of moving what named transactions paid into the receiving
 * account, as USDC to the Splash Wallet. The amount is not asked for: it is
 * what those transactions paid, or what the account holds of the coin if
 * that is less. Nothing is committed here.
 */
export async function receivingMoveQuote(deps: FundingDeps, wallet: string, input: QuoteInput): Promise<{ ok: true; quote: FundingQuote } | Refusal> {
  if (!deps.receiving || !deps.nearRoute) return OFF();
  const account = await store.getReceivingAccount(deps.db, deps.orgId);
  if (!account) return refuse(409, 'no_receiving_account', 'Open the receiving account first.');
  const origin = oneClickOriginOf(input.sourceChain, input.fromToken);
  if (!origin) return refuse(400, 'bad_request', 'Choose the coin that arrived.');
  if (!originReadable(origin.id, deps.env, await confirmedLanes(deps.nearRoute, deps.env))) return refuse(400, 'bad_request', `${origin.label} is not taken on this server.`);
  const address = addressesOf(account).find((a) => a.chain === origin.chain)?.address;
  if (!address) return refuse(409, 'no_address', `Your receiving account has no ${origin.chainLabel} address.`);
  const txIds = arrivalIds(input.originTxIds);
  if (!txIds) return refuse(400, 'arrivals_required', `Enter the transaction that paid your receiving address (up to ${MAX_MOVE_ARRIVALS}, each once).`);
  if ((await store.liveIntentsNamingArrival(deps.db, deps.orgId, txIds)).length > 0) return refuse(409, 'arrival_already_moved', 'One of those transactions is already in a move. Each arrival is moved once.');
  if (!deps.originReader) return refuse(503, 'origin_reader_missing', 'This server cannot read the sending chain. Nothing was priced.');
  const reading = await deps.originReader({ origin: origin.id, depositAddress: address, txIds });
  if (reading.state === 'pending') return refuse(409, 'arrival_not_final', `That transaction is not final on ${origin.chainLabel} yet. Try again in a minute.`);
  if (reading.state !== 'confirmed') return refuse(400, 'arrival_not_found', `Those transactions do not show one wallet paying ${origin.label} to your receiving address.`);
  const unsaved = await payerNotSaved(deps, origin.chain, reading.address);
  if (unsaved) return unsaved;
  const now = deps.now();
  try {
    const [held] = await deps.receiving.ledger.balances(account.accountId, [ONE_CLICK_ASSETS[origin.id].assetId]);
    const amountIn = reading.amountIn < held ? reading.amountIn : held;
    if (amountIn <= 0n) return refuse(409, 'nothing_to_move', 'Nothing from those transactions is in your receiving account. It may still be arriving, or it was already moved.');
    if (origin.token === 'USDT') {
      // amountIn is in the coin's own units (18 decimals on BNB Chain): the peg guard is asked in USDC's 6.
      const pegMinor = usdcMinorForPeg(amountIn, origin.decimals);
      const peg = await quoteConversion({ asset: 'USDT', amountInMinor: pegMinor > 0n ? pegMinor : 1n, now }, deps.bookReader);
      if (!peg.ok) return peg;
    }
    const slippageBps = input.slippageBps === undefined || input.slippageBps === null ? 50 : Number(input.slippageBps);
    const request = buildReceivingMoveQuoteRequest({ dry: true, origin: origin.id, amountIn, recipient: wallet, accountId: account.accountId, slippageBps, deadline: new Date(now.getTime() + RECEIVING_MOVE_WINDOW_MS), now });
    const body = await deps.nearRoute.quote(request);
    const q = parseOneClickQuote(body, request);
    if (!(deps.verifyRouteQuote ?? verifyOneClickQuote)(body)) throw new OneClickError('The route\'s answer did not carry its signature. No price was made.', 'bad_answer');
    // A coin whose price moves: the market must be deep enough. No size cap here; the coin is already the business's.
    const exposed = priceExposureRefusal(origin.kind, origin.label, q, { cap: false });
    if (exposed) throw exposed;
    const cost = isPriceExposed(origin.kind) ? 0n : routeCostMinor(q.amountIn, origin.decimals, q.estimatedOutMinor);
    return {
      ok: true,
      quote: {
        channel: 'swap',
        destination: wallet,
        asset: origin.token,
        amountMinor: q.amountIn.toString(),
        arrivesMinMinor: q.minOutMinor.toString(),
        lines: cost > 0n ? [{ payee: 'route', label: `${NEAR_ROUTE_LABEL} route cost (estimate)`, amountMinor: cost.toString() }] : [],
        expiresAt: new Date(now.getTime() + QUOTE_TTL_MS).toISOString(),
        sandbox: false,
        detail: {
          route: NEAR_ROUTE_ID,
          label: NEAR_ROUTE_LABEL,
          source: 'receiving',
          origin: origin.id,
          originLabel: origin.label,
          fromChain: origin.chain,
          fromDecimals: ONE_CLICK_ASSETS[origin.id].decimals,
          kind: origin.kind,
          priceExposed: isPriceExposed(origin.kind),
          accountId: account.accountId,
          // If the route cannot convert, the coin goes back to the receiving account.
          refundTo: account.accountId,
          receivingAddress: address,
          originTxIds: reading.txIds,
          // Each transfer within them (its log index): claimed once, by the move that is made (claimArrivals).
          originTransfers: originTransfersOf(reading),
          payer: reading.address,
          paidIn: reading.amountIn.toString(),
          estimatedOutMinor: q.estimatedOutMinor.toString(),
          slippageBps,
          timeEstimateSeconds: q.timeEstimateSeconds,
          quoteRef: q.correlationId,
        },
      },
    };
  } catch (error) {
    return refusalOf(error);
  }
}

/**
 * Called once a move has been stored: if an earlier move of this business
 * names one of the same transactions (two requests at the same moment), this
 * one is ended and refused. The earlier one stands.
 */
export async function claimArrivals(deps: FundingDeps, row: store.IntentRow): Promise<Refusal | null> {
  const detail = ((row.quote as { detail?: { source?: unknown; originTxIds?: unknown; originTransfers?: unknown; fromChain?: unknown } } | null)?.detail ?? {});
  if (detail.source !== 'receiving' || !Array.isArray(detail.originTxIds)) return null;
  const others = (await store.liveIntentsNamingArrival(deps.db, deps.orgId, detail.originTxIds as string[])).filter((o) => o.id !== row.id);
  const earlier = others.some((o) => o.createdAt.getTime() < row.createdAt.getTime() || (o.createdAt.getTime() === row.createdAt.getTime() && o.id < row.id));
  // Each transfer counts once in the database too, whichever business names it (wallet-funding-store.ts claimOriginTransfers).
  const claimed = earlier ? null : await claimOriginTransfers(deps, row, String(detail.fromChain ?? ''), storedTransfers(detail.originTransfers, detail.originTxIds));
  if (!earlier && claimed?.ok !== false) return null;
  await store.advanceIntent(deps.db, { orgId: deps.orgId, id: row.id, from: ['awaiting_funds'], to: 'failed', patch: { failure: 'One of these transactions was already in another move.' }, now: deps.now() });
  return refuse(409, 'arrival_already_moved', 'One of those transactions is already in a move. Each arrival is moved once.');
}

/** The transfers a confirmed reading names; a reading without them (a stand-in reader) counts each whole transaction. */
export function originTransfersOf(reading: { txIds: string[]; transfers?: OriginTransfer[] }): OriginTransfer[] {
  return reading.transfers && reading.transfers.length > 0 ? reading.transfers : reading.txIds.map((txId) => ({ txId, logIndex: -1 }));
}

function storedTransfers(value: unknown, txIds: unknown[]): OriginTransfer[] {
  const list = Array.isArray(value)
    ? value.filter((t): t is OriginTransfer => Boolean(t) && typeof (t as OriginTransfer).txId === 'string' && Number.isInteger((t as OriginTransfer).logIndex))
    : [];
  return list.length > 0 ? list : originTransfersOf({ txIds: txIds.filter((t): t is string => typeof t === 'string') });
}

/**
 * Claim the origin transfers that paid a top-up or a move for it, once and
 * for good (migration 0097). Refused when another top-up or move holds one.
 */
export async function claimOriginTransfers(deps: Pick<FundingDeps, 'db' | 'orgId' | 'now'>, row: Pick<store.IntentRow, 'id'>, chain: string, transfers: OriginTransfer[]) {
  return store.claimOriginTransfers(deps.db, { orgId: deps.orgId, intentId: row.id, chain, transfers: transfers.map((t) => ({ txHash: t.txId, logIndex: t.logIndex })), now: deps.now() });
}

// ─── Move: approve ───────────────────────────────────────────────────────

type MoveDetail = { route?: string; source?: string; origin?: string; accountId?: string; slippageBps?: number; payer?: string };
/** sentAt is written BEFORE the approval is sent: if the answer is lost, the move still counts as sent and keeps its arrivals. */
type StoredMove = { payload: string; sentAt?: string | null; intentHash?: string | null; approvedAt?: string | null };
/** `deadline` is when Splash stops sending the move; `routeDeadline` is the route's own, which the message it wrote carries (closesAt). */
type StoredDeposit = { address: string; deadline: string; routeDeadline?: string; minOutMinor: string; estimatedOutMinor: string; refundFeeIn: string | null; signature: string; timestamp: string; correlationId: string };

async function moveOf(deps: FundingDeps, userId: string, intentId: string) {
  const row = await store.getIntent(deps.db, deps.orgId, intentId);
  if (!row) return refuse(404, 'not_found', 'No such top-up.');
  const detail = ((row.quote as { detail?: MoveDetail } | null)?.detail ?? {}) as MoveDetail;
  const origin = ONE_CLICK_ORIGINS.find((o) => o.id === detail.origin);
  if (row.channel !== 'swap' || detail.route !== NEAR_ROUTE_ID || detail.source !== 'receiving' || !origin) return refuse(409, 'not_receiving_move', 'This top-up is not a move from the receiving account.');
  const account = await store.getReceivingAccount(deps.db, deps.orgId);
  if (!account || account.accountId !== detail.accountId) return refuse(409, 'no_receiving_account', 'This move belongs to a receiving account this business no longer has.');
  const signer = await signerFor(deps, userId, account);
  if (!signer.ok) return signer;
  const { passkey } = signer;
  const instructions = (row.instructions as { deposit?: StoredDeposit; move?: StoredMove } | null) ?? {};
  return { ok: true as const, row, origin, account, passkey, deposit: instructions.deposit ?? null, move: instructions.move ?? null, payer: detail.payer ?? null, slippageBps: Number.isInteger(detail.slippageBps) ? Number(detail.slippageBps) : 50 };
}

const signRequest = (payload: string, passkey: Passkey) => ({ payload, challenge: webauthnChallenge(payload), rpId: passkey.rpId, browserId: passkey.credential.browserId ?? null });

/** A move sent after Splash's own deadline would be refunded, not converted, however long the route's message stays signable. */
const moveInTime = (deposit: StoredDeposit, now: Date) => new Date(deposit.deadline).getTime() > now.getTime();

/**
 * Ask the route to write the move, and hand it to the passkey only if it is
 * the move the business agreed to. Asked once: a second call returns the
 * same message while it is in time.
 */
export async function prepareReceivingMove(deps: FundingDeps, userId: string, intentId: string) {
  if (!deps.receiving || !deps.nearRoute) return OFF();
  const found = await moveOf(deps, userId, intentId);
  if (!found.ok) return found;
  const { row, origin, account, passkey } = found;
  const now = deps.now();
  if (found.move?.approvedAt) return refuse(409, 'already_approved', 'This move was already approved. It is on its way.');
  if (row.status !== 'awaiting_funds') return refuse(409, 'not_open', 'This move is no longer waiting for approval.');
  const unsaved = await payerNotSaved(deps, origin.chain, found.payer);
  if (unsaved) return unsaved;
  if (found.move && found.deposit) {
    if (moveInTime(found.deposit, now) && isReceivingMovePayload(found.move.payload, { accountId: account.accountId, depositAccount: found.deposit.address, origin: origin.id, amountIn: row.amountMinor, notAfter: new Date(found.deposit.routeDeadline ?? found.deposit.deadline), now })) {
      return { ok: true as const, intentId: row.id, sign: signRequest(found.move.payload, passkey), prepared: false };
    }
    return refuse(409, 'move_closed', 'This move ran out of time before it was approved. Start it again.');
  }
  if (deps.network !== 'mainnet') return refuse(409, 'route_mainnet_only', 'This route is only used on mainnet. Nothing was made.');
  const accepted = BigInt(String((row.quote as { arrivesMinMinor?: string } | null)?.arrivesMinMinor ?? '0'));
  let quote: OneClickQuote;
  let payload: unknown;
  try {
    const [held] = await deps.receiving.ledger.balances(account.accountId, [ONE_CLICK_ASSETS[origin.id].assetId]);
    if (held < row.amountMinor) return refuse(409, 'nothing_to_move', 'Your receiving account no longer holds this amount. Nothing was made.');
    const request = buildReceivingMoveQuoteRequest({ dry: false, origin: origin.id, amountIn: row.amountMinor, recipient: row.walletAddress, accountId: account.accountId, slippageBps: found.slippageBps, deadline: new Date(now.getTime() + RECEIVING_MOVE_WINDOW_MS), now });
    const body = await deps.nearRoute.quote(request);
    quote = parseOneClickQuote(body, request);
    if (!(deps.verifyRouteQuote ?? verifyOneClickQuote)(body)) throw new OneClickError('The route\'s answer did not carry its signature. Nothing was made.', 'bad_answer');
    if (!quote.deadline || quote.deadline.getTime() <= now.getTime()) throw new OneClickError('The route\'s offer is already closed. Nothing was made.', 'bad_answer');
    if (quote.minOutMinor < accepted) return refuse(409, 'quote_changed', 'The price moved below the one you accepted. Nothing was made; look at a new price.');
    const exposed = priceExposureRefusal(origin.kind, origin.label, quote, { cap: false });
    if (exposed) throw exposed;
    const written = await deps.receiving.route.generateIntent({ type: 'swap_transfer', standard: 'webauthn', signerId: account.accountId, depositAddress: quote.depositAddress });
    const intent = (written as { intent?: { standard?: unknown; payload?: unknown } } | null)?.intent;
    payload = intent?.standard === 'webauthn' ? intent.payload : null;
  } catch (error) {
    return refusalOf(error);
  }
  const depositAccount = quote.depositAddress as string;
  if (!isReceivingMovePayload(payload, { accountId: account.accountId, depositAccount, origin: origin.id, amountIn: row.amountMinor, notAfter: quote.deadline as Date, now })) {
    return refuse(502, 'bad_move', 'The route wrote a move that is not the one you agreed to. Nothing was signed.');
  }
  const deposit: StoredDeposit = {
    address: depositAccount,
    deadline: closesAt(new Date(now.getTime() + RECEIVING_MOVE_WINDOW_MS), quote.deadline as Date).toISOString(),
    routeDeadline: (quote.deadline as Date).toISOString(),
    minOutMinor: quote.minOutMinor.toString(),
    estimatedOutMinor: quote.estimatedOutMinor.toString(),
    refundFeeIn: quote.refundFeeIn === null ? null : quote.refundFeeIn.toString(),
    signature: quote.signature,
    timestamp: quote.timestamp,
    correlationId: quote.correlationId,
  };
  // Another request may have prepared it meanwhile: the first message stands.
  const again = await moveOf(deps, userId, intentId);
  if (again.ok && again.move) return { ok: true as const, intentId: row.id, sign: signRequest(again.move.payload, passkey), prepared: false };
  const keepUntil = new Date(Math.max(row.expiresAt?.getTime() ?? 0, (quote.deadline as Date).getTime() + 24 * 60 * 60 * 1000));
  const move: StoredMove = { payload };
  const saved = await store.saveMoveOnce(deps.db, deps.orgId, row.id, {
    providerRef: `near:${deposit.address}`,
    instructions: { ...((row.instructions as Record<string, unknown> | null) ?? {}), deposit, move },
    expiresAt: keepUntil,
  });
  if (!saved) {
    const first = await moveOf(deps, userId, intentId);
    if (first.ok && first.move) return { ok: true as const, intentId: row.id, sign: signRequest(first.move.payload, passkey), prepared: false };
    return refuse(409, 'changed', 'This move changed while it was being prepared. Look again.');
  }
  return { ok: true as const, intentId: row.id, sign: signRequest(payload, passkey), prepared: true };
}

/**
 * Send the approved move to the route. The passkey's signature is checked
 * here first, over the exact message that was prepared. Sending the same
 * approval twice cannot move the money twice: the message carries a number
 * the contract takes once.
 */
export async function approveReceivingMove(deps: FundingDeps, userId: string, intentId: string, assertion: unknown) {
  if (!deps.receiving) return OFF();
  const found = await moveOf(deps, userId, intentId);
  if (!found.ok) return found;
  const { row, origin, account, passkey, move, deposit } = found;
  const now = deps.now();
  if (!move || !deposit) return refuse(409, 'not_prepared', 'This move has not been prepared yet.');
  if (move.approvedAt) return { ok: true as const, intentId: row.id, approved: true, intentHash: move.intentHash ?? null, again: true };
  if (row.status !== 'awaiting_funds') return refuse(409, 'not_open', 'This move is no longer waiting for approval.');
  const unsaved = await payerNotSaved(deps, origin.chain, found.payer);
  if (unsaved) return unsaved;
  if (!moveInTime(deposit, now) || !isReceivingMovePayload(move.payload, { accountId: account.accountId, depositAccount: deposit.address, origin: origin.id, amountIn: row.amountMinor, notAfter: new Date(deposit.routeDeadline ?? deposit.deadline), now })) {
    return refuse(409, 'move_closed', 'This move ran out of time before it was approved. Start it again.');
  }
  let intentHash: string | null = null;
  const instructions = (row.instructions as Record<string, unknown> | null) ?? {};
  try {
    const signed = readPasskeyAssertion({ payload: move.payload, publicKey: passkey.publicKey, rpId: passkey.rpId, assertion: assertionOf(assertion) });
    const sending: StoredMove = { ...move, sentAt: move.sentAt ?? now.toISOString() };
    await store.patchIntent(deps.db, deps.orgId, row.id, { instructions: { ...instructions, move: sending } });
    const answer = await deps.receiving.route.submitIntent({ type: 'swap_transfer', signedData: signed });
    const hash = (answer as { intentHash?: unknown } | null)?.intentHash;
    intentHash = typeof hash === 'string' && hash.length <= 128 ? hash : null;
  } catch (error) {
    // A plain refusal on the first try means the route took nothing: the move is not sent, and can be approved again.
    // On a later try, or when the route did not answer, it may have gone through: it stays marked as sent.
    if (error instanceof OneClickError && !move.sentAt) await store.patchIntent(deps.db, deps.orgId, row.id, { instructions: { ...instructions, move } });
    return refusalOf(error);
  }
  const approved: StoredMove = { payload: move.payload, sentAt: move.sentAt ?? now.toISOString(), intentHash, approvedAt: now.toISOString() };
  await store.patchIntent(deps.db, deps.orgId, row.id, { instructions: { ...instructions, move: approved } });
  return { ok: true as const, intentId: row.id, approved: true, intentHash, again: false };
}
