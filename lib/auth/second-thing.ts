import type { OwnPasskey } from '@/lib/auth/passkey-id';

/**
 * Asking for the second thing in the browser: a code goes as it is typed, a passkey signs the text the server sends
 * (lib/server/sign-in-codes.ts). Used at sign-in and on the Security page.
 */
export type SecondBody = { code: string } | { passkey: { id: string; signature: string } | null };
export type SecondAnswer = { ok: boolean; status: number; body: Record<string, unknown> & { error?: string; code?: string } };

export async function post(url: string, body: Record<string, unknown>): Promise<SecondAnswer> {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: res.ok, status: res.status, body: (await res.json().catch(() => ({}))) as SecondAnswer['body'] };
  } catch {
    return { ok: false, status: 0, body: { error: 'Splashz could not be reached. Check your connection and try again.' } };
  }
}

/** One change with the passkey: ask for the text, sign it, send the very same change again. */
export async function withPasskey(send: (second: SecondBody) => Promise<SecondAnswer>, key: OwnPasskey): Promise<SecondAnswer> {
  const asked = await send({ passkey: null });
  const approval = asked.body.approval as { id: string; message: string } | undefined;
  if (asked.status !== 428 || !approval) return asked;
  const { describeSignError, isSignCancelled, signApprovalWithPasskey } = await import('@/lib/wallet/sui-signers');
  let signature: string;
  try {
    signature = await signApprovalWithPasskey(key, approval.message);
  } catch (error) {
    return { ok: false, status: 0, body: { error: isSignCancelled(error) ? 'You closed the window, so nothing happened.' : describeSignError(error) } };
  }
  return send({ passkey: { id: approval.id, signature } });
}
