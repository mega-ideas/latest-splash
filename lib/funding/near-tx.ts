/**
 * One NEAR transaction: a single function call, Borsh-encoded as NEAR's
 * spec writes a TransactionV0 (https://nomicon.io/RuntimeSpec/Transactions),
 * and signed with an ed25519 key.
 *
 * It is used for one thing: handing passkey-signed key changes to
 * intents.near (`execute_intents`). The key that signs this transaction only
 * pays the gas. It cannot move a business's money: the change inside is
 * signed by the business's own passkey, and the contract checks that.
 * Sky (or whoever runs Splash) makes this NEAR account and its key; give it a
 * function-call access key limited to `intents.near` / `execute_intents`, so
 * it cannot send NEAR or call anything else either. This code never makes a
 * key; it reads one from the server's settings.
 */
import { createHash } from 'node:crypto';

import { ed25519 } from '@noble/curves/ed25519.js';
import { fromBase58, toBase58 } from '@mysten/sui/utils';

export class NearTxError extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = 'NearTxError';
    this.code = code;
  }
}

/** NEAR's account id rule: 2–64 characters, lowercase, digits, `-_.` between parts. */
const ACCOUNT_ID = /^(?=.{2,64}$)(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;

export type NearKey = { seed: Uint8Array; publicKey: Uint8Array; publicKeyText: string };

/**
 * A NEAR secret key as NEAR tools write it: "ed25519:" and base58 of the
 * 64-byte (seed and public key) or 32-byte (seed) secret. The public half,
 * when present, must be the seed's own.
 */
export function parseNearSecretKey(text: string): NearKey {
  const m = /^ed25519:([1-9A-HJ-NP-Za-km-z]+)$/.exec(text.trim());
  if (!m) throw new NearTxError('The NEAR key is not an ed25519 key.', 'bad_key');
  let bytes: Uint8Array;
  try {
    bytes = fromBase58(m[1]);
  } catch {
    throw new NearTxError('The NEAR key is not valid base58.', 'bad_key');
  }
  if (bytes.length !== 64 && bytes.length !== 32) throw new NearTxError('The NEAR key has the wrong length.', 'bad_key');
  const seed = bytes.slice(0, 32);
  const publicKey = ed25519.getPublicKey(seed);
  if (bytes.length === 64 && !Buffer.from(bytes.slice(32)).equals(Buffer.from(publicKey))) throw new NearTxError('The NEAR key\'s two halves do not match.', 'bad_key');
  return { seed, publicKey, publicKeyText: `ed25519:${toBase58(publicKey)}` };
}

// ─── Borsh, the parts a function call needs ─────────────────────────────

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
const u128 = (n: bigint) => { const b = Buffer.alloc(16); b.writeBigUInt64LE(n & 0xffffffffffffffffn); b.writeBigUInt64LE(n >> 64n, 8); return b; };
const text = (s: string) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([u32(b.length), b]); };
const bytes = (b: Uint8Array) => Buffer.concat([u32(b.length), Buffer.from(b)]);

/** Key type and Action variant numbers, as NEAR's enums order them. */
const KEY_ED25519 = 0;
const ACTION_FUNCTION_CALL = 2;
const U64_MAX = (1n << 64n) - 1n;

export type FunctionCallTransaction = {
  signerId: string;
  publicKey: Uint8Array;
  nonce: bigint;
  receiverId: string;
  blockHash: Uint8Array;
  methodName: string;
  args: Uint8Array;
  gas: bigint;
  deposit: bigint;
};

/** The Borsh bytes of a TransactionV0 holding one FunctionCall action. */
export function functionCallTransaction(tx: FunctionCallTransaction): Uint8Array {
  if (!ACCOUNT_ID.test(tx.signerId) || !ACCOUNT_ID.test(tx.receiverId)) throw new NearTxError('That is not a NEAR account id.', 'bad_account');
  if (tx.publicKey.length !== 32 || tx.blockHash.length !== 32) throw new NearTxError('A key or block hash has the wrong length.', 'bad_bytes');
  if (tx.nonce <= 0n || tx.nonce > U64_MAX || tx.gas <= 0n || tx.gas > U64_MAX || tx.deposit < 0n || tx.deposit >= 1n << 128n) throw new NearTxError('A number is out of range.', 'bad_number');
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(tx.methodName)) throw new NearTxError('That is not a method name.', 'bad_method');
  return Buffer.concat([
    text(tx.signerId),
    Buffer.from([KEY_ED25519]), Buffer.from(tx.publicKey),
    u64(tx.nonce),
    text(tx.receiverId),
    Buffer.from(tx.blockHash),
    u32(1),
    Buffer.from([ACTION_FUNCTION_CALL]), text(tx.methodName), bytes(tx.args), u64(tx.gas), u128(tx.deposit),
  ]);
}

/**
 * Sign the transaction: the signature is over sha256 of its Borsh bytes, and
 * that hash, in base58, is the transaction's id on NEAR.
 */
export function signTransaction(txBytes: Uint8Array, key: NearKey): { signedBase64: string; hash: string } {
  const digest = createHash('sha256').update(txBytes).digest();
  const signature = ed25519.sign(digest, key.seed);
  const signed = Buffer.concat([Buffer.from(txBytes), Buffer.from([KEY_ED25519]), Buffer.from(signature)]);
  return { signedBase64: signed.toString('base64'), hash: toBase58(digest) };
}
