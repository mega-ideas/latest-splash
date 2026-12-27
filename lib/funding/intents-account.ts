/**
 * A business's receiving account at NEAR Intents, as far as a passkey needs
 * it: which account a passkey's key controls, the message that proves it,
 * and reading what the passkey signed. No I/O.
 *
 * The account is the business's own. NEAR Intents derives it from the
 * passkey's public key, and only a signature from that passkey moves what is
 * in it. Splash stores the public key and never a private one: a passkey's
 * private key cannot leave the device that holds it.
 *
 * Every rule here was checked on 2026-12-19 against the NEAR Intents
 * contract itself (`intents.near`, `simulate_intents`, a view call that moves
 * nothing) with a key made for the check and thrown away:
 *
 *   account      "0x" + the last 20 bytes of keccak256("p256" + x + y)
 *                (also reproduces the example in NEAR's signing documentation)
 *   public key   "p256:" + base58(x + y), 64 bytes, uncompressed, no prefix
 *   signature    "p256:" + base58(r + s), 64 bytes. s MUST be in the lower
 *                half of the curve order: the same signature with the higher
 *                s is refused as invalid. Authenticators return either, so
 *                it is always put in the lower form here.
 *   challenge    base64url(SHA-256(payload)), the payload being the exact
 *                JSON string that is submitted
 *   flags        user presence AND user verification, or it is refused
 *   nonce        32 bytes: 56 28 f6 c6, version 0, the contract's current
 *                4-byte salt, the deadline (u64 LE, ns), then 15 bytes that
 *                begin with the start time (i64 LE, ns)
 *
 * The salt is read from the contract (`current_salt`) each time: it was
 * 252812b3 on that day, not the value NEAR's documentation prints.
 */
import { createHash } from 'node:crypto';

import { p256 } from '@noble/curves/nist.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { toBase58 } from '@mysten/sui/utils';

export class IntentsAccountError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = 'IntentsAccountError';
    this.code = code;
  }
}

/** The order of P-256. */
const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const NONCE_MAGIC = [0x56, 0x28, 0xf6, 0xc6];
/** How long a proof of ownership may be signed for. The route refuses a start time more than 5 minutes off. */
export const OWNERSHIP_PROOF_TTL_MS = 4 * 60 * 1000;
export const INTENTS_CONTRACT = 'intents.near';

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest();
const b64url = (text: string): Buffer => (/^[A-Za-z0-9_-]+={0,2}$/.test(text) ? Buffer.from(text, 'base64url') : Buffer.alloc(0));

/** x + y (64 bytes) of a P-256 key given compressed (33), uncompressed (65) or already bare (64). */
export function p256RawKey(key: Uint8Array): Uint8Array {
  try {
    if (key.length === 64) return p256.Point.fromBytes(Uint8Array.from([4, ...key])).toBytes(false).subarray(1);
    if (key.length === 33 || key.length === 65) return p256.Point.fromBytes(key).toBytes(false).subarray(1);
  } catch {
    /* not a point on the curve */
  }
  throw new IntentsAccountError('That is not a passkey public key.', 'bad_key');
}

/** The NEAR Intents account a P-256 passkey controls. */
export function intentsAccountOfP256(key: Uint8Array): string {
  const raw = p256RawKey(key);
  return `0x${Buffer.from(keccak_256(Buffer.concat([Buffer.from('p256'), raw]))).subarray(12).toString('hex')}`;
}

/** The key as NEAR Intents writes it. */
export function p256KeyText(key: Uint8Array): string {
  return `p256:${toBase58(p256RawKey(key))}`;
}

export function versionedNonce(input: { saltHex: string; deadline: Date; start: Date; random: Uint8Array }): string {
  if (!/^[0-9a-f]{8}$/.test(input.saltHex)) throw new IntentsAccountError('The contract’s salt could not be read.', 'bad_salt');
  if (input.random.length !== 7) throw new IntentsAccountError('The nonce needs 7 random bytes.', 'bad_nonce');
  const out = Buffer.alloc(32);
  Buffer.from([...NONCE_MAGIC, 0]).copy(out, 0);
  Buffer.from(input.saltHex, 'hex').copy(out, 5);
  out.writeBigUInt64LE(BigInt(input.deadline.getTime()) * 1_000_000n, 9);
  out.writeBigInt64LE(BigInt(input.start.getTime()) * 1_000_000n, 17);
  Buffer.from(input.random).copy(out, 25);
  return out.toString('base64');
}

/**
 * The message that proves a passkey owns its account and does nothing else:
 * an intent with NO actions. Signing it moves no money and grants nothing.
 */
export function ownershipPayload(input: { accountId: string; saltHex: string; now: Date; random: Uint8Array }): string {
  return signedMessage(input, []);
}

function signedMessage(input: { accountId: string; saltHex: string; now: Date; random: Uint8Array }, intents: unknown[]): string {
  if (!/^0x[0-9a-f]{40}$/.test(input.accountId)) throw new IntentsAccountError('That is not a receiving account.', 'bad_account');
  const deadline = new Date(input.now.getTime() + OWNERSHIP_PROOF_TTL_MS);
  return JSON.stringify({
    signer_id: input.accountId,
    verifying_contract: INTENTS_CONTRACT,
    deadline: deadline.toISOString(),
    nonce: versionedNonce({ saltHex: input.saltHex, deadline, start: input.now, random: input.random }),
    intents,
  });
}

/** A passkey key as NEAR Intents writes it: "p256:" and the 64-byte key in base58. */
const KEY_TEXT = /^p256:[1-9A-HJ-NP-Za-km-z]{80,100}$/;

/**
 * Adding or removing one key on the account (Sky, 19 Dec 2026: every owner
 * adds their own passkey; an owner who loses theirs is added again by
 * another owner, and the lost one is removed). Every key on the account can
 * move the money alone: NEAR Intents has no "two of three".
 */
export type KeyChange = { action: 'add' | 'remove'; keyText: string };

/** The message one owner's passkey signs to add or remove one key. One intent, nothing else. */
export function keyChangePayload(input: { accountId: string; saltHex: string; now: Date; random: Uint8Array; change: KeyChange }): string {
  if (!KEY_TEXT.test(input.change.keyText)) throw new IntentsAccountError('That is not a passkey key.', 'bad_key');
  const intent = input.change.action === 'add' ? 'add_public_key' : 'remove_public_key';
  return signedMessage(input, [{ intent, public_key: input.change.keyText }]);
}

/**
 * Does this JSON text name the same key twice in one object? JSON.parse keeps
 * the last one; the contract's parser may keep another, so a message with a
 * repeated key could mean one thing here and another there. Such a message is
 * refused. Assumes text JSON.parse already accepted.
 */
export function hasDuplicateKeys(text: string): boolean {
  let i = 0;
  const ws = () => { while (i < text.length && ' \t\n\r'.includes(text[i])) i++; };
  const str = () => {
    const start = i++;
    while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
    i++;
    return JSON.parse(text.slice(start, i)) as string;
  };
  const value = (): boolean => {
    ws();
    const c = text[i];
    if (c === '{') {
      i++;
      const seen = new Set<string>();
      ws();
      if (text[i] === '}') { i++; return false; }
      for (;;) {
        ws();
        const k = str();
        if (seen.has(k)) return true;
        seen.add(k);
        ws(); i++; // ':'
        if (value()) return true;
        ws();
        if (text[i++] === '}') return false;
      }
    }
    if (c === '[') {
      i++;
      ws();
      if (text[i] === ']') { i++; return false; }
      for (;;) {
        if (value()) return true;
        ws();
        if (text[i++] === ']') return false;
      }
    }
    if (c === '"') { str(); return false; }
    while (i < text.length && !',}] \t\n\r'.includes(text[i])) i++;
    return false;
  };
  return value();
}

/** Is this exactly the key change Splash wrote for this account, still in time? */
export function isKeyChangePayload(payload: unknown, expect: { accountId: string; change: KeyChange; now: Date }): boolean {
  if (typeof payload !== 'string') return false;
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
  if (!Array.isArray(p.intents) || p.intents.length !== 1) return false;
  const only = p.intents[0] as Record<string, unknown> | null;
  if (!only || typeof only !== 'object' || Object.keys(only).sort().join(',') !== 'intent,public_key') return false;
  if (only.intent !== (expect.change.action === 'add' ? 'add_public_key' : 'remove_public_key') || only.public_key !== expect.change.keyText) return false;
  const deadline = typeof p.deadline === 'string' ? new Date(p.deadline).getTime() : Number.NaN;
  return Number.isFinite(deadline) && deadline > expect.now.getTime() && deadline <= expect.now.getTime() + OWNERSHIP_PROOF_TTL_MS + 60_000;
}

/**
 * True only for a proof of ownership of `accountId` that is still in time:
 * the five fields above and nothing else, and no actions. A payload that
 * carries an action is never sent to the sign-in endpoint as a proof.
 */
export function isOwnershipPayload(payload: string, accountId: string, now: Date): boolean {
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return false;
  }
  if (!p || typeof p !== 'object' || Array.isArray(p) || hasDuplicateKeys(payload)) return false;
  if (Object.keys(p).sort().join(',') !== 'deadline,intents,nonce,signer_id,verifying_contract') return false;
  if (p.signer_id !== accountId || p.verifying_contract !== INTENTS_CONTRACT) return false;
  if (!Array.isArray(p.intents) || p.intents.length !== 0) return false;
  if (typeof p.nonce !== 'string' || Buffer.from(p.nonce, 'base64').length !== 32) return false;
  const deadline = typeof p.deadline === 'string' ? new Date(p.deadline).getTime() : Number.NaN;
  return Number.isFinite(deadline) && deadline > now.getTime() && deadline <= now.getTime() + OWNERSHIP_PROOF_TTL_MS + 60_000;
}

/** What the passkey is asked to sign for `payload`. */
export function webauthnChallenge(payload: string): string {
  return sha256(payload).toString('base64url');
}

/** r and s of an ECDSA signature given as DER (what a browser returns) or as 64 bare bytes, with s in the lower half. */
function lowS(signature: Uint8Array): Uint8Array {
  let r: bigint;
  let s: bigint;
  if (signature.length === 64) {
    r = BigInt(`0x${Buffer.from(signature.subarray(0, 32)).toString('hex')}`);
    s = BigInt(`0x${Buffer.from(signature.subarray(32)).toString('hex')}`);
  } else {
    // DER: 30 len 02 len r 02 len s
    const b = signature;
    if (b.length < 8 || b[0] !== 0x30 || b[1] !== b.length - 2 || b[2] !== 0x02) throw new IntentsAccountError('The passkey’s signature could not be read.', 'bad_signature');
    const rLen = b[3];
    const sAt = 4 + rLen;
    if (rLen < 1 || rLen > 33 || b[sAt] !== 0x02) throw new IntentsAccountError('The passkey’s signature could not be read.', 'bad_signature');
    const sLen = b[sAt + 1];
    if (sLen < 1 || sLen > 33 || sAt + 2 + sLen !== b.length) throw new IntentsAccountError('The passkey’s signature could not be read.', 'bad_signature');
    r = BigInt(`0x${Buffer.from(b.subarray(4, sAt)).toString('hex')}`);
    s = BigInt(`0x${Buffer.from(b.subarray(sAt + 2)).toString('hex')}`);
  }
  if (r <= 0n || r >= P256_N || s <= 0n || s >= P256_N) throw new IntentsAccountError('The passkey’s signature could not be read.', 'bad_signature');
  if (s > P256_N / 2n) s = P256_N - s;
  return Buffer.from(r.toString(16).padStart(64, '0') + s.toString(16).padStart(64, '0'), 'hex');
}

export type PasskeyAssertion = { clientDataJSON: string; authenticatorData: string; signature: string };
export type SignedWebauthnPayload = { standard: 'webauthn'; payload: string; public_key: string; signature: string; client_data_json: string; authenticator_data: string };

/**
 * Read what a passkey signed, and refuse it unless it is this key's
 * signature over exactly `payload`, made on this site, with the person
 * verified (biometric or PIN). Returns it in the form NEAR Intents takes.
 * Checked here first so that nothing unproven is ever sent on.
 */
export function readPasskeyAssertion(input: { payload: string; publicKey: Uint8Array; rpId: string; assertion: PasskeyAssertion }): SignedWebauthnPayload {
  const bad = (why: string) => new IntentsAccountError(why, 'bad_assertion');
  const clientBytes = b64url(input.assertion.clientDataJSON);
  const authData = b64url(input.assertion.authenticatorData);
  const signature = b64url(input.assertion.signature);
  if (clientBytes.length === 0 || clientBytes.length > 4096 || authData.length < 37 || authData.length > 1024 || signature.length < 8 || signature.length > 80) throw bad('The passkey’s answer could not be read.');
  const clientText = clientBytes.toString('utf8');
  let client: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown };
  try {
    client = JSON.parse(clientText) as typeof client;
  } catch {
    throw bad('The passkey’s answer could not be read.');
  }
  if (client.type !== 'webauthn.get') throw bad('That was not a passkey signature.');
  if (client.challenge !== webauthnChallenge(input.payload)) throw bad('The passkey signed something other than what was asked.');
  if (client.crossOrigin === true) throw bad('The passkey was used from inside another site.');
  let host = '';
  try {
    const origin = new URL(String(client.origin));
    host = origin.protocol === 'https:' || origin.hostname === 'localhost' ? origin.hostname : '';
  } catch {
    host = '';
  }
  if (!host || !(host === input.rpId || host.endsWith(`.${input.rpId}`))) throw bad('The passkey was used on another site.');
  if (!authData.subarray(0, 32).equals(sha256(input.rpId))) throw bad('The passkey answered for another site.');
  // Bit 0: the person was present. Bit 2: the person was verified.
  if ((authData[32] & 0x05) !== 0x05) throw bad('The passkey did not verify you. Use your fingerprint, face or PIN.');
  const raw = p256RawKey(input.publicKey);
  const rs = lowS(signature);
  let valid = false;
  try {
    valid = p256.verify(rs, sha256(Buffer.concat([authData, sha256(clientBytes)])), Uint8Array.from([4, ...raw]), { prehash: false });
  } catch {
    valid = false;
  }
  if (!valid) throw bad('That was a different passkey from the one Splashz expects here. Try again and pick the one you set up for this account.');
  return {
    standard: 'webauthn',
    payload: input.payload,
    public_key: p256KeyText(raw),
    signature: `p256:${toBase58(rs)}`,
    client_data_json: clientText,
    authenticator_data: authData.toString('base64url'),
  };
}
