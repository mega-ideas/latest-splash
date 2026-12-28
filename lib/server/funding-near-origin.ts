/**
 * Which wallet paid a NEAR Intents top-up on the chain it came from.
 *
 * The route delivers USDC on Sui from its own solver, so the Sui transaction
 * cannot show whose money it was. The route does name the transaction that
 * funded the deposit address on the origin chain. Splash does not take the
 * route's word for the payer: it reads that transaction from the origin
 * chain itself (a Tron node's solidity endpoint, a Solana node at commitment
 * `finalized`, an Arbitrum, Robinhood Chain, BNB Chain, Ethereum or Base node's receipt at or
 * below its `finalized` block, from a node that answers that chain's id
 * (42161, 4663, 56, 1, 8453), and also a number of blocks deep: 20, 20, 15, 32
 * and 20 by default), checks that it is final, that it succeeded, and that it paid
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
import { isEvmAddress, ONE_CLICK_ORIGINS, type OneClickOrigin, type OriginChain } from '../funding/near-intents.ts';
import { CHAIN_LABEL, EVM_CHAIN_ID, evmConfirmations, evmRpcUrl, isEvmOriginChain, originContract } from '../funding/near-origins.ts';
import { SOLANA_MINTS, readSolTransfer, readSplPayment } from '../funding/solana-origin.ts';
import { TRON_USDT_CONTRACT, normalizeTronAddress, readTrc20Transfers, readTrxTransfer } from '../funding/tron.ts';
import { NEAR_ROUTE_ID, nearDelivery } from './funding-near.ts';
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

/**
 * One transfer on the origin chain, named for good: the transaction and the
 * transfer within it. `logIndex` is the position of the matched Transfer log
 * in the transaction's receipt (an EVM token, a Tron TRC-20), the same
 * whichever node answers; -1 is the whole transaction, where the reader takes
 * one payment per transaction (an EVM chain's own coin, TRX, Solana). With
 * the chain it is the key a top-up or move claims, so one transfer counts
 * once (wallet-funding-store.ts claimOriginTransfers). `txId` is lower case
 * where the chain's hashes are hex.
 */
export type OriginTransfer = { txId: string; logIndex: number };

export type OriginReading =
  | { state: 'confirmed'; chain: OriginChain; address: string; amountIn: bigint; txIds: string[]; transfers: OriginTransfer[] }
  /**
   * Not final on the origin chain yet, or the node did not answer. Ask again.
   * `slow` when the node failed or timed out even after a retry; `notice` is
   * then the line the business is shown ("BNB Chain is slow ...").
   */
  | { state: 'pending'; reason: string; slow?: boolean; notice?: string }
  /** Read, and it does not name one payer of this deposit address. It stays held. */
  | { state: 'unconfirmed'; reason: string };

export type OriginReader = (input: { origin: OneClickOrigin; depositAddress: string; txIds: string[] }) => Promise<OriginReading>;

type Fetcher = typeof fetch;
type OnePayment = { state: 'paid'; from: string; amount: bigint; transfers: OriginTransfer[] } | { state: 'pending'; reason: string } | { state: 'unconfirmed'; reason: string };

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
  return { state: 'paid', from: mine[0].from, amount: mine.reduce((sum, t) => sum + t.amount, 0n), transfers: mine.map((t) => ({ txId: reading.txId, logIndex: t.logIndex })) };
}

/**
 * Native TRX (Sky, 20 Dec 2026): one TransferContract, final on a solidity
 * node, straight to this top-up's address, signed by one key of the account
 * that sent it (lib/funding/tron.ts readTrxTransfer). Otherwise held.
 */
async function trxPayment(env: NodeJS.ProcessEnv, fetcher: Fetcher, depositAddress: string, txId: string): Promise<OnePayment> {
  if (!TRON_TX_ID.test(txId)) return { state: 'unconfirmed', reason: 'The route named something that is not a Tron transaction.' };
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const key = (env.TRONGRID_API_KEY ?? '').trim();
  if (key) headers['TRON-PRO-API-KEY'] = key;
  let tx: unknown;
  try {
    const res = await fetcher(`${baseUrl(env.TRON_API_URL, TRON_DEFAULT_API_URL)}/walletsolidity/gettransactionbyid`, {
      method: 'POST', headers, body: JSON.stringify({ value: txId.toLowerCase(), visible: false }), signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { state: 'pending', reason: `The Tron node answered ${res.status}.` };
    tx = await res.json();
  } catch {
    return { state: 'pending', reason: 'The Tron node could not be reached.' };
  }
  const reading = readTrxTransfer(tx);
  if (reading.state === 'not_final') return { state: 'pending', reason: 'The Tron transaction is not final yet.' };
  if (reading.state === 'failed') return { state: 'unconfirmed', reason: 'The Tron transaction the route named did not succeed.' };
  if (reading.state === 'not_direct') return { state: 'unconfirmed', reason: reading.reason };
  if (reading.txId !== txId.toLowerCase()) return { state: 'unconfirmed', reason: 'The Tron node answered about another transaction.' };
  if (reading.to !== normalizeTronAddress(depositAddress)) return { state: 'unconfirmed', reason: 'That Tron transaction did not pay this top-up’s address directly.' };
  return { state: 'paid', from: reading.from, amount: reading.amount, transfers: [{ txId: reading.txId, logIndex: -1 }] };
}

/** A finalized Solana transaction from the node, or why there is none to read. */
async function solanaTransaction(env: NodeJS.ProcessEnv, fetcher: Fetcher, signature: string): Promise<{ ok: true; result: unknown } | Exclude<OnePayment, { state: 'paid' }>> {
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
  return { ok: true, result: body.result ?? null };
}

async function solanaPayment(env: NodeJS.ProcessEnv, fetcher: Fetcher, mint: string, depositAddress: string, signature: string): Promise<OnePayment> {
  const answer = await solanaTransaction(env, fetcher, signature);
  if (!('ok' in answer)) return answer;
  const reading = readSplPayment(answer.result, mint, depositAddress);
  if (reading.state === 'not_final') return { state: 'pending', reason: 'The Solana transaction is not final yet.' };
  if (reading.state === 'failed') return { state: 'unconfirmed', reason: 'The Solana transaction the route named did not succeed.' };
  if (reading.received <= 0n) return { state: 'unconfirmed', reason: 'That Solana transaction paid none of the coin to this top-up’s address.' };
  if (reading.payers.length !== 1) return { state: 'unconfirmed', reason: reading.payers.length === 0 ? 'No wallet holds less of the coin after that Solana transaction.' : 'More than one wallet paid in that Solana transaction.' };
  const [payer] = reading.payers;
  if (payer.owner.startsWith('account:')) return { state: 'unconfirmed', reason: 'The Solana node did not name the wallet that paid.' };
  if (payer.amount < reading.received) return { state: 'unconfirmed', reason: 'The wallet that paid sent less than this top-up’s address received.' };
  return { state: 'paid', from: payer.owner, amount: reading.received, transfers: [{ txId: signature, logIndex: -1 }] };
}

/**
 * Native SOL (Sky, 20 Dec 2026): finalized, one signer, and System Program
 * transfers straight from that signer to this top-up's address
 * (lib/funding/solana-origin.ts readSolTransfer). Otherwise held.
 */
async function solPayment(env: NodeJS.ProcessEnv, fetcher: Fetcher, depositAddress: string, signature: string): Promise<OnePayment> {
  const answer = await solanaTransaction(env, fetcher, signature);
  if (!('ok' in answer)) return answer;
  const reading = readSolTransfer(answer.result, depositAddress);
  if (reading.state === 'not_final') return { state: 'pending', reason: 'The Solana transaction is not final yet.' };
  if (reading.state === 'failed') return { state: 'unconfirmed', reason: 'The Solana transaction the route named did not succeed.' };
  if (reading.state === 'not_direct') return { state: 'unconfirmed', reason: reading.reason };
  return { state: 'paid', from: reading.from, amount: reading.received, transfers: [{ txId: signature, logIndex: -1 }] };
}

const EVM_TX = /^0x[0-9a-fA-F]{64}$/;
/** keccak256("Transfer(address,address,uint256)"), the ERC-20 transfer event. */
export const ERC20_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const WORD = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS_WORD = /^0x0{24}([0-9a-fA-F]{40})$/;

/**
 * One ERC-20 payment on an EVM chain (Arbitrum, Robinhood Chain, BNB Chain,
 * Ethereum), read from a node: the receipt must be for the transaction asked about, have
 * succeeded, and sit in a block at or below the chain's `finalized` block.
 * Where the chain has a chain id set (EVM_CHAIN_ID), the node must answer it
 * first; where it has a block count (evmConfirmations), the block must also be
 * that many deep counted from the node's latest block, the block itself
 * counting as one. Only Transfer
 * events from the coin's own contract (from the route's token list) to this
 * deposit address count, and they must name exactly one sender.
 *
 * The chain's own coin (ETH or BNB, `contract` null) has no Transfer event: the
 * transaction itself must be to this deposit address with a value, and its
 * signer is the payer. A coin passed on by a contract (a smart wallet, an
 * exchange's batch) shows no such transaction and stays held.
 */
async function evmPayment(rpc: string, fetcher: Fetcher, chainLabel: string, token: string, contract: string | null, depositAddress: string, txHash: string, depth: { chainId?: number; confirmations: number } = { confirmations: 0 }): Promise<OnePayment> {
  if (!EVM_TX.test(txHash)) return { state: 'unconfirmed', reason: `The route named something that is not a ${chainLabel} transaction.` };
  if (!isEvmAddress(depositAddress)) return { state: 'unconfirmed', reason: `This top-up's address is not a ${chainLabel} address.` };
  const call = async (method: string, params: unknown[]): Promise<{ ok: true; result: unknown } | { ok: false; reason: string }> => {
    try {
      const res = await fetcher(rpc, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return { ok: false, reason: `The ${chainLabel} node answered ${res.status}.` };
      const body = (await res.json()) as { result?: unknown; error?: unknown } | null;
      if (!body || typeof body !== 'object' || body.error) return { ok: false, reason: `The ${chainLabel} node did not answer the question.` };
      return { ok: true, result: body.result ?? null };
    } catch {
      return { ok: false, reason: `The ${chainLabel} node could not be reached.` };
    }
  };
  if (depth.chainId !== undefined) {
    const idAnswer = await call('eth_chainId', []);
    if (!idAnswer.ok) return { state: 'pending', reason: idAnswer.reason };
    const id = idAnswer.result;
    if (typeof id !== 'string' || !/^0x[0-9a-fA-F]{1,16}$/.test(id) || BigInt(id) !== BigInt(depth.chainId)) return { state: 'pending', reason: `The ${chainLabel} node set on this server is for another chain, so the wallet that paid cannot be read.` };
  }
  const receiptAnswer = await call('eth_getTransactionReceipt', [txHash]);
  if (!receiptAnswer.ok) return { state: 'pending', reason: receiptAnswer.reason };
  const receipt = receiptAnswer.result as { transactionHash?: unknown; status?: unknown; blockNumber?: unknown; logs?: unknown } | null;
  if (!receipt) return { state: 'pending', reason: `The ${chainLabel} transaction is not in a block yet.` };
  if (typeof receipt.transactionHash !== 'string' || receipt.transactionHash.toLowerCase() !== txHash.toLowerCase()) return { state: 'unconfirmed', reason: `The ${chainLabel} node answered about another transaction.` };
  if (receipt.status !== '0x1') return { state: 'unconfirmed', reason: `The ${chainLabel} transaction the route named did not succeed.` };
  if (typeof receipt.blockNumber !== 'string' || !/^0x[0-9a-fA-F]{1,16}$/.test(receipt.blockNumber)) return { state: 'unconfirmed', reason: `The ${chainLabel} node gave no block for that transaction.` };
  const finalAnswer = await call('eth_getBlockByNumber', ['finalized', false]);
  if (!finalAnswer.ok) return { state: 'pending', reason: finalAnswer.reason };
  const finalized = (finalAnswer.result as { number?: unknown } | null)?.number;
  if (typeof finalized !== 'string' || !/^0x[0-9a-fA-F]{1,16}$/.test(finalized)) return { state: 'pending', reason: `The ${chainLabel} node did not say which block is final.` };
  if (BigInt(receipt.blockNumber) > BigInt(finalized)) return { state: 'pending', reason: `The ${chainLabel} transaction is not final yet.` };
  if (depth.confirmations > 0) {
    const latestAnswer = await call('eth_blockNumber', []);
    if (!latestAnswer.ok) return { state: 'pending', reason: latestAnswer.reason };
    const latest = latestAnswer.result;
    if (typeof latest !== 'string' || !/^0x[0-9a-fA-F]{1,16}$/.test(latest)) return { state: 'pending', reason: `The ${chainLabel} node did not say which block is its latest.` };
    if (BigInt(latest) - BigInt(receipt.blockNumber) + 1n < BigInt(depth.confirmations)) return { state: 'pending', reason: `The ${chainLabel} transaction is not ${depth.confirmations} blocks deep yet.` };
  }
  const to = depositAddress.toLowerCase();
  if (contract === null) {
    const txAnswer = await call('eth_getTransactionByHash', [txHash]);
    if (!txAnswer.ok) return { state: 'pending', reason: txAnswer.reason };
    const tx = txAnswer.result as { hash?: unknown; from?: unknown; to?: unknown; value?: unknown } | null;
    if (!tx || typeof tx.hash !== 'string' || tx.hash.toLowerCase() !== txHash.toLowerCase()) return { state: 'unconfirmed', reason: `The ${chainLabel} node answered about another transaction.` };
    if (typeof tx.to !== 'string' || tx.to.toLowerCase() !== to) return { state: 'unconfirmed', reason: `That ${chainLabel} transaction did not pay this top-up’s address directly.` };
    if (typeof tx.value !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(tx.value) || BigInt(tx.value) <= 0n) return { state: 'unconfirmed', reason: `That ${chainLabel} transaction sent no ${token}.` };
    if (typeof tx.from !== 'string' || !isEvmAddress(tx.from.toLowerCase())) return { state: 'unconfirmed', reason: `That ${chainLabel} transaction names no wallet that paid.` };
    return { state: 'paid', from: tx.from.toLowerCase(), amount: BigInt(tx.value), transfers: [{ txId: txHash.toLowerCase(), logIndex: -1 }] };
  }
  const mine: Array<{ from: string; amount: bigint; logIndex: number }> = [];
  const logs: unknown[] = Array.isArray(receipt.logs) ? receipt.logs : [];
  for (const [logIndex, raw] of logs.entries()) {
    const log = raw as { address?: unknown; topics?: unknown; data?: unknown; removed?: unknown } | null;
    if (!log || log.removed === true || typeof log.address !== 'string' || log.address.toLowerCase() !== contract) continue;
    const topics = log.topics;
    if (!Array.isArray(topics) || topics.length !== 3 || String(topics[0]).toLowerCase() !== ERC20_TRANSFER_TOPIC) continue;
    const fromWord = ADDRESS_WORD.exec(String(topics[1]));
    const toWord = ADDRESS_WORD.exec(String(topics[2]));
    if (!fromWord || !toWord || `0x${toWord[1].toLowerCase()}` !== to) continue;
    if (typeof log.data !== 'string' || !WORD.test(log.data)) continue;
    const amount = BigInt(log.data);
    if (amount <= 0n) continue;
    mine.push({ from: `0x${fromWord[1].toLowerCase()}`, amount, logIndex });
  }
  const senders = new Set(mine.map((t) => t.from));
  if (senders.size !== 1) return { state: 'unconfirmed', reason: senders.size === 0 ? `That ${chainLabel} transaction paid none of the coin to this top-up’s address.` : `More than one wallet paid this top-up’s address in that ${chainLabel} transaction.` };
  // A mint (from the zero address) names no wallet.
  if (!isEvmAddress(mine[0].from)) return { state: 'unconfirmed', reason: `That ${chainLabel} transaction names no wallet that paid.` };
  return { state: 'paid', from: mine[0].from, amount: mine.reduce((sum, t) => sum + t.amount, 0n), transfers: mine.map((t) => ({ txId: txHash.toLowerCase(), logIndex: t.logIndex })) };
}

export type OriginReaderOptions = {
  /** Tries per request to a node, the first included. Default 2: one retry. */
  attempts?: number;
  /** Wait before a retry, times the try's number. Default 250 ms. */
  backoffMs?: number;
  /** Replaced in tests. */
  sleep?: (ms: number) => Promise<void>;
};

const NODE_TIMEOUT_MS = 10_000;

/**
 * A node that fails (no answer, a timeout, a 5xx or 429) is asked again,
 * each try with its own timeout. `slow` is set when a request still failed
 * after its last try: the reading is then pending, never a confirmation, and
 * the business is told the chain is slow.
 */
function retryingFetcher(fetcher: Fetcher, options: OriginReaderOptions): { fetch: Fetcher; slow: () => boolean } {
  const attempts = Number.isInteger(options.attempts) && (options.attempts as number) >= 1 ? (options.attempts as number) : 2;
  const backoffMs = options.backoffMs ?? 250;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let failed = false;
  const fetchAgain = async (input: Parameters<Fetcher>[0], init?: Parameters<Fetcher>[1]): Promise<Response> => {
    for (let attempt = 1; ; attempt += 1) {
      const last = attempt >= attempts;
      try {
        const res = await fetcher(input, { ...init, signal: AbortSignal.timeout(NODE_TIMEOUT_MS) });
        if (res.status >= 500 || res.status === 429) {
          if (!last) {
            await sleep(backoffMs * attempt);
            continue;
          }
          failed = true;
        }
        return res;
      } catch (error) {
        if (!last) {
          await sleep(backoffMs * attempt);
          continue;
        }
        failed = true;
        throw error;
      }
    }
  };
  return { fetch: fetchAgain as Fetcher, slow: () => failed };
}

/** The line a business is shown while a chain's node is failing. */
export function chainSlowNotice(chain: OriginChain): string {
  return `${CHAIN_LABEL[chain]} is slow. Your money is not affected: it stays held until the payment can be read, and Splashz checks again.`;
}

/** Reads the origin chain. `fetcher` is replaced in tests. */
export function originReaderFromEnv(env: NodeJS.ProcessEnv = process.env, fetcher: Fetcher = fetch, options: OriginReaderOptions = {}): OriginReader {
  return async (input) => {
    const def = ONE_CLICK_ORIGINS.find((o) => o.id === input.origin);
    if (!def) return { state: 'unconfirmed', reason: 'Splashz does not read that chain.' };
    const node = retryingFetcher(fetcher, options);
    const reading = await readOrigin(env, node.fetch, def, input);
    // The node failed even after a retry: never a confirmation; the money stays held and the business is told why it waits.
    if (reading.state === 'pending' && node.slow()) return { ...reading, slow: true, notice: chainSlowNotice(def.chain) };
    return reading;
  };
}

async function readOrigin(env: NodeJS.ProcessEnv, fetcher: Fetcher, def: (typeof ONE_CLICK_ORIGINS)[number], { depositAddress, txIds }: { depositAddress: string; txIds: string[] }): Promise<OriginReading> {
  // An EVM chain is read from its node. With none set, the payer cannot be read, and the money stays held.
  const evm = isEvmOriginChain(def.chain) ? { rpc: evmRpcUrl(def.chain, env), contract: originContract(def.id), depth: { chainId: EVM_CHAIN_ID[def.chain], confirmations: evmConfirmations(def.chain, env) } } : null;
  if (evm && !evm.rpc) return { state: 'unconfirmed', reason: `This server has no ${CHAIN_LABEL[def.chain]} node set, so the wallet that paid cannot be read.` };
  const ids = [...new Set(txIds.map((t) => t.trim()).filter(Boolean))];
  if (ids.length === 0) return { state: 'pending', reason: 'The route has not named the transaction that paid yet.' };
  if (ids.length > 5) return { state: 'unconfirmed', reason: 'The route named too many transactions to read.' };
  let payer: string | null = null;
  let amountIn = 0n;
  const transfers: OriginTransfer[] = [];
  for (const id of ids) {
    const one = evm
      ? await evmPayment(evm.rpc as string, fetcher, CHAIN_LABEL[def.chain], def.token, evm.contract, depositAddress, id, evm.depth)
      : def.id === 'TRON_TRX'
        ? await trxPayment(env, fetcher, depositAddress, id)
        : def.chain === 'TRON'
          ? await tronPayment(env, fetcher, depositAddress, id)
          : def.id === 'SOL_SOL'
            ? await solPayment(env, fetcher, depositAddress, id)
            : await solanaPayment(env, fetcher, SOLANA_MINTS[def.token as 'USDC' | 'USDT'], depositAddress, id);
    if (one.state !== 'paid') return one;
    if (payer !== null && payer !== one.from) return { state: 'unconfirmed', reason: 'More than one wallet paid this top-up’s address.' };
    payer = one.from;
    amountIn += one.amount;
    transfers.push(...one.transfers);
  }
  return { state: 'confirmed', chain: def.chain, address: payer as string, amountIn, txIds: ids, transfers };
}

const SUI_DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Record what a completed NEAR Intents top-up delivered on Sui, with the
 * wallet that paid on the origin chain when the chain confirms one. Safe to
 * call again: a deposit already recorded with its payer unconfirmed (the
 * origin was not final, or the node was down) is decided again once the
 * payer is confirmed, and one already decided is left alone. The origin
 * transfers that paid are claimed for this top-up first: a transfer another
 * top-up or move already holds confirms nothing here, and the deposit stays
 * held. Nothing is credited while a node is down; the reading is then
 * pending and `slow`, with the line the business is shown.
 */
export async function settleNearDelivery(deps: FundingDeps, intentId: string, record: DepositRecorder): Promise<{ recorded: number; origin: OriginReading | null }> {
  if (!deps.nearRoute) return { recorded: 0, origin: null };
  // Nothing left to do once every deposit of this top-up has its payer.
  if ((await store.intentHasDeposits(deps.db, deps.orgId, intentId)) && (await store.unconfirmedRouteDeposits(deps.db, deps.orgId, intentId)).length === 0) return { recorded: 0, origin: null };
  const delivery = await nearDelivery({ db: deps.db, orgId: deps.orgId, network: deps.network, now: deps.now, route: deps.nearRoute }, intentId);
  if (!delivery) return { recorded: 0, origin: null };
  let origin = deps.originReader ? await deps.originReader({ origin: delivery.origin, depositAddress: delivery.depositAddress, txIds: delivery.originTxIds }) : null;
  if (origin?.state === 'confirmed') {
    // One origin transfer counts for one top-up or move, for good (chain, hash, log index; migration 0097).
    // Another one holding it: this delivery's payer is not confirmed by it, and the deposit stays held.
    const transfers = origin.transfers && origin.transfers.length > 0 ? origin.transfers : origin.txIds.map((txId) => ({ txId, logIndex: -1 }));
    const claim = await store.claimOriginTransfers(deps.db, { orgId: deps.orgId, intentId, chain: origin.chain, transfers: transfers.map((t) => ({ txHash: t.txId, logIndex: t.logIndex })), now: deps.now() });
    if (!claim.ok) origin = { state: 'unconfirmed', reason: 'That transaction on the origin chain already paid another top-up, so it does not count for this one.' };
  }
  const routeOrigin = origin?.state === 'confirmed' ? { chain: origin.chain, address: origin.address } : undefined;
  let recorded = 0;
  for (const digest of delivery.destinationTxIds.filter((d) => SUI_DIGEST.test(d)).slice(0, 4)) {
    const result = await record(deps, { digest, intentId, routeOrigin });
    if (result.ok) recorded += 1;
  }
  return { recorded, origin };
}

/**
 * Read the origin chain again for one held deposit, before it is looked at
 * again ("Check again" in the funding history). A chain that takes longer to
 * make a payment final than a person keeps the page open (Ethereum, about 15
 * minutes; Base, about 20) would otherwise leave the deposit held with nothing to read it.
 *
 * If the page was closed before the USDC landed, the wallet's watcher recorded
 * it as a plain transfer from a stranger, tied to no top-up. The business's
 * newest NEAR Intents top-ups that have not arrived (a cancelled one too: money
 * can still be sent to its address) are then asked about: only the one
 * whose route names this very Sui transaction takes the deposit.
 *
 * Does nothing for any other deposit. It clears nothing by itself: the
 * deposit is decided by the recorder, as ever.
 */
export async function settleHeldNearDeposit(deps: FundingDeps, depositId: string, record: DepositRecorder): Promise<void> {
  const row = await store.getDeposit(deps.db, deps.orgId, depositId);
  if (!deps.nearRoute || !row || row.status !== 'held' || row.originChain !== 'SUI') return;
  if (row.intentId) {
    if (row.channel === 'swap') await settleNearDelivery(deps, row.intentId, record);
    return;
  }
  if (row.channel !== 'wallet') return;
  const open = (await store.listIntents(deps.db, deps.orgId))
    .filter((i) => i.provider === NEAR_ROUTE_ID && i.status !== 'arrived' && i.walletAddress === row.walletAddress)
    .slice(0, UNTIED_LOOKUPS);
  for (const intent of open) {
    await settleNearDelivery(deps, intent.id, record);
    if ((await store.getDeposit(deps.db, deps.orgId, depositId))?.intentId) return;
  }
}

/** How many unfinished top-ups one "Check again" asks the route about. */
const UNTIED_LOOKUPS = 10;
