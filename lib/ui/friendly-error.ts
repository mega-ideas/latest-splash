/**
 * Server errors in words a person can act on.
 *
 * The customer routes answer a missing or expired session with 401,
 * `customer_auth_required` and "Business authentication required"
 * (lib/server/customer-auth.ts). That code and status stay as they are; the
 * sentence is for machines. A page that shows a failed read passes the
 * answer here and, when the session is gone, says so and offers sign-in.
 */

export const SIGNED_OUT_TEXT = 'You were signed out. Sign in again.';
export const SIGN_IN_HREF = '/login';

type AnswerLike = { status?: number; body?: unknown } | null | undefined;

function bodyField(body: unknown, key: 'code' | 'error'): string | null {
  if (!body || typeof body !== 'object') return null;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
}

/** True when the answer (or the message the page kept from it) means the session is gone. */
export function isSignedOut(answer: AnswerLike, message?: string | null): boolean {
  if (answer?.status === 401) return true;
  if (bodyField(answer?.body, 'code') === 'customer_auth_required') return true;
  const text = message ?? bodyField(answer?.body, 'error');
  return typeof text === 'string' && /authentication required/i.test(text);
}

/** The sentence to show: the signed-out line, or the message as it was. */
export function friendlyError(message: string, answer?: AnswerLike): string {
  return isSignedOut(answer, message) ? SIGNED_OUT_TEXT : message;
}
