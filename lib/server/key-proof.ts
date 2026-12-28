/**
 * One key shows, with one signature, that it is there and agrees to one thing.
 * For a key that is not enrolled for anybody: a backup key being made, checked,
 * or saying yes to a colleague's new key, and the new key itself.
 *
 *   ask     without an answer: 428 `key_required`, with the exact text to sign.
 *           Nothing has changed.
 *   answer  the same request again, with the signature. The text is built again
 *           here from what the server is about to do, so a signature given for
 *           something else, for another business, or more than ten minutes ago
 *           is refused.
 *
 * Nothing is stored: the text carries a code only this server can make
 * (step-up.ts stepUpKey), so a key cannot be talked into signing one ahead of
 * time. What a signature does is guarded where it is used: it moves a request
 * from one state to the next once.
 */
import { createHmac } from 'node:crypto';

import { assertCompressedP256 } from '../auth/passkey.ts';
import type { PasskeyAnswer, PasskeyRefusal } from './passkey-confirm.ts';
import { stepUpKey, subjectDigest } from './step-up.ts';

export const KEY_PROOF_TTL_MS = 10 * 60 * 1000;

type Proof = { orgId: string; purpose: 'new_backup_key' | 'check_backup_key' | 'approve_lost_key' | 'new_key' | 'sign_in'; subject: Record<string, unknown>; summary: string };

function proofText(input: Proof, untilMs: number): string {
  const digest = subjectDigest({ ...input.subject, orgId: input.orgId, purpose: input.purpose });
  const code = createHmac('sha256', stepUpKey()).update(`key-proof:${digest}:${untilMs}`).digest('hex').slice(0, 32);
  return ['Splashz key check', input.summary, `Good until: ${new Date(untilMs).toISOString()}`, `Digest: ${digest}`, `Code: ${code}`].join('\n');
}

export async function proveKey(input: Proof & { publicKey: string; answer: PasskeyAnswer; now: Date }): Promise<{ ok: true } | PasskeyRefusal> {
  if (!input.answer) {
    const until = input.now.getTime() + KEY_PROOF_TTL_MS;
    return {
      ok: false,
      status: 428,
      code: 'key_required',
      error: 'That key has to sign this first. Nothing has changed yet.',
      approval: { id: String(until), message: proofText(input, until), summary: input.summary, expiresAt: new Date(until).toISOString() },
    };
  }
  const until = /^\d{13}$/.test(input.answer.id) ? Number(input.answer.id) : 0;
  if (until <= input.now.getTime() || until > input.now.getTime() + KEY_PROOF_TTL_MS) {
    return { ok: false, status: 409, code: 'confirmation_spent', error: 'That took longer than ten minutes. Try again.' };
  }
  let valid = false;
  try {
    const { PasskeyPublicKey } = await import('@mysten/sui/keypairs/passkey');
    valid = await new PasskeyPublicKey(assertCompressedP256(input.publicKey)).verifyPersonalMessage(new TextEncoder().encode(proofText(input, until)), input.answer.signature);
  } catch {
    valid = false;
  }
  return valid ? { ok: true } : { ok: false, status: 400, code: 'wrong_key', error: 'That was a different key. Pick the right one and try again.' };
}
