/**
 * Held money a person decides (staff console, Held money).
 *
 * Three holds say "a person checks it": less arrived than the route promised,
 * the top-up is above the review size, or screening asked for a closer look.
 * This is where that person says yes or no. Compliance and operations staff
 * only; support is refused.
 *
 * What a person cannot do:
 *   - release money while a fact is missing: the wallet it came from is not
 *     proven, its payer is not confirmed, or screening gave no answer;
 *   - release money whose payer is on a sanctions list. The payer is screened
 *     again at the moment of release, and a hit blocks the deposit for good;
 *   - decide on something they did not see. The holds on their screen travel
 *     with the decision; if they changed, nothing is decided.
 *
 * Each decision and its written reason is one line on the business's trail
 * (wallet_authority_events, add-only), written in the same transaction as the
 * deposit. The reason is for Splash's record. The business is told only that
 * its money is ready, or was not released: saying why a compliance check
 * failed can itself be an offence.
 *
 * Nothing here moves money. The USDC is in the business's own wallet all along;
 * a release lets it be spent, a refusal keeps it held.
 */
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';

import type { KytScreening } from '../compliance/kyt.ts';
import { fundingIntents, organizations, walletAuthorityEvents, walletDeposits } from '../db/schema.ts';
import { formatUsdc } from '../fees/copy.ts';
import { FUNDING_SOURCE_OPTIONS } from '../funding/declaration.ts';
import { HOLD_REASON_TEXT, PERSON_HOLDS, type HoldReason } from '../funding/wallet-funding.ts';
import { DECLINE_REASON_MIN, cleanReason, reasonProblems } from '../limits/rules.ts';
import { depositLine } from '../wallet-page/labels.ts';
import { KYB_WORDS, LIMIT_DECIDER_ROLES } from './business-limits.ts';
import { inTransaction } from './team-admin.ts';
import { recordAuthorityEvent } from './wallet-authority.ts';
import * as store from './wallet-funding-store.ts';
import { decideHeldDeposit, promisedMin, refreshIntent, sofReviewThresholdMinor, type FundingDeps, type Refusal } from './wallet-funding.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export type StaffActor = { email: string; role: string };
export type ReviewFailure = { ok: false; status: number; code: string; error: string };

const fail = (status: number, code: string, error: string): ReviewFailure => ({ ok: false, status, code, error });
const staffId = (email: string): string => `operator:${email.trim().toLowerCase()}`;
export const canReviewDeposits = (role: string): boolean => (LIMIT_DECIDER_ROLES as readonly string[]).includes(role);
const NOT_ALLOWED = () => fail(403, 'role_not_allowed', 'Held money is for compliance and operations staff.');

const RELEASED = 'deposit_review_released';
const REFUSED = 'deposit_review_refused';

/** What has to happen before a person can decide, for the holds only a fact ends. */
const MISSING_WORDS: Partial<Record<HoldReason, string>> = {
  source_unknown: 'The wallet or account it came from is not one of the business’s funding sources. The business adds and proves it first.',
  source_unverified: 'The business added the source but has not proven it yet.',
  source_removed: 'The business removed this wallet from its saved wallets. It saves and proves it again, or sends the money back.',
  first_use_failed: 'The first payment from this source did not match the business, so it cannot be released here.',
  payer_mismatch: 'The payer is not the source this top-up named, so it cannot be released here.',
  origin_unconfirmed: 'Who paid on the other chain is not confirmed yet. Splashz keeps checking.',
  mint_unattributable: 'Who sent it cannot be told from the chain, so it cannot be released here.',
  not_screened: 'Screening gave no answer yet. Splashz keeps asking.',
};

const forPerson = (reasons: HoldReason[]) => reasons.filter((r) => PERSON_HOLDS.includes(r));
const missing = (reasons: HoldReason[]) => reasons.filter((r) => !PERSON_HOLDS.includes(r) && r !== 'review_refused');
const missingWords = (reasons: HoldReason[]) => missing(reasons).map((r) => MISSING_WORDS[r] ?? HOLD_REASON_TEXT[r]);

// ─── The list ───────────────────────────────────────────────────────────────

export type HeldDepositWire = {
  id: string;
  org: { id: string; name: string; kybTier: string | null; kybWords: string };
  amount: string;
  arrivedAt: string;
  digest: string;
  from: { chain: string; address: string | null };
  /** The holds a person decides, in the staff's words. */
  why: string[];
  /** What is still missing. Not empty: nobody can release it yet. */
  missing: string[];
  /** The holds as they stand, sent back with the decision. */
  seen: string[];
  screening: { provider: string; verdict: string | null; detail: string | null; at: string | null };
  declared: { source: string; note: string | null; at: string | null } | null;
  /** This business's money that arrived and was cleared before. */
  clearedBefore: number;
  refusal: DecisionWire | null;
};
/** Money from a wallet that screening blocked. Staff only look at it: nobody can release it here, and the business cannot send it back. */
export type BlockedDepositWire = { id: string; org: string; amount: string; arrivedAt: string; digest: string; from: { chain: string; address: string | null }; screening: { provider: string; detail: string | null; at: string | null } };
export type DecisionWire = { by: string; at: string; reason: string; released: boolean };
export type DecidedWire = DecisionWire & { id: string; org: string; amount: string };

const amountOf = (asset: string, amountMinor: bigint) => depositLine({ asset, amountMinor: amountMinor.toString(), status: 'cleared', holdReasons: [], arrivedAt: null }).amount;

function decisionOf(e: typeof walletAuthorityEvents.$inferSelect): DecisionWire {
  const detail = (e.detail ?? {}) as { reason?: unknown };
  return { by: e.actorUserId.replace(/^operator:/, ''), at: e.createdAt.toISOString(), reason: typeof detail.reason === 'string' ? detail.reason : '', released: e.action === RELEASED };
}

function declaredOf(raw: unknown): HeldDepositWire['declared'] {
  const d = raw as { sourceOfFunds?: unknown; note?: unknown; declaredAt?: unknown } | null;
  const option = FUNDING_SOURCE_OPTIONS.find((o) => o.code === d?.sourceOfFunds);
  if (!d || !option) return null;
  return { source: option.label, note: typeof d.note === 'string' && d.note ? d.note : null, at: typeof d.declaredAt === 'string' ? d.declaredAt : null };
}

/** Every business's held money that waits for a person (longest wait first), what was refused and is still held, and what was decided lately. For Splash staff. */
export async function listHeldDepositsForStaff(db: DrizzleDb, staff: StaffActor, env: NodeJS.ProcessEnv = process.env): Promise<{ ok: true; open: HeldDepositWire[]; refused: HeldDepositWire[]; blocked: BlockedDepositWire[]; decided: DecidedWire[] } | ReviewFailure> {
  if (!canReviewDeposits(staff.role)) return NOT_ALLOWED();
  const rows = await db
    .select({ d: walletDeposits, i: fundingIntents, orgName: organizations.name, kybTier: organizations.kybTier, kybLifecycle: organizations.kybLifecycle })
    .from(walletDeposits)
    .innerJoin(organizations, eq(organizations.id, walletDeposits.orgId))
    .leftJoin(fundingIntents, and(eq(fundingIntents.id, walletDeposits.intentId), eq(fundingIntents.orgId, walletDeposits.orgId)))
    .where(and(eq(walletDeposits.status, 'held'), or(...PERSON_HOLDS.map((r) => sql`${walletDeposits.holdReasons} @> ${JSON.stringify([r])}::jsonb`))))
    .orderBy(walletDeposits.createdAt)
    .limit(200);
  const orgIds = [...new Set(rows.map((r) => r.d.orgId))];
  const cleared = orgIds.length
    ? await db.select({ orgId: walletDeposits.orgId, n: sql<number>`count(*)::int` }).from(walletDeposits).where(and(inArray(walletDeposits.orgId, orgIds), eq(walletDeposits.status, 'cleared'))).groupBy(walletDeposits.orgId)
    : [];
  const clearedBy = new Map(cleared.map((c) => [c.orgId, Number(c.n)]));
  const ids = rows.map((r) => r.d.id);
  const refusals = ids.length
    ? await db.select().from(walletAuthorityEvents).where(and(eq(walletAuthorityEvents.action, REFUSED), inArray(walletAuthorityEvents.ref, ids))).orderBy(walletAuthorityEvents.seq)
    : [];
  const refusalOf = new Map(refusals.map((e) => [e.ref as string, decisionOf(e)]));
  const reviewSize = sofReviewThresholdMinor(env);

  const all = rows.map(({ d, i, orgName, kybTier, kybLifecycle }): HeldDepositWire => {
    const reasons = d.holdReasons as HoldReason[];
    const screening = d.screening as KytScreening;
    const promised = i ? promisedMin(i) : null;
    const amount = amountOf(d.asset, d.amountMinor);
    const why = forPerson(reasons).map((r) => {
      if (r === 'delivery_short') return promised !== null && promised > d.amountMinor ? `${amount} arrived. The route promised at least ${formatUsdc(promised)} USDC, so ${formatUsdc(promised - d.amountMinor)} USDC is missing.` : `${amount} arrived, which is less than the route promised.`;
      if (r === 'funds_review') return reviewSize === null ? 'It is above the size a person checks.' : `It is above ${formatUsdc(reviewSize)} USDC, the size a person checks.`;
      return `Screening asked for a closer look${screening.detail ? `: ${screening.detail}` : '.'}`;
    });
    return {
      id: d.id,
      org: { id: d.orgId, name: orgName, kybTier: kybTier ?? null, kybWords: KYB_WORDS[kybLifecycle] ?? kybLifecycle },
      amount,
      arrivedAt: (d.arrivedAt ?? d.createdAt).toISOString(),
      digest: d.suiDigest,
      from: { chain: d.originChain ?? 'SUI', address: d.originAddress },
      why,
      missing: missingWords(reasons),
      seen: reasons,
      screening: { provider: screening.provider, verdict: screening.verdict, detail: screening.detail ?? null, at: screening.screenedAt },
      declared: declaredOf(i?.declaration ?? null),
      clearedBefore: clearedBy.get(d.orgId) ?? 0,
      refusal: reasons.includes('review_refused') ? refusalOf.get(d.id) ?? null : null,
    };
  });
  const lately = await db
    .select({ e: walletAuthorityEvents, orgName: organizations.name })
    .from(walletAuthorityEvents)
    .innerJoin(organizations, eq(organizations.id, walletAuthorityEvents.orgId))
    .where(inArray(walletAuthorityEvents.action, [RELEASED, REFUSED]))
    .orderBy(desc(walletAuthorityEvents.seq))
    .limit(50);
  const stopped = await db
    .select({ d: walletDeposits, orgName: organizations.name })
    .from(walletDeposits)
    .innerJoin(organizations, eq(organizations.id, walletDeposits.orgId))
    .where(eq(walletDeposits.status, 'blocked'))
    .orderBy(desc(walletDeposits.createdAt))
    .limit(200);
  const isRefused = (w: HeldDepositWire) => w.seen.includes('review_refused');
  return {
    ok: true,
    // Ready to decide first; what waits for a fact comes after.
    open: all.filter((w) => !isRefused(w)).sort((a, b) => Number(a.missing.length > 0) - Number(b.missing.length > 0)),
    refused: all.filter(isRefused),
    blocked: stopped.map(({ d, orgName }) => {
      const screening = d.screening as KytScreening;
      return { id: d.id, org: orgName, amount: amountOf(d.asset, d.amountMinor), arrivedAt: (d.arrivedAt ?? d.createdAt).toISOString(), digest: d.suiDigest, from: { chain: d.originChain ?? 'SUI', address: d.originAddress }, screening: { provider: screening.provider, detail: screening.detail ?? null, at: screening.screenedAt } };
    }),
    decided: lately.map(({ e, orgName }) => ({ ...decisionOf(e), id: e.id, org: orgName, amount: String((e.detail as { amount?: unknown } | null)?.amount ?? '') })),
  };
}

// ─── The decision ───────────────────────────────────────────────────────────

export type ReviewInput = {
  depositId: string;
  staff: StaffActor;
  action: unknown;
  reason: unknown;
  /** The holds that were on the screen when the person decided. */
  seen: unknown;
};

/**
 * Release a held deposit, or refuse it and keep it held. A refused one can be
 * released later, by the same rules, when what was missing turns up. One
 * person decides; the trail names the staff login they used.
 */
export async function decideHeldDepositForStaff(
  input: { db: DrizzleDb; depsFor: (orgId: string) => Promise<FundingDeps | Refusal> } & ReviewInput,
): Promise<{ ok: true; status: 'released' | 'refused'; orgId: string } | ReviewFailure> {
  if (!canReviewDeposits(input.staff.role)) return NOT_ALLOWED();
  if (input.action !== 'release' && input.action !== 'refuse') return fail(400, 'bad_action', 'Choose release or refuse.');
  const problems = reasonProblems(input.reason, DECLINE_REASON_MIN);
  if (problems.length > 0) return fail(400, 'bad_reason', `Write down why, for the record. ${problems.join(' ')}`);
  const reason = cleanReason(input.reason);
  const changed = () => fail(409, 'changed', 'This deposit changed while you were looking at it, so nothing was decided. Look at it again.');
  const seen = Array.isArray(input.seen) ? input.seen.filter((s): s is string => typeof s === 'string') : [];

  const [found] = await input.db.select({ orgId: walletDeposits.orgId }).from(walletDeposits).where(eq(walletDeposits.id, input.depositId)).limit(1);
  if (!found) return fail(404, 'not_found', 'That deposit was not found.');
  const deps = await input.depsFor(found.orgId);
  if ('ok' in deps) return fail(503, 'business_unreadable', 'This business could not be read just now, so nothing was decided. Try again.');
  const row = await store.getDeposit(deps.db, deps.orgId, input.depositId);
  if (!row) return fail(404, 'not_found', 'That deposit was not found.');
  if (row.status !== 'held') return fail(409, 'already_decided', row.status === 'blocked' ? 'Screening blocked this deposit. It cannot be released.' : row.status === 'returned' ? 'The business already sent this money back.' : 'This money is already released.');
  const held = row.holdReasons as HoldReason[];
  if (forPerson(held).length === 0) return fail(409, 'not_for_review', `This one is not waiting for a person. ${missingWords(held).join(' ')}`);
  // A hold that was not on their screen: someone else refused it, or something new turned up.
  if (held.some((r) => !seen.includes(r))) return changed();
  // Until its payer is known there is nobody to decide about, yes or no.
  if (held.includes('origin_unconfirmed')) return fail(409, 'not_ready', MISSING_WORDS.origin_unconfirmed as string);

  const by = staffId(input.staff.email);
  const facts = { amount: amountOf(row.asset, row.amountMinor), amountMinor: row.amountMinor.toString(), asset: row.asset, digest: row.suiDigest, originChain: row.originChain, originAddress: row.originAddress, reason, role: input.staff.role };
  const evidence = (s: KytScreening) => ({ provider: s.provider, verdict: s.verdict, reference: s.reference, screenedAt: s.screenedAt });
  const write = { orgId: deps.orgId, id: row.id, from: ['held' as const], sourceId: row.sourceId, now: deps.now(), readAs: row, whileHeldFor: held };

  if (input.action === 'refuse') {
    if (held.includes('review_refused')) return fail(409, 'already_decided', 'This was already refused, and it is still held.');
    return inTransaction(deps.db, async (tx) => {
      const out = await store.moveDeposit(tx, { ...write, to: 'held', holdReasons: [...held, 'review_refused'], screening: row.screening as KytScreening });
      if (!out) return changed();
      await recordAuthorityEvent(tx, { orgId: deps.orgId, actorUserId: by, action: REFUSED, ref: row.id, detail: { ...facts, holds: held, screening: evidence(row.screening as KytScreening) }, now: deps.now });
      return { ok: true as const, status: 'refused' as const, orgId: deps.orgId };
    });
  }

  // The payer is screened again now, and every other fact is read again. Outside the transaction: it asks other services.
  const now = await decideHeldDeposit(deps, row, { fresh: true });
  const sourceId = now.source?.id ?? null;
  if (now.decision.status === 'blocked') {
    const out = await store.moveDeposit(deps.db, { ...write, sourceId, to: 'blocked', holdReasons: [], screening: now.screening });
    return out ? fail(409, 'now_blocked', 'The payer was screened again just now and is on a sanctions list. The deposit is blocked and was not released.') : changed();
  }
  if (now.decision.reasons.includes('not_screened')) return fail(503, 'screening_unanswered', 'Screening gave no answer just now, so nothing was released. Try again in a few minutes.');
  const left = missingWords(now.decision.reasons);
  const unseen = now.decision.reasons.some((r) => !seen.includes(r));
  if (left.length > 0 || unseen) {
    // What was just learned is kept, so the page shows it.
    await store.moveDeposit(deps.db, { ...write, sourceId, to: 'held', holdReasons: now.decision.reasons, screening: now.screening });
    return left.length > 0 ? fail(409, 'not_ready', `It cannot be released yet. ${left.join(' ')}`) : changed();
  }
  const done = await inTransaction(deps.db, async (tx) => {
    const out = await store.moveDeposit(tx, { ...write, sourceId, to: 'cleared', holdReasons: [], screening: now.screening });
    if (!out) return changed();
    await recordAuthorityEvent(tx, { orgId: deps.orgId, actorUserId: by, action: RELEASED, ref: row.id, detail: { ...facts, holds: held, screening: evidence(now.screening) }, now: deps.now });
    return { ok: true as const, status: 'released' as const, orgId: deps.orgId };
  });
  if (done.ok && row.intentId) await refreshIntent(deps, row.intentId, row.id, held.includes('delivery_short'));
  return done;
}
