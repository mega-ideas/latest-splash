/**
 * Tron, as far as funding needs it: addresses, and reading who sent USDT in
 * a transaction. No I/O. The caller fetches the transaction information from
 * a Tron node and hands it in.
 *
 * Addresses (developers.tron.network, "Account"): 21 bytes, the first always
 * 0x41, shown as Base58Check: those 21 bytes plus the first 4 bytes of their
 * double SHA-256, 34 characters starting with T. The last 20 bytes are the
 * same 20 bytes an Ethereum address has.
 *
 * Finality ("Confirmation semantics"): a block is final once 19 of the 27
 * block producers have built on it, about a minute. A transaction is read
 * from the SOLIDITY endpoint (/walletsolidity/gettransactioninfobyid), which
 * answers `{}` until the transaction is final. `{}` is "not final yet",
 * never "failed". Checked against mainnet on 2026-12-19: a transfer seen in
 * the event feed answered `{}` and, seconds later, the receipt below.
 *
 * A TRC-20 transfer is a log entry, not a field of the transaction: topic 0
 * is the Transfer(address,address,uint256) signature, topics 1 and 2 the
 * sender and recipient left-padded to 32 bytes, and the data the amount.
 * In a log the token's address is the 20 bytes WITHOUT the 0x41 prefix,
 * while `contract_address` on the same receipt carries it (mainnet,
 * 2026-12-19). Only logs from the token asked for are read: any contract can
 * emit a Transfer event that names any address.
 */

import { createHash } from 'node:crypto';

import { fromBase58, toBase58 } from '@mysten/sui/utils';

/**
 * USDT on Tron mainnet, six decimals. The contract NEAR Intents' own token
 * list names for its Tron USDT (GET /v0/tokens, 2026-12-19), and the one whose
 * Transfer events the fixture in tests/fixtures was read from.
 */
export const TRON_USDT_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
export const TRON_USDT_DECIMALS = 6;

/** keccak256("Transfer(address,address,uint256)"), as Tron prints it: no 0x. */
export const TRC20_TRANSFER_TOPIC = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

const TRON_PREFIX = 0x41;

export class TronAddressError extends Error {}

function doubleSha256(bytes: Uint8Array): Uint8Array {
  return createHash('sha256').update(createHash('sha256').update(bytes).digest()).digest();
}

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

/**
 * The 20 address bytes of a Tron address, as 40 lowercase hex digits.
 * Refuses anything that is not a mainnet-form address with a good checksum:
 * a single mistyped character changes the checksum, so a typo cannot pass.
 */
export function tronAddressToHex20(address: string): string {
  const raw = typeof address === 'string' ? address.trim() : '';
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(raw)) throw new TronAddressError('A Tron address is 34 characters and starts with T.');
  let bytes: Uint8Array;
  try {
    bytes = fromBase58(raw);
  } catch {
    throw new TronAddressError('That is not a Tron address.');
  }
  if (bytes.length !== 25 || bytes[0] !== TRON_PREFIX) throw new TronAddressError('That is not a Tron address.');
  const body = bytes.slice(0, 21);
  const check = doubleSha256(body).slice(0, 4);
  if (hex(check) !== hex(bytes.slice(21))) throw new TronAddressError('That Tron address has a typing mistake in it. Copy it again.');
  return hex(body.slice(1));
}

/** The Base58Check form of 20 address bytes (40 hex digits, with or without 0x or a leading 41). */
export function hex20ToTronAddress(value: string): string {
  let h = value.trim().toLowerCase().replace(/^0x/, '');
  if (h.length === 42 && h.startsWith('41')) h = h.slice(2);
  if (!/^[0-9a-f]{40}$/.test(h)) throw new TronAddressError('A Tron address is 20 bytes.');
  const body = Buffer.concat([Buffer.from([TRON_PREFIX]), Buffer.from(h, 'hex')]);
  return toBase58(Buffer.concat([body, doubleSha256(body).slice(0, 4)]));
}

/** A Tron address in the one form Splash stores and compares: Base58Check. Throws if it is not one. */
export function normalizeTronAddress(address: string): string {
  return hex20ToTronAddress(tronAddressToHex20(address));
}

export function isTronAddress(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    tronAddressToHex20(value);
    return true;
  } catch {
    return false;
  }
}

/** One TRC-20 transfer read from a receipt. `logIndex` and the transaction id together name it for good. */
export type Trc20Transfer = { logIndex: number; from: string; to: string; amount: bigint };

export type TronReceiptReading =
  /** The solidity endpoint answered `{}`: not final yet (or no such transaction). Ask again. */
  | { state: 'not_final' }
  /** Final, and it did not succeed: nothing moved, whatever its logs say. */
  | { state: 'failed'; txId: string; result: string }
  | { state: 'success'; txId: string; blockNumber: number; blockTimeMs: number | null; transfers: Trc20Transfer[] };

function word(value: unknown): string | null {
  return typeof value === 'string' && /^[0-9a-fA-F]{64}$/.test(value) ? value.toLowerCase() : null;
}

/**
 * Who sent how much of `tokenContract` to whom, from the transaction
 * information a SOLIDITY endpoint returned. Credit only what this returns
 * with state `success`: a broadcast that answered `result: true` is not a
 * confirmation, and a reverted transaction can still be final.
 */
export function readTrc20Transfers(info: unknown, tokenContract: string): TronReceiptReading {
  const token = tronAddressToHex20(tokenContract);
  if (!info || typeof info !== 'object') return { state: 'not_final' };
  const tx = info as { id?: unknown; blockNumber?: unknown; blockTimeStamp?: unknown; receipt?: { result?: unknown }; log?: unknown };
  if (typeof tx.id !== 'string' || !/^[0-9a-f]{64}$/i.test(tx.id)) return { state: 'not_final' };
  const txId = tx.id.toLowerCase();
  const result = typeof tx.receipt?.result === 'string' ? tx.receipt.result : '';
  // A plain TRX transfer has no receipt result and no logs; it is not a failure,
  // it simply carries no TRC-20 transfer. Only a named non-SUCCESS result fails.
  if (result && result !== 'SUCCESS') return { state: 'failed', txId, result };
  const transfers: Trc20Transfer[] = [];
  const logs = Array.isArray(tx.log) ? tx.log : [];
  logs.forEach((entry, logIndex) => {
    if (!entry || typeof entry !== 'object') return;
    const log = entry as { address?: unknown; topics?: unknown; data?: unknown };
    const at = typeof log.address === 'string' ? log.address.toLowerCase().replace(/^0x/, '').replace(/^41(?=[0-9a-f]{40}$)/, '') : '';
    if (at !== token) return;
    const topics = Array.isArray(log.topics) ? log.topics : [];
    if (topics.length !== 3 || word(topics[0]) !== TRC20_TRANSFER_TOPIC) return;
    const from = word(topics[1]);
    const to = word(topics[2]);
    const data = word(log.data);
    if (!from || !to || !data) return;
    // An address is the low 20 bytes of its 32-byte word; the high 12 must be zero.
    if (!/^0{24}/.test(from) || !/^0{24}/.test(to)) return;
    transfers.push({ logIndex, from: hex20ToTronAddress(from.slice(24)), to: hex20ToTronAddress(to.slice(24)), amount: BigInt(`0x${data}`) });
  });
  return {
    state: 'success',
    txId,
    blockNumber: typeof tx.blockNumber === 'number' ? tx.blockNumber : 0,
    blockTimeMs: typeof tx.blockTimeStamp === 'number' ? tx.blockTimeStamp : null,
    transfers,
  };
}

/**
 * One native TRX payment, read from a solidity node's `gettransactionbyid`
 * (asked with `visible: false`, so addresses come as hex). A solidity node
 * holds only solidified transactions, so an empty answer means "not final
 * yet", never "failed".
 *
 * Taken only when the transaction is exactly one TransferContract (TRX sent
 * straight from one account to another, no contract call in between), signed
 * by one key under the account's own owner permission, and it succeeded. The
 * account that sent it is then the payer. Anything else (a contract that
 * passed TRX on, a shared-permission or multi-key signature) names no one
 * wallet, and the money stays held.
 */
export type TrxTransferReading =
  | { state: 'not_final' }
  | { state: 'failed' }
  | { state: 'not_direct'; reason: string }
  | { state: 'success'; txId: string; from: string; to: string; amount: bigint };

export function readTrxTransfer(tx: unknown): TrxTransferReading {
  if (!tx || typeof tx !== 'object') return { state: 'not_final' };
  const t = tx as { txID?: unknown; ret?: unknown; signature?: unknown; raw_data?: { contract?: unknown } | null };
  if (typeof t.txID !== 'string' || !/^[0-9a-fA-F]{64}$/.test(t.txID)) return { state: 'not_final' };
  const ret = Array.isArray(t.ret) ? (t.ret[0] as { contractRet?: unknown } | undefined) : undefined;
  if (!ret || typeof ret.contractRet !== 'string') return { state: 'not_final' };
  if (ret.contractRet !== 'SUCCESS') return { state: 'failed' };
  const contracts = Array.isArray(t.raw_data?.contract) ? (t.raw_data.contract as unknown[]) : [];
  if (contracts.length !== 1) return { state: 'not_direct', reason: 'That Tron transaction is not one TRX transfer.' };
  const c = contracts[0] as { type?: unknown; Permission_id?: unknown; parameter?: { value?: { owner_address?: unknown; to_address?: unknown; amount?: unknown } } } | null;
  if (!c || c.type !== 'TransferContract') return { state: 'not_direct', reason: 'That Tron transaction is not a TRX transfer straight to this top-up’s address.' };
  if (c.Permission_id !== undefined && c.Permission_id !== 0) return { state: 'not_direct', reason: 'That Tron transaction was signed under a shared permission, so it names no one wallet.' };
  const signatures = Array.isArray(t.signature) ? t.signature : [];
  if (signatures.length !== 1) return { state: 'not_direct', reason: 'More than one key signed that Tron transaction, so it names no one wallet.' };
  const v = c.parameter?.value;
  const raw = v?.amount;
  const amount = typeof raw === 'number' && Number.isSafeInteger(raw) ? BigInt(raw) : typeof raw === 'string' && /^\d{1,30}$/.test(raw) ? BigInt(raw) : null;
  if (amount === null || amount <= 0n) return { state: 'not_direct', reason: 'That Tron transaction sent no TRX.' };
  let from: string;
  let to: string;
  try {
    from = hex20ToTronAddress(String(v?.owner_address ?? ''));
    to = hex20ToTronAddress(String(v?.to_address ?? ''));
  } catch {
    return { state: 'not_direct', reason: 'The Tron node did not name both sides of that transfer.' };
  }
  return { state: 'success', txId: t.txID.toLowerCase(), from, to, amount };
}
