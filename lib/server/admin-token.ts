/**
 * The staff session token: `v3.<nonce>.<subject>.<issued at>.<epoch>.<hmac>`.
 *
 * The subject says who it was minted for: a named person (their account and the
 * version of its sign-in), or the shared login. It is inside the signed part,
 * with the time it was issued and the revocation epoch, so none of them can be
 * changed and an old token ends on the server, whatever the browser does.
 *
 * What the token names is checked against the database on every request
 * (lib/server/admin-auth.ts): a removed person, or one who set a new password,
 * is out at once.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type AdminSubject = { kind: 'person'; id: string; version: number } | { kind: 'shared'; email: string };

const VERSION = 'v3';
export const ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 8;

export function equalText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const encode = (s: AdminSubject): string => Buffer.from(JSON.stringify(s.kind === 'person' ? ['person', s.id, s.version] : ['shared', s.email])).toString('base64url');

function decode(text: string): AdminSubject | null {
  try {
    const parts = JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as unknown;
    if (!Array.isArray(parts)) return null;
    if (parts[0] === 'person' && parts.length === 3 && typeof parts[1] === 'string' && parts[1] && Number.isSafeInteger(parts[2])) return { kind: 'person', id: parts[1], version: parts[2] as number };
    if (parts[0] === 'shared' && parts.length === 2 && typeof parts[1] === 'string' && parts[1]) return { kind: 'shared', email: parts[1] };
    return null;
  } catch {
    return null;
  }
}

const macOf = (secret: string, body: string): string => createHmac('sha256', secret).update(`admin:${body}`).digest('hex');
const nowInSeconds = () => Math.floor(Date.now() / 1000);

export function signAdminToken(secret: string, subject: AdminSubject, epoch: number, nowSeconds = nowInSeconds()): string {
  const body = [VERSION, randomBytes(18).toString('hex'), encode(subject), String(nowSeconds), String(epoch)].join('.');
  return `${body}.${macOf(secret, body)}`;
}

/** Who a token is for, or null when it is not ours, too old, from the future or revoked. */
export function readAdminToken(token: string, secret: string, epoch: number, nowSeconds = nowInSeconds()): AdminSubject | null {
  const parts = token.split('.');
  if (parts.length !== 6 || parts[0] !== VERSION) return null;
  if (!equalText(parts[5], macOf(secret, parts.slice(0, 5).join('.')))) return null;
  const issuedAt = Number(parts[3]);
  const mintedEpoch = Number(parts[4]);
  if (!Number.isSafeInteger(issuedAt) || !Number.isSafeInteger(mintedEpoch)) return null;
  if (nowSeconds - issuedAt > ADMIN_SESSION_TTL_SECONDS || issuedAt - nowSeconds > 60) return null;
  if (mintedEpoch < epoch) return null;
  return decode(parts[2]);
}
