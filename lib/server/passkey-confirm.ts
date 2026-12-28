/**
 * One person confirms one change with their own passkey, whatever style the
 * workspace approves payments in: saving or removing a wallet, and turning on
 * money out to it (lib/server/saved-wallets.ts), or a colleague's new key
 * (lib/server/lost-key.ts).
 *
 *   ask      without a confirmation the answer is 428 `passkey_required`, with
 *            the exact text to sign. Nothing has changed.
 *   confirm  the same request again, with the signature. It counts once: only
 *            for the person it was asked of, for exactly this change (its
 *            digest is made here from what the server is about to do, never
 *            from what the browser says), and for ten minutes. The row is
 *            spent in the same statement that accepts it, so a replayed
 *            request, or two at once, change nothing twice.
 *
 * The key is the one enrolled for this person on this site (step-up.ts
 * enrolledPasskeyVerifier), never one the request brings.
 */
import { randomUUID } from 'node:crypto';

import { and, eq, gt, isNull } from 'drizzle-orm';

import { stepUpCodes } from '../db/schema.ts';
import { passkeyApprovalMessage, STEP_UP_TTL_MS, subjectDigest, type PasskeyVerifier } from './step-up.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

/** What the browser sends back: the confirmation it was asked for, signed. */
export type PasskeyAnswer = { id: string; signature: string } | null;

export type PasskeyAsk = { id: string; message: string; summary: string; expiresAt: string };

export type PasskeyRefusal = { ok: false; status: number; code: string; error: string; approval?: PasskeyAsk };

export function passkeyAnswerFrom(body: Record<string, unknown>): PasskeyAnswer {
  const a = body.approval as { id?: unknown; signature?: unknown } | null | undefined;
  if (!a || typeof a !== 'object' || typeof a.id !== 'string' || typeof a.signature !== 'string' || !a.id || !a.signature) return null;
  return { id: a.id.slice(0, 80), signature: a.signature.slice(0, 20_000) };
}

export async function confirmWithPasskey(
  deps: { db: DrizzleDb; now: () => Date; verifyPasskey: PasskeyVerifier },
  input: { orgId: string; userId: string; subjectId: string; subject: Record<string, unknown>; summary: string; answer: PasskeyAnswer; purpose?: 'SAVED_WALLET' | 'LOST_KEY' },
): Promise<{ ok: true } | PasskeyRefusal> {
  const now = deps.now();
  const purpose = input.purpose ?? 'SAVED_WALLET';
  const digest = subjectDigest({ ...input.subject, orgId: input.orgId, userId: input.userId });
  if (!input.answer) {
    const [row] = await deps.db
      .insert(stepUpCodes)
      .values({
        id: `stp_${randomUUID()}`,
        orgId: input.orgId,
        method: 'PASSKEY',
        approverUserId: input.userId,
        requestedBy: input.userId,
        purpose,
        subjectId: input.subjectId,
        subjectDigest: digest,
        summary: input.summary,
        codeHash: null,
        expiresAt: new Date(now.getTime() + STEP_UP_TTL_MS),
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return {
      ok: false,
      status: 428,
      code: 'passkey_required',
      error: 'Confirm this with your passkey. Nothing has changed yet.',
      approval: { id: row.id, message: passkeyApprovalMessage(row), summary: row.summary, expiresAt: row.expiresAt.toISOString() },
    };
  }

  const open = and(
    eq(stepUpCodes.id, input.answer.id),
    eq(stepUpCodes.orgId, input.orgId),
    eq(stepUpCodes.approverUserId, input.userId),
    eq(stepUpCodes.purpose, purpose),
    eq(stepUpCodes.method, 'PASSKEY'),
    isNull(stepUpCodes.consumedAt),
    gt(stepUpCodes.expiresAt, now),
  );
  const [row] = await deps.db.select().from(stepUpCodes).where(open).limit(1);
  if (!row) return { ok: false, status: 409, code: 'confirmation_spent', error: 'That confirmation has expired or was already used. Try again.' };
  if (row.subjectDigest !== digest) return { ok: false, status: 409, code: 'confirmation_mismatch', error: 'That confirmation was for a different change. Try again.' };
  const checked = await deps.verifyPasskey({ userId: input.userId, message: new TextEncoder().encode(passkeyApprovalMessage(row)), signature: input.answer.signature });
  if (!checked.ok) return { ok: false, status: 400, code: 'passkey_rejected', error: `Your passkey was not accepted: ${checked.reason}.`.replace(/\.\.$/, '.') };
  const spent = await deps.db
    .update(stepUpCodes)
    .set({ passkeyCredentialId: checked.credentialId, verifiedAt: now, consumedAt: now, updatedAt: now })
    .where(open)
    .returning({ id: stepUpCodes.id });
  if (spent.length !== 1) return { ok: false, status: 409, code: 'confirmation_spent', error: 'That confirmation was already used. Try again.' };
  return { ok: true };
}
