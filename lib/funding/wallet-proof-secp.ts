/**
 * Who signed a message with an EVM or a Tron wallet. Both sign the same
 * way: Keccak-256 of a fixed prefix, the message's length in bytes and the
 * message, signed with secp256k1. The address is not sent with the
 * signature; it is recovered from it, and compared with the wallet the
 * business named.
 *
 *   EVM   ERC-191 "personal_sign":  "\x19Ethereum Signed Message:\n" + length + message
 *   Tron  TIP-191 "signMessageV2":  "\x19TRON Signed Message:\n"     + length + message
 *
 * The address is the last 20 bytes of the Keccak-256 of the public key. An
 * EVM wallet writes them as 0x + hex; Tron as base58 with its own prefix
 * (lib/funding/tron.ts).
 */
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';

import { hex20ToTronAddress } from './tron.ts';

const PREFIX = { EVM: '\x19Ethereum Signed Message:\n', TRON: '\x19TRON Signed Message:\n' } as const;
/** secp256k1's order, halved: a signature with a larger s is the same signature written a second way, and is refused. */
const HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

/** The 20 address bytes (hex) of whoever made this 65-byte signature (r, s, v) over `message`, or null. */
export function recoverSignerHex20(chain: 'EVM' | 'TRON', message: Uint8Array, signature: Uint8Array): string | null {
  if (signature.length !== 65) return null;
  const v = signature[64];
  const recovery = v === 27 || v === 28 ? v - 27 : v === 0 || v === 1 ? v : null;
  if (recovery === null) return null;
  if (BigInt(`0x${hex(signature.subarray(32, 64))}`) > HALF_N) return null;
  const lead = new TextEncoder().encode(`${PREFIX[chain]}${message.length}`);
  const signed = new Uint8Array(lead.length + message.length);
  signed.set(lead, 0);
  signed.set(message, lead.length);
  try {
    // The library takes the recovery byte first, then r and s.
    const recovered = new Uint8Array(65);
    recovered[0] = recovery;
    recovered.set(signature.subarray(0, 64), 1);
    const compressed = secp256k1.recoverPublicKey(recovered, keccak_256(signed), { prehash: false });
    const point = secp256k1.Point.fromBytes(compressed).toBytes(false);
    return hex(keccak_256(point.subarray(1)).subarray(12));
  } catch {
    return null;
  }
}

/** True when `signature` over `message` was made by the wallet at `address` on `chain`. */
export function signedByWallet(chain: 'EVM' | 'TRON', address: string, message: Uint8Array, signature: Uint8Array): boolean {
  const signer = recoverSignerHex20(chain, message, signature);
  if (!signer) return false;
  if (chain === 'EVM') return `0x${signer}` === address.trim().toLowerCase();
  try {
    return hex20ToTronAddress(signer) === address.trim();
  } catch {
    return false;
  }
}
