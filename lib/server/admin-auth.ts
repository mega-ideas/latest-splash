import { randomBytes } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { cookies } from 'next/headers';

import type { StaffRole } from '../staff/view.ts';
import { ADMIN_SESSION_TTL_SECONDS, equalText, readAdminToken, signAdminToken, type AdminSubject } from './admin-token.ts';
import { sharedLoginOpen, staffOfSession } from './staff-accounts.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export type AdminSession = {
  /** The person's own staff account, or null for the shared login. */
  id: string | null;
  email: string;
  name: string;
  role: StaffRole | 'support';
  /** Signed in with the shared login: a record cannot say who this is, so it never counts as one of two people. */
  shared: boolean;
};

export const ADMIN_SESSION_COOKIE = 'splash_admin_session';

const fallbackEmail = 'staff@splash.finance';
const fallbackPassword = 'splash-admin-demo';
const isProduction = process.env.NODE_ENV === 'production';

/**
 * Resolve the signing secret used to mint and verify admin session tokens.
 *
 * Security: trust is NEVER derived from the client-controlled Host header, and
 * no signing secret is ever a constant shipped in source (that would let anyone
 * forge an admin cookie offline).
 *   • If ADMIN_SESSION_SECRET is set, it is always used — in every environment.
 *   • In production without it we FAIL CLOSED (return null): no session can be
 *     minted or verified, so every admin route stays locked.
 *   • In local development without it, an ephemeral random secret is generated
 *     once per process (sessions reset on restart). It is never a shipped
 *     constant, so cookies cannot be forged from the public source.
 */
const DEV_SECRET_FILE = join(process.cwd(), '.admin-session-secret.local');

let cachedDevSecret: string | null = null;
function resolveSecret(): string | null {
  const configured = process.env.ADMIN_SESSION_SECRET?.trim();
  if (configured) return configured;

  if (isProduction) return null;

  if (!cachedDevSecret) cachedDevSecret = loadOrCreateDevSecret();
  return cachedDevSecret;
}

/**
 * Stable per-machine dev secret, persisted to a gitignored local file.
 *
 * Why a file: Next bundles this module SEPARATELY for route handlers
 * (/api/admin/login) and server components (the /admin layout), so a purely
 * in-memory random secret differs between them and a cookie signed at login
 * fails to verify in the layout — bouncing the operator back to login. A shared
 * file makes every module instance (and process restart / HMR reload) converge
 * on the same value. It is random per machine (never a shipped constant) and is
 * never used in production, where an unset ADMIN_SESSION_SECRET fails closed.
 */
function loadOrCreateDevSecret(): string {
  try {
    if (existsSync(DEV_SECRET_FILE)) {
      const existing = readFileSync(DEV_SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
  } catch {
    /* unreadable — fall through and (re)generate */
  }

  const secret = randomBytes(32).toString('hex');
  try {
    // Exclusive create avoids a write race between concurrent module instances.
    writeFileSync(DEV_SECRET_FILE, secret, { flag: 'wx', mode: 0o600 });
    console.warn(
      '[admin-auth] ADMIN_SESSION_SECRET is not set. Generated a local dev ' +
        'secret at .admin-session-secret.local (gitignored). Set ' +
        'ADMIN_SESSION_SECRET before deploying.',
    );
    return secret;
  } catch {
    // Another instance created it first (or fs is unavailable) — prefer the
    // persisted value so every instance converges on the same secret.
    try {
      const existing = readFileSync(DEV_SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) return existing;
    } catch {
      /* ignore — last resort: this instance's in-memory secret */
    }
    return secret;
  }
}

// ── Revocation epoch ────────────────────────────────────────────────────────
// Persisted so it survives a restart, and so every module instance Next bundles
// separately agrees — the same reason the dev secret lives in a file.

const REVOCATION_FILE = join(process.env.SPLASH_DATA_DIR ?? join(process.cwd(), 'data'), 'admin-session-epoch');

function readRevocationEpoch(): number {
  try {
    const raw = Number.parseInt(readFileSync(REVOCATION_FILE, 'utf8').trim(), 10);
    return Number.isSafeInteger(raw) && raw >= 0 ? raw : 0;
  } catch {
    return 0;
  }
}

/**
 * Invalidate every live admin session. This is the containment lever the Step
 * Finance incident calls for: when a device is suspected compromised you need
 * to kill issued credentials, not just ask the browser to forget one.
 */
export function revokeAllAdminSessions(): number {
  const next = readRevocationEpoch() + 1;
  try {
    mkdirSync(dirname(REVOCATION_FILE), { recursive: true });
    writeFileSync(REVOCATION_FILE, String(next), { mode: 0o600 });
    console.warn(`[admin-auth] all admin sessions revoked (epoch ${next})`);
  } catch (error) {
    // Surface rather than silently pretend the revocation landed.
    throw new Error(`Could not persist the admin session revocation epoch: ${error instanceof Error ? error.message : error}`);
  }
  return next;
}

function sharedSession(): AdminSession {
  const email = process.env.ADMIN_EMAIL || fallbackEmail;

  return {
    id: null,
    email,
    name: 'Shared login',
    role: 'operations',
    shared: true,
  };
}

/**
 * Is this the shared login (ADMIN_EMAIL, ADMIN_PASSWORD)? Whether it may still
 * be used is another question: sharedLoginOpen (lib/server/staff-accounts.ts).
 */
export function validateAdminCredentials(email: string, password: string) {
  // On a live deployment, never accept the built-in demo credentials and never
  // mint a session without a real signing secret. All three must be configured.
  if (isProduction) {
    const envEmail = process.env.ADMIN_EMAIL?.trim();
    const envPassword = process.env.ADMIN_PASSWORD;
    const envSecret = process.env.ADMIN_SESSION_SECRET?.trim();
    if (!envEmail || !envPassword || !envSecret) {
      console.error(
        '[admin-auth] Refusing login: ADMIN_EMAIL, ADMIN_PASSWORD and ' +
          'ADMIN_SESSION_SECRET must all be set in production.',
      );
      return null;
    }
  }

  const expectedEmail = String(process.env.ADMIN_EMAIL || fallbackEmail);
  const expectedPassword = String(process.env.ADMIN_PASSWORD || fallbackPassword);

  if (String(email ?? '').trim().toLowerCase() !== expectedEmail.toLowerCase()) {
    return null;
  }

  if (!equalText(password, expectedPassword)) {
    return null;
  }

  return sharedSession();
}

async function staffDb(): Promise<DrizzleDb | null> {
  if (!process.env.DATABASE_URL) return null;
  const { getDb } = await import('@/lib/db/client');
  return getDb() as unknown as DrizzleDb;
}

/**
 * Who is signed in, checked against the database on every request: a person who
 * was removed or set a new password is out at once, and so is a shared session
 * once the shared login has closed. If that cannot be checked, nobody is
 * signed in.
 */
export async function getAdminSession(): Promise<AdminSession | null> {
  const secret = resolveSecret();
  if (!secret) return null;

  const cookieStore = await cookies();
  const value = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;
  if (!value) return null;

  const subject = readAdminToken(value, secret, readRevocationEpoch());
  if (!subject) return null;

  try {
    const db = await staffDb();
    if (subject.kind === 'person') {
      const person = db ? await staffOfSession(db, subject) : null;
      return person ? { ...person, shared: false } : null;
    }
    // The token names the address it was minted for: if ADMIN_EMAIL has since changed, it stops working.
    const session = sharedSession();
    if (subject.email.toLowerCase() !== session.email.toLowerCase()) return null;
    if (!db) return isProduction ? null : session;
    return (await sharedLoginOpen(db)) ? session : null;
  } catch (error) {
    console.error('[admin-auth] a staff session could not be checked, so it was refused:', error instanceof Error ? error.message : error);
    return null;
  }
}

export async function setAdminSessionCookie(subject: AdminSubject, options: { secure?: boolean } = {}) {
  const secret = resolveSecret();
  if (!secret) {
    throw new Error('Cannot create admin session: ADMIN_SESSION_SECRET is not configured.');
  }

  const cookieStore = await cookies();

  cookieStore.set(ADMIN_SESSION_COOKIE, signAdminToken(secret, subject, readRevocationEpoch()), {
    httpOnly: true,
    // Mirrors the limit enforced inside the token; the cookie hint alone was
    // never a control.
    maxAge: ADMIN_SESSION_TTL_SECONDS,
    path: '/',
    sameSite: 'lax',
    secure: options.secure ?? isProduction,
  });
}

export async function clearAdminSessionCookie() {
  const cookieStore = await cookies();

  cookieStore.delete(ADMIN_SESSION_COOKIE);
}
