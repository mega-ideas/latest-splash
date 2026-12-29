import { and, eq, gte, lt, sql } from 'drizzle-orm';
import type { PgDatabase } from 'drizzle-orm/pg-core';

import { rateLimitHits } from '../db/schema.ts';
import type * as schemaModule from '../db/schema.ts';

/**
 * The one rate limiter.
 *
 * A rule is a named bucket, a window and a limit; a key is the thing being
 * limited within it — an address, a network, a signed-in user. Hits live in
 * Postgres (`rate_limit_hits`), not Redis: Redis is cache-only here by rule,
 * and a limit that evaporates when a cache restarts is a pause an attacker
 * can trigger, not a limit. Rows are pruned as they are read, so there is no
 * scheduled job to forget.
 *
 * Every limited route goes through `enforceRateLimit`, which answers the
 * 429 or records the hit. The login limiter (`lib/auth/login-rate-limit.ts`)
 * is a thin layer over the same functions with a different rule — failures
 * count and a success clears — rather than a second implementation.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DrizzleDb = PgDatabase<any, typeof schemaModule, any>;

export type RateLimitRule = { bucket: string; limit: number; windowMs: number };

export type RateLimitVerdict = { allowed: true } | { allowed: false; retryAfterSeconds: number };

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** Every rule in one place, named for what it protects. */
export const RATE_LIMITS = {
  /* ── Accounts (WS1) ─────────────────────────────────────────────────── */
  /** Account creation per network: ten an hour is a busy office, not a script. */
  signupIp: { bucket: 'signup:ip', limit: 10, windowMs: HOUR },
  /** Re-sending the confirmation link to one address. Also caps how often a
   *  signup for an already-registered, still-unproven address can re-send. */
  verifyResendEmail: { bucket: 'verify-resend:email', limit: 3, windowMs: 15 * MINUTE },
  verifyResendIp: { bucket: 'verify-resend:ip', limit: 20, windowMs: HOUR },
  /** Consuming a verification link. Tokens are unguessable; this bounds the
   *  work a flood can cause, not the odds of a guess. */
  verifyEmailIp: { bucket: 'verify-email:ip', limit: 20, windowMs: 15 * MINUTE },
  /** Requesting a password reset for one address, and per network. */
  recoveryEmail: { bucket: 'recovery:email', limit: 3, windowMs: 15 * MINUTE },
  recoveryIp: { bucket: 'recovery:ip', limit: 20, windowMs: HOUR },
  /** Consuming a reset link. */
  resetPasswordIp: { bucket: 'reset-password:ip', limit: 20, windowMs: 15 * MINUTE },
  /** Login FAILURES — recorded only when the password is wrong, cleared on
   *  success. Per address stops guessing one account; per network stops one
   *  source spraying a common password across many. */
  loginFailureEmail: { bucket: 'login-failure:email', limit: 5, windowMs: 15 * MINUTE },
  loginFailureIp: { bucket: 'login-failure:ip', limit: 20, windowMs: HOUR },
  /** Staff sign-in's address failures: the same limit, in a bucket of its own.
   *  A key prefix inside the customer bucket would not do, because a
   *  customer can type any address, prefix included (C5, pre-audit fix). The
   *  network bucket above is shared by both sign-ins on purpose. */
  loginFailureStaffEmail: { bucket: 'login-failure-staff:email', limit: 5, windowMs: 15 * MINUTE },
  /** Google and Microsoft sign-ins that did not go through, per network. A
   *  token cannot be guessed, so this bounds the work a flood of bad ones
   *  causes. Its own bucket: a flood here must not close the password form. */
  providerSignInIp: { bucket: 'provider-sign-in:ip', limit: 20, windowMs: HOUR },
  /** Wrong codes at sign-in or on the Security page, whichever sign-in they were for (lib/server/sign-in-codes.ts). A right one is taken back. */
  signInCodeUser: { bucket: 'sign-in-code:user', limit: 10, windowMs: HOUR },
  signInCodeIp: { bucket: 'sign-in-code:ip', limit: 60, windowMs: HOUR },
  /** Asking Splashz for new codes, with none left (lib/server/code-resets.ts). Each one is a call for staff and a message to every owner. */
  codeResetUser: { bucket: 'code-reset:user', limit: 3, windowMs: 24 * HOUR },
  /** Changes to a person's own trusted devices and codes, and codes shown. */
  signInDevicesUser: { bucket: 'sign-in-devices:user', limit: 60, windowMs: HOUR },
  /** Connecting or removing a second way to sign in. */
  signInChangeUser: { bucket: 'sign-in-change:user', limit: 10, windowMs: HOUR },

  /* ── Money, documents, model credits (WS7) ─────────────────────────── */
  /** The public pay link: marks an invoice paid and creates a recipient. */
  payLinkIp: { bucket: 'pay-link:ip', limit: 20, windowMs: 15 * MINUTE },
  // A payer checking for their USDC payment: each check reads the issuer's
  // wallet from the Sui indexer. Public, so bounded by network.
  payLinkUsdcIp: { bucket: 'pay-link-usdc:ip', limit: 30, windowMs: 15 * MINUTE },
  // A supplier opening or signing its wallet ownership proof (v2 §4.7).
  // Public: the link's token is the capability, so bounded by network.
  ownershipProofIp: { bucket: 'ownership-proof:ip', limit: 30, windowMs: 15 * MINUTE },
  // A business making (and emailing) an ownership-proof link.
  ownershipProofUser: { bucket: 'ownership-proof:user', limit: 20, windowMs: HOUR },
  // The issuer matching all open invoices against one read of its wallet.
  invoiceUsdcSyncUser: { bucket: 'invoice-usdc-sync:user', limit: 30, windowMs: 15 * MINUTE },
  // Each treasury quote asks the Cetus aggregator what Sui can fill.
  treasuryQuoteUser: { bucket: 'treasury-quote:user', limit: 30, windowMs: 15 * MINUTE },
  // The Treasury page's overview (GET /api/treasury/wallet): two balance
  // reads from Sui and the org's orders, on every visit and after each action.
  treasuryOverviewUser: { bucket: 'treasury-overview:user', limit: 120, windowMs: 15 * MINUTE },
  // Home's summary (GET /api/home) reads the org's transfers, wallet
  // payments and approvals on every sign-in and every refresh.
  homeSummaryUser: { bucket: 'home-summary:user', limit: 120, windowMs: 15 * MINUTE },
  /** Zeke chat spends model credits per message. */
  copilotChatUser: { bucket: 'copilot-chat:user', limit: 30, windowMs: HOUR },
  /** The read-only copilot surfaces (suggestions, summary), per user and per network. */
  copilotUser: { bucket: 'copilot:user', limit: 120, windowMs: HOUR },
  copilotIp: { bucket: 'copilot:ip', limit: 300, windowMs: HOUR },
  /** Invoice extraction feeds a document to the model. */
  extractInvoiceUser: { bucket: 'extract-invoice:user', limit: 20, windowMs: HOUR },
  /** A Seal access decision is a key-server round trip. */
  sealAccessIp: { bucket: 'seal-access:ip', limit: 60, windowMs: 15 * MINUTE },
  /** Writes to the operational store. */
  invoiceCreateUser: { bucket: 'invoice-create:user', limit: 60, windowMs: HOUR },
  recipientCreateUser: { bucket: 'recipient-create:user', limit: 60, windowMs: HOUR },
  // Each quote reserves allowance and reads the sender's coins from a fullnode.
  stablecoinQuoteUser: { bucket: 'stablecoin-quote:user', limit: 30, windowMs: 15 * MINUTE },
  stablecoinSubmitUser: { bucket: 'stablecoin-submit:user', limit: 30, windowMs: 15 * MINUTE },
  // A business wallet request reads the chain, simulates, and asks the
  // sponsor to pay; per person and per business (v2 §4.1). The sponsor's
  // own 24-hour gas budget per business sits behind these.
  walletRequestUser: { bucket: 'wallet-request:user', limit: 20, windowMs: HOUR },
  walletRequestOrg: { bucket: 'wallet-request:org', limit: 60, windowMs: HOUR },
  // Adding, changing and removing people, the Finance lead, and Add funds / Withdraw access: authority changes, so few per hour.
  teamChangeUser: { bucket: 'team-change:user', limit: 60, windowMs: HOUR },
  teamChangeOrg: { bucket: 'team-change:org', limit: 200, windowMs: HOUR },
  // "Remind them now" on a waiting request: the real limit is once per 10 minutes per request (lib/server/approval-wait.ts); this only stops a person pressing it across many requests.
  approvalRemindUser: { bucket: 'approval-remind:user', limit: 30, windowMs: HOUR },
  // A person changing their own job title: every member may, and each change is a line on the trail, so a handful an hour is plenty.
  memberTitleSelf: { bucket: 'member-title:self', limit: 6, windowMs: HOUR },
  // Asking for, cancelling and lowering a limit: a handful a day is plenty; per person.
  limitChangeUser: { bucket: 'limit-change:user', limit: 30, windowMs: HOUR },
  // The Wallet page reads the balance and the funds in personal wallets from the chain on every load; per person, high enough that reloads are never refused.
  walletReadUser: { bucket: 'wallet-read:user', limit: 300, windowMs: HOUR },
  // A payment's controls evidence and sender declaration read the chain and
  // write a PDF (v2 §4.6); per person. Opening a Sumsub verification asks a
  // paid provider for a token; per business.
  complianceReadUser: { bucket: 'compliance-read:user', limit: 120, windowMs: HOUR },
  // One payment's evidence is a chain read and a PDF; an accountant exports a quarter's at once.
  controlsEvidenceUser: { bucket: 'controls-evidence:user', limit: 600, windowMs: HOUR },
  // Transfer: a search by registered name is a read of other businesses' names (capped so it cannot list them); a send is an email from Splash.
  transferSearchUser: { bucket: 'transfer-search:user', limit: 60, windowMs: HOUR },
  receiptSendUser: { bucket: 'receipt-send:user', limit: 30, windowMs: HOUR },
  /** The company check: saving and sending, and uploading its documents. */
  companyCheckUser: { bucket: 'company-check:user', limit: 120, windowMs: HOUR },
  companyCheckUploadUser: { bucket: 'company-check-upload:user', limit: 60, windowMs: HOUR },
  kybSessionOrg: { bucket: 'kyb-session:org', limit: 20, windowMs: HOUR },
  // Each request sends a WhatsApp message; the per-subject cooldown stops a
  // double-click, this stops a loop.
  stepUpRequestUser: { bucket: 'step-up-request:user', limit: 10, windowMs: 15 * MINUTE },
  // Wrong codes are also capped per code (5); this caps them per person.
  stepUpVerifyUser: { bucket: 'step-up-verify:user', limit: 60, windowMs: 15 * MINUTE },
  // The public demo x402 seller simulates and broadcasts on each paid call.
  x402DemoIp: { bucket: 'x402-demo:ip', limit: 60, windowMs: 15 * MINUTE },
  // Wallet activity pages through the Sui indexer (up to four queries each).
  stablecoinActivityUser: { bucket: 'stablecoin-activity:user', limit: 60, windowMs: 15 * MINUTE },
  // The records export reads every transfer the workspace ever quoted.
  stablecoinExportUser: { bucket: 'stablecoin-export:user', limit: 20, windowMs: HOUR },

  /* ── The public landing (v2 Phase 4) ───────────────────────────────── */
  // The calculator's quote asks the payout partner for a rate on every
  // amount typed; the client waits for typing to pause, this bounds a script.
  quotePreviewIp: { bucket: 'quote-preview:ip', limit: 120, windowMs: 15 * MINUTE },
  // A request for pilot access writes a row; a few a day is a real company.
  accessRequestIp: { bucket: 'access-request:ip', limit: 10, windowMs: HOUR },
  /** The landing's builder, partner and question forms: each one is an email to the team. */
  askIp: { bucket: 'ask:ip', limit: 5, windowMs: HOUR },
} as const satisfies Record<string, RateLimitRule>;

/**
 * Whether this hit may proceed. Call BEFORE doing the work, and record the
 * hit with `recordHit` when it proceeds — a limiter consulted afterwards has
 * already answered the request it then declines to count.
 *
 * Requests in flight together all read the same count here, since nothing is
 * recorded until the caller records it. Where a burst must not pass the limit
 * (the login limiter), use `reserveHit` instead.
 */
export async function checkRateLimit(
  db: DrizzleDb,
  input: RateLimitRule & { key: string; now?: Date },
): Promise<RateLimitVerdict> {
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - input.windowMs);

  // Prune this bucket as we read it: a row outside the window can never
  // affect a verdict again.
  await db.delete(rateLimitHits).where(and(eq(rateLimitHits.bucket, input.bucket), lt(rateLimitHits.hitAt, since)));

  const rows = await db
    .select({ hitAt: rateLimitHits.hitAt })
    .from(rateLimitHits)
    .where(and(eq(rateLimitHits.bucket, input.bucket), eq(rateLimitHits.key, input.key), gte(rateLimitHits.hitAt, since)))
    .orderBy(rateLimitHits.hitAt);

  if (rows.length >= input.limit) {
    // The window frees up when the OLDEST counted hit ages out.
    const retryAt = rows[0].hitAt.getTime() + input.windowMs;
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((retryAt - now.getTime()) / 1000)) };
  }
  return { allowed: true };
}

/** Record one hit. Returns its id, so a reservation can take it back. */
export async function recordHit(db: DrizzleDb, input: { bucket: string; key: string; now?: Date }): Promise<string> {
  const now = input.now ?? new Date();
  const id = `rl_${now.getTime()}_${Math.random().toString(36).slice(2, 10)}`;
  await db.insert(rateLimitHits).values({ id, bucket: input.bucket, key: input.key, hitAt: now });
  return id;
}

/** Take back one hit, by the id `recordHit` or `reserveHit` returned. */
export async function deleteHit(db: DrizzleDb, id: string): Promise<void> {
  await db.delete(rateLimitHits).where(eq(rateLimitHits.id, id));
}

export type ReservationVerdict =
  | { allowed: true; hitId: string }
  | { allowed: false; retryAfterSeconds: number };

/**
 * Record the hit FIRST, then count, the hit included: the form of
 * `checkRateLimit` + `recordHit` that holds for requests in flight together.
 *
 * Checking and recording separately leaves the time between them, while the
 * work is done, in which every concurrent request reads the same count: a
 * client that sends its requests together has all of them pass. Here each
 * request's row is committed before it counts, so the k-th request to commit
 * sees at least k rows, and no more than `limit` can ever see `limit` or
 * fewer. Every statement commits on its own (no transaction, no lock), which
 * is enough for that ordering on Postgres's default READ COMMITTED.
 *
 * A refused request takes its own row back, so a refusal neither counts as a
 * hit nor pushes the window further out. That can refuse more than strictly
 * needed while a burst is in flight (a later request may have counted a row
 * that is then removed), never fewer: the safe way to be wrong.
 *
 * The caller owns the returned hit: keep it to count the request, or delete
 * it with `deleteHit` when the request turns out not to count (a login that
 * succeeds).
 */
export async function reserveHit(
  db: DrizzleDb,
  input: RateLimitRule & { key: string; now?: Date },
): Promise<ReservationVerdict> {
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - input.windowMs);

  await db.delete(rateLimitHits).where(and(eq(rateLimitHits.bucket, input.bucket), lt(rateLimitHits.hitAt, since)));

  const hitId = await recordHit(db, { bucket: input.bucket, key: input.key, now });

  const rows = await db
    .select({ hitAt: rateLimitHits.hitAt })
    .from(rateLimitHits)
    .where(and(eq(rateLimitHits.bucket, input.bucket), eq(rateLimitHits.key, input.key), gte(rateLimitHits.hitAt, since)))
    .orderBy(rateLimitHits.hitAt);

  if (rows.length > input.limit) {
    await deleteHit(db, hitId);
    // The window frees up when the OLDEST counted hit ages out.
    const retryAt = rows[0].hitAt.getTime() + input.windowMs;
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((retryAt - now.getTime()) / 1000)) };
  }
  return { allowed: true, hitId };
}

/** Forget a key's hits in one bucket — what a successful login does. */
export async function clearHits(db: DrizzleDb, input: { bucket: string; key: string }): Promise<void> {
  await db.delete(rateLimitHits).where(and(eq(rateLimitHits.bucket, input.bucket), eq(rateLimitHits.key, input.key)));
}

/** Hits for a key inside the window, for tests and the health surface. */
export async function countHits(
  db: DrizzleDb,
  input: { bucket: string; key: string; windowMs: number; now?: Date },
): Promise<number> {
  const now = input.now ?? new Date();
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(rateLimitHits)
    .where(
      and(
        eq(rateLimitHits.bucket, input.bucket),
        eq(rateLimitHits.key, input.key),
        gte(rateLimitHits.hitAt, new Date(now.getTime() - input.windowMs)),
      ),
    );
  return Number(rows[0]?.n ?? 0);
}

/** The 429 every limited route answers with. A plain Response, so this
 *  module stays importable under `node --test` without Next's runtime. */
export function rateLimited(message: string, retryAfterSeconds: number): Response {
  return new Response(JSON.stringify({ error: message, code: 'rate_limited' }), {
    status: 429,
    headers: {
      'Content-Type': 'application/json',
      'Retry-After': String(retryAfterSeconds),
      'Cache-Control': 'no-store',
    },
  });
}

let warnedNoDatabase = false;

/**
 * The database the limiter writes to. Production always has one —
 * lib/env.ts refuses to boot without DATABASE_URL — so the only way to reach
 * the `null` branch is a development machine without a cluster, where the
 * limits are skipped once, loudly.
 */
async function defaultDb(): Promise<DrizzleDb | null> {
  if (!process.env.DATABASE_URL) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('rate limiting needs DATABASE_URL, and production cannot run without it');
    }
    if (!warnedNoDatabase) {
      warnedNoDatabase = true;
      console.warn('[rate-limit] DATABASE_URL is not set; limits are not enforced on this development machine');
    }
    return null;
  }
  const { getDb } = await import('../db/client.ts');
  return getDb() as unknown as DrizzleDb;
}

/**
 * Apply a rule to one request. Returns the 429 to send, or null when the
 * request may proceed — in which case the hit is already recorded. Routes
 * read as:
 *
 *   const limited = await enforceRateLimit({ rule: RATE_LIMITS.payLinkIp, key: clientIp(request) });
 *   if (limited) return limited;
 */
export async function enforceRateLimit(input: {
  rule: RateLimitRule;
  key: string;
  /** Injected by tests; routes leave it out and get the app database. */
  db?: DrizzleDb | null;
  now?: Date;
  message?: string;
}): Promise<Response | null> {
  const db = input.db === undefined ? await defaultDb() : input.db;
  if (!db) return null;

  const verdict = await checkRateLimit(db, { ...input.rule, key: input.key, now: input.now });
  if (!verdict.allowed) {
    return rateLimited(input.message ?? 'Too many requests. Try again shortly.', verdict.retryAfterSeconds);
  }
  await recordHit(db, { bucket: input.rule.bucket, key: input.key, now: input.now });
  return null;
}

/**
 * How many proxies we run in front of the app (TRUSTED_PROXY_HOPS): nginx on
 * the Droplet is 1, and each proxy in front of it, such as a CDN, adds one.
 * Read on every call so tests can set it.
 */
export function trustedProxyHops(env: NodeJS.ProcessEnv = process.env): number {
  const raw = (env.TRUSTED_PROXY_HOPS ?? '').trim();
  if (raw === '') return 1;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : 1;
}

/**
 * A header the edge in front of the app sets to the caller's address
 * (CLIENT_IP_HEADER), for a host whose X-Forwarded-For does not carry it:
 * App Platform puts DigitalOcean's ingress address there and the caller's in
 * `do-connecting-ip`. Blank on the Droplet, where nginx passes any header a
 * caller sends straight through, so naming one there would let the caller
 * write their own address.
 */
export function clientIpHeader(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = (env.CLIENT_IP_HEADER ?? '').trim().toLowerCase();
  return /^[a-z0-9-]{1,64}$/.test(raw) ? raw : null;
}

const PLAUSIBLE_IP = /^[0-9a-fA-F:.]{2,45}$/;

/**
 * The client address, for per-address rate limits.
 *
 * X-Forwarded-For is a list each proxy appends to: `client-claimed, …,
 * address-our-proxy-saw`. Only the entries our own proxies added can be
 * believed, so the address is the one `hops` places from the END. The first
 * entry is whatever the caller typed: trusting it let anyone take a fresh
 * rate-limit bucket on every request by sending a new header. Next fills the
 * header in only when it is missing (`??=`, next/dist/server/base-server.js),
 * so it adds no entry of its own behind a proxy. With CLIENT_IP_HEADER set,
 * that header is read instead and X-Forwarded-For is ignored.
 *
 * Anything that cannot be believed — no proxy configured (hops 0), a chain
 * shorter than our proxies, an entry that is not an address — shares one
 * bucket. That is restrictive, and restrictive is the right way to be wrong.
 */
export function clientIp(
  request: Request,
  hops: number = trustedProxyHops(),
  header: string | null = clientIpHeader(),
): string {
  if (header) {
    const value = request.headers.get(header)?.trim() ?? '';
    return PLAUSIBLE_IP.test(value) ? value : 'unknown';
  }
  if (hops <= 0) return 'unknown';
  const chain = (request.headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (chain.length < hops) return 'unknown';
  const address = chain[chain.length - hops];
  return PLAUSIBLE_IP.test(address) ? address : 'unknown';
}
