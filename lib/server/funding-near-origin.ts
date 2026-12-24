/**
 * Which wallet paid a NEAR Intents top-up on the chain it came from.
 *
 * The route delivers USDC on Sui from its own solver, so the Sui transaction
 * cannot show whose money it was. The route does name the transaction that
 * funded the deposit address on the origin chain. Splash does not take the
 * route's word for the payer: it reads that transaction from the origin
 * chain itself (a Tron node's solidity endpoint, a Solana node at commitment
 * `finalized`), checks that it is final, that it succeeded, and that it paid
 * the origin token to the deposit address this top-up was given, and takes
 * the sender from the chain's own record.
 *
 * Confirmed only when exactly one wallet paid. Two payers, a payment to
 * another address, a failed or missing transaction, or a node that does not
 * answer all leave the origin unconfirmed, and the deposit stays held.
 *
 * Confirming the payer does not clear anything by itself. The deposit is
 * then attributed to that wallet and decided like any other: it clears only
 * if the business has proven the wallet is its own and screening passes.
 */
import { ONE_CLICK_ORIGINS, type OneClickOrigin } from '../funding/near-intents.ts';
import { SOLANA_MINTS, readSplPayment } from '../funding/solana-origin.ts';
import { TRON_USDT_CONTRACT, normalizeTronAddress, readTrc20Transfers } from '../funding/tron.ts';
import { nearDelivery } from './funding-near.ts';
import * as store from './wallet-funding-store.ts';
import type { FundingDeps, RecordDepositInput } from './wallet-funding.ts';

/**
 * The deposit recorder (wallet-funding.ts `recordDeposit`), handed in by the
 * route that calls this. Recording a deposit is an Add funds action: only a
 * route that has checked the Add funds access holds it, so nothing here can
 * record one by another path.
 */
export type DepositRecorder = (deps: FundingDeps, input: RecordDepositInput) => Promise<{ ok: boolean }>;

export const TRON_DEFAULT_API_URL = 'https://api.trongrid.io';
export const SOLANA_DEFAULT_RPC_URL = 'https://api.mainnet-beta.solana.com';

export type OriginReading =
  | { state: 'confirmed'; chain: 'TRON' | 'SOLANA'; address: string; amountIn: bigint; txIds: string[] }
  /** Not final on the origin chain yet, or the node did not answer. Ask again. */
  | { state: 'pending'; reason: string }
  /** Read, and it does not name one payer of this deposit address. It stays held. */
  | { state: 'unconfirmed'; reason: string };

export type OriginReader = (input: { origin: OneClickOrigin; depositAddress: string; txIds: string[] }) => Promise<OriginReading>;

type Fetcher = typeof fetch;
type OnePayment = { state: 'paid'; from: string; amount: bigint } | { state: 'pending'; reason: string } | { state: 'unconfirmed'; reason: string };

const TRON_TX_ID = /^[0-9a-fA-F]{64}$/;
const SOLANA_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

function baseUrl(raw: string | undefined, fallback: string): string {
  const s = (raw ?? '').trim();
  return /^https:\/\/[^\s]+$/.test(s) ? s.replace(/\/+$/, '') : fallback;
}

async function tronPayment(env: NodeJS.ProcessEnv, fetcher: Fetcher, depositAddress: string, txId: string): Promise<OnePayment> {
  if (!TRON_TX_ID.test(txId)) return { state: 'unconfirmed', reason: 'The route named something that is not a Tron transaction.' };
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const key = (env.TRONGRID_API_KEY ?? '').trim();
  if (key) headers['TRON-PRO-API-KEY'] = key;
  let info: unknown;
  try {
    const res = await fetcher(`${baseUrl(env.TRON_API_URL, TRON_DEFAULT_API_URL)}/walletsolidity/gettransactioninfobyid`, {
      method: 'POST', headers, body: JSON.stringify({ value: txId.toLowerCase() }), signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { state: 'pending', reason: `The Tron node answered ${res.status}.` };
    info = await res.json();
  } catch {
    return { state: 'pending', reason: 'The Tron node could not be reached.' };
  }
  const reading = readTrc20Transfers(info, TRON_USDT_CONTRACT);
  if (reading.state === 'not_final') return { state: 'pending', reason: 'The Tron transaction is not final yet.' };
  if (reading.state === 'failed') return { state: 'unconfirmed', reason: 'The Tron transaction the route named did not succeed.' };
  if (reading.txId !== txId.toLowerCase()) return { state: 'unconfirmed', reason: 'The Tron node answered about another transaction.' };
  const to = normalizeTronAddress(depositAddress);
  const mine = reading.transfers.filter((t) => t.to === to && t.amount > 0n);
  const senders = new Set(mine.map((t) => t.from));
  if (senders.size !== 1) return { state: 'unconfirmed', reason: senders.size === 0 ? 'That Tron transaction paid no USDT to this top-up’s address.' : 'More than one wallet paid this top-up’s address in that transaction.' };
  return { state: 'paid', from: mine[0].from, amount: mine.reduce((sum, t) => sum + t.amount, 0n) };
}

async function solanaPayment(env: NodeJS.ProcessEnv, fetcher: Fetcher, mint: string, depositAddress: string, signature: string): Promise<OnePayment> {
  if (!SOLANA_SIGNATURE.test(signature)) return { state: 'unconfirmed', reason: 'The route named something that is not a Solana transaction.' };
  let body: { result?: unknown; error?: unknown };
  try {
    const res = await fetcher(baseUrl(env.SOLANA_RPC_URL, SOLANA_DEFAULT_RPC_URL), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [signature, { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 0 }] }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { state: 'pending', reason: `The Solana node answered ${res.status}.` };
    body = (await res.json()) as typeof body;
  } catch {
    return { state: 'pending', reason: 'The Solana node could not be reached.' };
  }
  if (!body || typeof body !== 'object' || body.error) return { state: 'pending', reason: 'The Solana node did not answer the question.' };
  // The node's answer must be about the signature asked for.
  const signatures = (body.result as { transaction?: { signatures?: unknown } } | null)?.transaction?.signatures;
  if (body.result && !(Array.isArray(signatures) && signatures.includes(signature))) return { state: 'unconfirmed', reason: 'The Solana node answered about another transaction.' };
  const reading = readSplPayment(body.result, mint, depositAddress);
  if (reading.state === 'not_final') return { state: 'pending', reason: 'The Solana transaction is not final yet.' };
  if (reading.state === 'failed') return { state: 'unconfirmed', reason: 'The Solana transaction the route named did not succeed.' };
  if (reading.received <= 0n) return { state: 'unconfirmed', reason: 'That Solana transaction paid none of the coin to this top-up’s address.' };
  if (reading.payers.length !== 1) return { state: 'unconfirmed', reason: reading.payers.length === 0 ? 'No wallet holds less of the coin after that Solana transaction.' : 'More than one wallet paid in that Solana transaction.' };
  const [payer] = reading.payers;
  if (payer.owner.startsWith('account:')) return { state: 'unconfirmed', reason: 'The Solana node did not name the wallet that paid.' };
  if (payer.amount < reading.received) return { state: 'unconfirmed', reason: 'The wallet that paid sent less than this top-up’s address received.' };
  return { state: 'paid', from: payer.owner, amount: reading.received };
}

/** Reads the origin chain. `fetcher` is replaced in tests. */
export function originReaderFromEnv(env: NodeJS.ProcessEnv = process.env, fetcher: Fetcher = fetch): OriginReader {
  return async ({ origin, depositAddress, txIds }) => {
    const def = ONE_CLICK_ORIGINS.find((o) => o.id === origin);
    if (!def) return { state: 'unconfirmed', reason: 'Splash does not read that chain.' };
    const ids = [...new Set(txIds.map((t) => t.trim()).filter(Boolean))];
    if (ids.length === 0) return { state: 'pending', reason: 'The route has not named the transaction that paid yet.' };
    if (ids.length > 5) return { state: 'unconfirmed', reason: 'The route named too many transactions to read.' };
    let payer: string | null = null;
    let amountIn = 0n;
    for (const id of ids) {
      const one = def.chain === 'TRON'
        ? await tronPayment(env, fetcher, depositAddress, id)
        : await solanaPayment(env, fetcher, SOLANA_MINTS[def.token], depositAddress, id);
      if (one.state !== 'paid') return one;
      if (payer !== null && payer !== one.from) return { state: 'unconfirmed', reason: 'More than one wallet paid this top-up’s address.' };
      payer = one.from;
      amountIn += one.amount;
    }
    return { state: 'confirmed', chain: def.chain, address: payer as string, amountIn, txIds: ids };
  };
}

const SUI_DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Record what a completed NEAR Intents top-up delivered on Sui, with the
 * wallet that paid on the origin chain when the chain confirms one. Safe to
 * call again: a deposit already recorded with its payer unconfirmed (the
 * origin was not final, or the node was down) is decided again once the
 * payer is confirmed, and one already decided is left alone.
 */
export async function settleNearDelivery(deps: FundingDeps, intentId: string, record: DepositRecorder): Promise<{ recorded: number; origin: OriginReading | null }> {
  if (!deps.nearRoute) return { recorded: 0, origin: null };
  // Nothing left to do once every deposit of this top-up has its payer.
  if ((await store.intentHasDeposits(deps.db, deps.orgId, intentId)) && (await store.unconfirmedRouteDeposits(deps.db, deps.orgId, intentId)).length === 0) return { recorded: 0, origin: null };
  const delivery = await nearDelivery({ db: deps.db, orgId: deps.orgId, network: deps.network, now: deps.now, route: deps.nearRoute }, intentId);
  if (!delivery) return { recorded: 0, origin: null };
  const origin = deps.originReader ? await deps.originReader({ origin: delivery.origin, depositAddress: delivery.depositAddress, txIds: delivery.originTxIds }) : null;
  const routeOrigin = origin?.state === 'confirmed' ? { chain: origin.chain, address: origin.address } : undefined;
  let recorded = 0;
  for (const digest of delivery.destinationTxIds.filter((d) => SUI_DIGEST.test(d)).slice(0, 4)) {
    const result = await record(deps, { digest, intentId, routeOrigin });
    if (result.ok) recorded += 1;
  }
  return { recorded, origin };
}
