/**
 * The route signs every quote. Splash checks that signature before it shows
 * a price or a deposit address, so an answer changed on the way (a proxy, a
 * bad network) is never shown as the route's own.
 *
 * What is signed (docs.near-intents.org "Verify Quote Signatures", and the
 * route's published SDK 0.1.26, read 2026-12-19): the base58 of the SHA-256
 * of a JSON object with sorted keys, made from the request's fields, the
 * quote's fields and the timestamp. The signature is Ed25519 over that
 * base58 text, by the key below.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';

import { fromBase58, toBase58 } from '@mysten/sui/utils';

/** The route's signing key, as its SDK publishes it. */
export const ONE_CLICK_SIGNING_KEY = 'ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc';

const REQUEST_FIELDS = ['dry', 'swapType', 'slippageTolerance', 'originAsset', 'depositType', 'destinationAsset', 'amount', 'refundTo', 'refundType', 'recipient', 'recipientType', 'deadline'] as const;
/** Signed only when the request carried them. */
const REQUEST_OPTIONAL = ['quoteWaitingTimeMs', 'referral', 'virtualChainRecipient', 'virtualChainRefundRecipient', 'customRecipientMsg'] as const;
const QUOTE_FIELDS = ['amountIn', 'amountInFormatted', 'amountInUsd', 'minAmountIn', 'amountOut', 'amountOutFormatted', 'amountOutUsd', 'minAmountOut'] as const;
/** On a quote that is not dry, and only when present. */
const QUOTE_EXECUTION = ['depositAddress', 'depositMemo', 'deadline', 'timeWhenInactive', 'timeEstimate', 'refundFee', 'withdrawFee'] as const;

/** JSON with keys in sorted order and undefined left out, as json-stable-stringify writes it. */
function stable(value: unknown): string | undefined {
  if (value === undefined || typeof value === 'function') return undefined;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stable(v) ?? 'null').join(',')}]`;
  const out: string[] = [];
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const part = stable((value as Record<string, unknown>)[key]);
    if (part !== undefined) out.push(`${JSON.stringify(key)}:${part}`);
  }
  return `{${out.join(',')}}`;
}

/** The text the route signs for this answer, or null when the answer has not the parts. */
export function oneClickSignedText(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { quoteRequest?: Record<string, unknown>; quote?: Record<string, unknown>; timestamp?: unknown };
  if (!b.quoteRequest || typeof b.quoteRequest !== 'object' || !b.quote || typeof b.quote !== 'object' || typeof b.timestamp !== 'string') return null;
  const signed: Record<string, unknown> = {};
  for (const f of REQUEST_FIELDS) signed[f] = b.quoteRequest[f];
  for (const f of REQUEST_OPTIONAL) signed[f] = b.quoteRequest[f] ? b.quoteRequest[f] : undefined;
  for (const f of QUOTE_FIELDS) signed[f] = b.quote[f];
  if (b.quoteRequest.dry !== true) for (const f of QUOTE_EXECUTION) signed[f] = b.quote[f] || undefined;
  signed.timestamp = b.timestamp;
  return toBase58(createHash('sha256').update(stable(signed) ?? '').digest());
}

function ed25519Bytes(value: string): Uint8Array {
  return fromBase58(value.startsWith('ed25519:') ? value.slice(8) : value);
}

/** True only when this answer carries the route's own signature over exactly these fields. */
export function verifyOneClickQuote(body: unknown, signingKey: string = ONE_CLICK_SIGNING_KEY): boolean {
  try {
    const text = oneClickSignedText(body);
    const signature = (body as { signature?: unknown }).signature;
    if (!text || typeof signature !== 'string') return false;
    const key = ed25519Bytes(signingKey);
    const sig = ed25519Bytes(signature);
    if (key.length !== 32 || sig.length !== 64) return false;
    // An Ed25519 public key in the form node reads: a fixed header, then the 32 bytes.
    const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(key)]);
    return verify(null, Buffer.from(text, 'utf8'), createPublicKey({ key: spki, format: 'der', type: 'spki' }), Buffer.from(sig));
  } catch {
    return false;
  }
}
