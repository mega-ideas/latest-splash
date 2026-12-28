/**
 * Postgres for funding the Business Splash Wallet (v2 §4.3, migration 0038).
 *
 * Every read and write takes the org: a row of another org reads as absent
 * (WS2). The only lookups without an org are the two a partner webhook needs
 * before it knows whose order it is (`intentForWebhook`, the event ledger),
 * and both return the row's own org for the caller to act within. The lists the
 * scheduled re-check works through (`*ForStaff`, lib/server/funding-recheck.ts)
 * do the same.
 */
import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, or, sql, type AnyColumn } from 'drizzle-orm';

import { randomUUID } from 'node:crypto';

import { fundingIntents, fundingOriginTransfers, fundingProviderEvents, fundingSourceChallenges, fundingSourceEvents, fundingSources, memberships, passkeyCredentials, receivingAccountKeys, receivingAccounts, users, walletDepositSync, walletDeposits, walletSigningRequests } from '../db/schema.ts';
import type { ArrivalAsset, DepositStatus, FundingChannel, FundingSourceKind, HoldReason, IntentStatus, SourceStatus } from '../funding/wallet-funding.ts';
import type { KytScreening } from '../compliance/kyt.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export type SourceRow = typeof fundingSources.$inferSelect;
export type IntentRow = typeof fundingIntents.$inferSelect;
export type DepositRow = typeof walletDeposits.$inferSelect;
export type ChallengeRow = typeof fundingSourceChallenges.$inferSelect;
export type ReceivingAccountRow = typeof receivingAccounts.$inferSelect;
export type ReceivingKeyRow = typeof receivingAccountKeys.$inferSelect;

// ─── Sources ────────────────────────────────────────────────────────────────

export async function listSources(db: DrizzleDb, orgId: string): Promise<SourceRow[]> {
  return db.select().from(fundingSources).where(eq(fundingSources.orgId, orgId)).orderBy(desc(fundingSources.createdAt));
}

export async function getSource(db: DrizzleDb, orgId: string, id: string): Promise<SourceRow | null> {
  const [row] = await db.select().from(fundingSources).where(and(eq(fundingSources.orgId, orgId), eq(fundingSources.id, id))).limit(1);
  return row ?? null;
}

/**
 * The source with this fingerprint (any of several, for a bank account
 * fingerprinted under a current and a previous key): the live row when
 * there is one, else the newest revoked one, so a deposit from a revoked
 * source is still seen as revoked.
 */
export async function sourceByFingerprint(db: DrizzleDb, orgId: string, kind: FundingSourceKind, fingerprint: string | string[]): Promise<SourceRow | null> {
  const fps = Array.isArray(fingerprint) ? fingerprint : [fingerprint];
  if (fps.length === 0) return null;
  const [row] = await db
    .select()
    .from(fundingSources)
    .where(and(eq(fundingSources.orgId, orgId), eq(fundingSources.kind, kind), inArray(fundingSources.fingerprint, fps)))
    .orderBy(sql`(${fundingSources.status} = 'revoked')`, desc(fundingSources.createdAt))
    .limit(1);
  return row ?? null;
}

/** Insert a source once (one live row per fingerprint); the live row when it is already there. */
export async function insertSource(db: DrizzleDb, row: typeof fundingSources.$inferInsert): Promise<{ row: SourceRow; created: boolean }> {
  const [inserted] = await db.insert(fundingSources).values(row).onConflictDoNothing().returning();
  if (inserted) return { row: inserted, created: true };
  const existing = await sourceByFingerprint(db, row.orgId, row.kind as FundingSourceKind, row.fingerprint);
  if (!existing || existing.status === 'revoked') throw new Error('the funding source could not be stored');
  return { row: existing, created: false };
}

/** One entry in a source's append-only trail. */
export async function recordSourceEvent(
  db: DrizzleDb,
  e: { orgId: string; sourceId: string; actorUserId: string; action: 'added' | 'verified' | 'revoked' | 'first_use_passed' | 'first_use_failed' | 'withdraw_requested' | 'withdraw_approved' | 'withdraw_cancelled'; evidenceSha256?: string | null; detail?: Record<string, unknown>; at: Date },
): Promise<void> {
  await db.insert(fundingSourceEvents).values({
    id: `fse_${randomUUID()}`,
    orgId: e.orgId,
    sourceId: e.sourceId,
    actorUserId: e.actorUserId,
    action: e.action,
    evidenceSha256: e.evidenceSha256 ?? null,
    detail: e.detail ?? {},
    createdAt: e.at,
  });
}

export async function listSourceEvents(db: DrizzleDb, orgId: string, sourceId?: string) {
  const where = [eq(fundingSourceEvents.orgId, orgId)];
  if (sourceId) where.push(eq(fundingSourceEvents.sourceId, sourceId));
  return db.select().from(fundingSourceEvents).where(and(...where)).orderBy(asc(fundingSourceEvents.seq));
}

export async function updateSource(
  db: DrizzleDb,
  orgId: string,
  id: string,
  patch: Partial<typeof fundingSources.$inferInsert>,
  onlyFrom?: SourceStatus[],
): Promise<SourceRow | null> {
  const where = [eq(fundingSources.orgId, orgId), eq(fundingSources.id, id)];
  if (onlyFrom) where.push(inArray(fundingSources.status, onlyFrom));
  const [row] = await db.update(fundingSources).set({ ...patch, updatedAt: new Date() }).where(and(...where)).returning();
  return row ?? null;
}

/** Everything a wallet's money-out approval sets, cleared: never asked, or stopped. */
const MONEY_OUT_OFF = { canWithdraw: false, withdrawFrom: null, withdrawRequestedBy: null, withdrawRequestedAt: null, approvedBy: null, approvedAt: null } as const;

/** Where money out stood when a decision was made: a change since then drops the decision. */
const askedBy = (userId: string | null) => (userId === null ? isNull(fundingSources.withdrawRequestedBy) : eq(fundingSources.withdrawRequestedBy, userId));

const provenWallet = (orgId: string, id: string) => and(eq(fundingSources.orgId, orgId), eq(fundingSources.id, id), eq(fundingSources.kind, 'wallet'), eq(fundingSources.status, 'verified'));

/** An owner asks for money out to a proven wallet. Null when it changed since `previous` was read. */
export async function askMoneyOut(db: DrizzleDb, input: { orgId: string; id: string; userId: string; previous: string | null; now: Date }): Promise<SourceRow | null> {
  const [row] = await db
    .update(fundingSources)
    .set({ withdrawRequestedBy: input.userId, withdrawRequestedAt: input.now, updatedAt: input.now })
    .where(and(provenWallet(input.orgId, input.id), eq(fundingSources.canWithdraw, false), askedBy(input.previous)))
    .returning();
  return row ?? null;
}

/** A Sui wallet just saved with a passkey: that owner also asks for money out to it. It is approved only after the wallet is proven. */
export async function askMoneyOutAtAdd(db: DrizzleDb, input: { orgId: string; id: string; userId: string; now: Date }): Promise<SourceRow | null> {
  const [row] = await db
    .update(fundingSources)
    .set({ withdrawRequestedBy: input.userId, withdrawRequestedAt: input.now, updatedAt: input.now })
    .where(and(eq(fundingSources.orgId, input.orgId), eq(fundingSources.id, input.id), eq(fundingSources.kind, 'wallet'), eq(fundingSources.status, 'pending'), isNull(fundingSources.withdrawRequestedBy)))
    .returning();
  return row ?? null;
}

/** Money out to a proven wallet is approved, and starts at `from`. Null when it changed since it was read. */
export async function approveMoneyOut(db: DrizzleDb, input: { orgId: string; id: string; userId: string; requestedBy: string; previous: string | null; from: Date; now: Date }): Promise<SourceRow | null> {
  const [row] = await db
    .update(fundingSources)
    .set({ canWithdraw: true, withdrawFrom: input.from, withdrawRequestedBy: input.requestedBy, withdrawRequestedAt: sql`coalesce(${fundingSources.withdrawRequestedAt}, ${input.now})`, approvedBy: input.userId, approvedAt: input.now, updatedAt: input.now })
    .where(and(provenWallet(input.orgId, input.id), eq(fundingSources.canWithdraw, false), askedBy(input.previous)))
    .returning();
  return row ?? null;
}

/** Stop money out to a wallet, asked for or approved. Null when there was nothing to stop. */
export async function stopMoneyOut(db: DrizzleDb, input: { orgId: string; id: string; now: Date }): Promise<SourceRow | null> {
  const [row] = await db
    .update(fundingSources)
    .set({ ...MONEY_OUT_OFF, updatedAt: input.now })
    .where(and(eq(fundingSources.orgId, input.orgId), eq(fundingSources.id, input.id), eq(fundingSources.kind, 'wallet'), or(eq(fundingSources.canWithdraw, true), sql`${fundingSources.withdrawRequestedBy} is not null`)))
    .returning();
  return row ?? null;
}

/** Remove a source: at once, and money out to it with it. */
export async function revokeSource(db: DrizzleDb, input: { orgId: string; id: string; now: Date }): Promise<SourceRow | null> {
  const [row] = await db
    .update(fundingSources)
    .set({ ...MONEY_OUT_OFF, status: 'revoked', revokedAt: input.now, updatedAt: input.now })
    .where(and(eq(fundingSources.orgId, input.orgId), eq(fundingSources.id, input.id), inArray(fundingSources.status, ['pending', 'verified'])))
    .returning();
  return row ?? null;
}

/** Record a source's first-use check, once: a second call changes nothing. */
export async function recordFirstUse(
  db: DrizzleDb,
  orgId: string,
  id: string,
  input: { result: 'passed' | 'failed'; detail: string; at: Date; promote: boolean },
): Promise<SourceRow | null> {
  const [row] = await db
    .update(fundingSources)
    .set({
      firstUseAt: input.at,
      firstUseResult: input.result,
      firstUseDetail: input.detail,
      ...(input.promote ? { status: 'verified', method: 'first_use', verifiedAt: input.at } : {}),
      updatedAt: input.at,
    })
    .where(and(eq(fundingSources.orgId, orgId), eq(fundingSources.id, id), isNull(fundingSources.firstUseAt)))
    .returning();
  return row ?? (await getSource(db, orgId, id));
}

// ─── Wallet-ownership challenges ────────────────────────────────────────────

export async function insertChallenge(db: DrizzleDb, row: typeof fundingSourceChallenges.$inferInsert): Promise<ChallengeRow> {
  const [inserted] = await db.insert(fundingSourceChallenges).values(row).returning();
  return inserted;
}

/** Spend a challenge: true for exactly one caller, and only while it is unexpired. */
export async function useChallenge(db: DrizzleDb, input: { orgId: string; id: string; sourceId: string; now: Date }): Promise<ChallengeRow | null> {
  const [row] = await db
    .update(fundingSourceChallenges)
    .set({ usedAt: input.now })
    .where(
      and(
        eq(fundingSourceChallenges.orgId, input.orgId),
        eq(fundingSourceChallenges.id, input.id),
        eq(fundingSourceChallenges.sourceId, input.sourceId),
        isNull(fundingSourceChallenges.usedAt),
        sql`${fundingSourceChallenges.expiresAt} > ${input.now}`,
      ),
    )
    .returning();
  return row ?? null;
}

// ─── Intents ────────────────────────────────────────────────────────────────

export async function intentByClientKey(db: DrizzleDb, orgId: string, clientKey: string): Promise<IntentRow | null> {
  const [row] = await db.select().from(fundingIntents).where(and(eq(fundingIntents.orgId, orgId), eq(fundingIntents.clientKey, clientKey))).limit(1);
  return row ?? null;
}

/** Insert an intent once per client key; the existing one when the key was used. */
export async function insertIntent(db: DrizzleDb, row: typeof fundingIntents.$inferInsert): Promise<{ row: IntentRow; created: boolean }> {
  const [inserted] = await db.insert(fundingIntents).values(row).onConflictDoNothing().returning();
  if (inserted) return { row: inserted, created: true };
  const existing = await intentByClientKey(db, row.orgId, row.clientKey);
  if (!existing) throw new Error('the top-up could not be stored');
  return { row: existing, created: false };
}

export async function getIntent(db: DrizzleDb, orgId: string, id: string): Promise<IntentRow | null> {
  const [row] = await db.select().from(fundingIntents).where(and(eq(fundingIntents.orgId, orgId), eq(fundingIntents.id, id))).limit(1);
  return row ?? null;
}

export async function listIntents(db: DrizzleDb, orgId: string, limit = 50): Promise<IntentRow[]> {
  return db.select().from(fundingIntents).where(eq(fundingIntents.orgId, orgId)).orderBy(desc(fundingIntents.createdAt)).limit(limit);
}

/** A partner webhook names an intent id; this is the one lookup that returns another org's row, for its org to be acted within. */
export async function intentForWebhook(db: DrizzleDb, id: string): Promise<IntentRow | null> {
  const [row] = await db.select().from(fundingIntents).where(eq(fundingIntents.id, id)).limit(1);
  return row ?? null;
}

/**
 * Move an intent to `to` only from the statuses that may precede it, so a
 * late or replayed event cannot move it backwards.
 */
export async function advanceIntent(
  db: DrizzleDb,
  input: { orgId: string; id: string; from: IntentStatus[]; to: IntentStatus; patch?: Partial<typeof fundingIntents.$inferInsert>; now: Date },
): Promise<IntentRow | null> {
  if (input.from.length === 0) return null;
  const [row] = await db
    .update(fundingIntents)
    .set({ ...(input.patch ?? {}), status: input.to, updatedAt: input.now })
    .where(and(eq(fundingIntents.orgId, input.orgId), eq(fundingIntents.id, input.id), inArray(fundingIntents.status, input.from)))
    .returning();
  return row ?? null;
}

export async function patchIntent(db: DrizzleDb, orgId: string, id: string, patch: Partial<typeof fundingIntents.$inferInsert>): Promise<IntentRow | null> {
  const [row] = await db.update(fundingIntents).set({ ...patch, updatedAt: new Date() }).where(and(eq(fundingIntents.orgId, orgId), eq(fundingIntents.id, id))).returning();
  return row ?? null;
}

// ─── Deposits ───────────────────────────────────────────────────────────────

export type NewDeposit = {
  id: string;
  orgId: string;
  walletAddress: string;
  suiDigest: string;
  coinType: string;
  asset: ArrivalAsset;
  amountMinor: bigint;
  channel: FundingChannel;
  intentId: string | null;
  sourceId: string | null;
  sender: string | null;
  originChain: string | null;
  originAddress: string | null;
  status: DepositStatus;
  holdReasons: HoldReason[];
  screening: KytScreening;
  firstUse: boolean;
  arrivedAt: Date | null;
  /** arrival, or the remainder of a mixed CCTP transaction. */
  part: 'arrival' | 'remainder';
};

/** Record a deposit once per (digest, wallet, coin type, part); the existing row on a repeat. */
export async function insertDeposit(db: DrizzleDb, row: NewDeposit): Promise<{ row: DepositRow; created: boolean }> {
  const [inserted] = await db.insert(walletDeposits).values(row).onConflictDoNothing().returning();
  if (inserted) return { row: inserted, created: true };
  const [existing] = await db
    .select()
    .from(walletDeposits)
    .where(and(eq(walletDeposits.suiDigest, row.suiDigest), eq(walletDeposits.walletAddress, row.walletAddress), eq(walletDeposits.coinType, row.coinType), eq(walletDeposits.part, row.part)))
    .limit(1);
  if (!existing) throw new Error('the deposit could not be stored');
  if (existing.orgId !== row.orgId) throw new Error('that deposit belongs to another business');
  return { row: existing, created: false };
}

export async function getDeposit(db: DrizzleDb, orgId: string, id: string): Promise<DepositRow | null> {
  const [row] = await db.select().from(walletDeposits).where(and(eq(walletDeposits.orgId, orgId), eq(walletDeposits.id, id))).limit(1);
  return row ?? null;
}

export async function listDeposits(db: DrizzleDb, orgId: string, limit = 100): Promise<DepositRow[]> {
  return db.select().from(walletDeposits).where(eq(walletDeposits.orgId, orgId)).orderBy(desc(walletDeposits.createdAt)).limit(limit);
}

export async function heldDepositsFromSource(db: DrizzleDb, orgId: string, sourceId: string): Promise<DepositRow[]> {
  return db.select().from(walletDeposits).where(and(eq(walletDeposits.orgId, orgId), eq(walletDeposits.sourceId, sourceId), eq(walletDeposits.status, 'held')));
}

/**
 * Held deposits a wallet that was just proven may have sent: attributed to
 * it, or carrying its address (money that came before it was saved, or while
 * an earlier row for it was removed). Each is decided again on its own facts,
 * so one too many here clears nothing.
 */
export async function heldDepositsFromWallet(db: DrizzleDb, orgId: string, source: { id: string; address: string }): Promise<DepositRow[]> {
  return db
    .select()
    .from(walletDeposits)
    .where(and(eq(walletDeposits.orgId, orgId), eq(walletDeposits.status, 'held'), or(eq(walletDeposits.sourceId, source.id), sql`lower(${walletDeposits.originAddress}) = lower(${source.address})`)))
    .orderBy(asc(walletDeposits.createdAt))
    .limit(200);
}

/** One return per deposit: its signing request's dedupe key. */
export const depositReturnKey = (depositId: string): string => `return:${depositId}`;

/** A held deposit the owners sent back: the transaction that did it, once. Read from the chain by the signing layer, so it is written whatever the deposit became meanwhile. */
export async function markDepositReturned(db: DrizzleDb, input: { orgId: string; id: string; digest: string; now: Date }): Promise<DepositRow | null> {
  const [row] = await db
    .update(walletDeposits)
    .set({ status: 'returned', returnedDigest: input.digest, returnedAt: input.now, updatedAt: input.now })
    .where(and(eq(walletDeposits.orgId, input.orgId), eq(walletDeposits.id, input.id), sql`${walletDeposits.status} <> 'returned'`))
    .returning();
  return row ?? null;
}

export async function moveDeposit(
  db: DrizzleDb,
  input: {
    orgId: string; id: string; from: DepositStatus[]; to: DepositStatus; holdReasons: HoldReason[]; screening: KytScreening; sourceId: string | null; now: Date;
    /** Whose money it was read as. If the payer was confirmed meanwhile, this answer is about someone else and is dropped. */
    readAs: Pick<DepositRow, 'originChain' | 'originAddress'>;
    /** Only while it carries exactly these holds: a person's decision is about what they saw. */
    whileHeldFor?: HoldReason[];
  },
): Promise<DepositRow | null> {
  const [row] = await db
    .update(walletDeposits)
    .set({ status: input.to, holdReasons: input.holdReasons, screening: input.screening, sourceId: input.sourceId, updatedAt: input.now })
    .where(and(
      eq(walletDeposits.orgId, input.orgId),
      eq(walletDeposits.id, input.id),
      inArray(walletDeposits.status, input.from),
      input.readAs.originChain === null ? isNull(walletDeposits.originChain) : eq(walletDeposits.originChain, input.readAs.originChain),
      input.readAs.originAddress === null ? isNull(walletDeposits.originAddress) : eq(walletDeposits.originAddress, input.readAs.originAddress),
      input.whileHeldFor ? sql`${walletDeposits.holdReasons} = ${JSON.stringify(input.whileHeldFor)}::jsonb` : undefined,
      // The owners are sending it back: until that is over it is not released, or the same money could be spent twice.
      input.to === 'cleared' ? sql`not exists (select 1 from ${walletSigningRequests} r where r.org_id = ${input.orgId} and r.purpose = 'deposit_return' and r.dedupe_key = ${depositReturnKey(input.id)} and (r.status in ('submitting', 'unknown') or (r.status = 'collecting' and r.expires_at > ${input.now.toISOString()}::timestamptz)))` : undefined,
    ))
    .returning();
  return row ?? null;
}

/** A held deposit re-read with a partner's verified facts (who paid, for which top-up). Held rows only. */
export async function reattributeDeposit(
  db: DrizzleDb,
  input: { orgId: string; id: string; channel: FundingChannel; intentId: string; sourceId: string | null; status: DepositStatus; holdReasons: HoldReason[]; screening: KytScreening; firstUse: boolean; now: Date },
): Promise<DepositRow | null> {
  const [row] = await db
    .update(walletDeposits)
    .set({ channel: input.channel, intentId: input.intentId, sourceId: input.sourceId, status: input.status, holdReasons: input.holdReasons, screening: input.screening, firstUse: input.firstUse, updatedAt: input.now })
    .where(and(eq(walletDeposits.orgId, input.orgId), eq(walletDeposits.id, input.id), eq(walletDeposits.status, 'held')))
    .returning();
  return row ?? null;
}

/**
 * A held route delivery whose payer on the origin chain is now confirmed:
 * the origin, the source and the decision are rewritten together. Only while
 * it is held and still carries the Sui sender it was first read with.
 */
export async function confirmDepositOrigin(
  db: DrizzleDb,
  input: { orgId: string; id: string; intentId: string; sourceId: string | null; originChain: string; originAddress: string; status: DepositStatus; holdReasons: HoldReason[]; screening: KytScreening; firstUse: boolean; now: Date },
): Promise<DepositRow | null> {
  const [row] = await db
    .update(walletDeposits)
    .set({ channel: 'swap', intentId: input.intentId, sourceId: input.sourceId, originChain: input.originChain, originAddress: input.originAddress, status: input.status, holdReasons: input.holdReasons, screening: input.screening, firstUse: input.firstUse, updatedAt: input.now })
    .where(and(eq(walletDeposits.orgId, input.orgId), eq(walletDeposits.id, input.id), eq(walletDeposits.status, 'held'), eq(walletDeposits.originChain, 'SUI')))
    .returning();
  return row ?? null;
}

/** Name the top-up a deposit recorded without one was for. Only while it names none. */
export async function attachDepositIntent(db: DrizzleDb, input: { orgId: string; id: string; intentId: string; now: Date }): Promise<DepositRow | null> {
  const [row] = await db
    .update(walletDeposits)
    .set({ intentId: input.intentId, updatedAt: input.now })
    .where(and(eq(walletDeposits.orgId, input.orgId), eq(walletDeposits.id, input.id), isNull(walletDeposits.intentId)))
    .returning();
  return row ?? null;
}

/**
 * USDC in held or blocked deposits of this business, at ANY of its wallets:
 * a rotation moves the old wallet's funds to the new one, and the holds go
 * with them. (A held deposit still sitting at an old address is counted
 * against the new wallet too, which only ever withholds more.)
 */
export async function heldUsdcMinor(db: DrizzleDb, input: { orgId: string; usdcType: string; walletAddress?: string }): Promise<bigint> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${walletDeposits.amountMinor}), 0)::text` })
    .from(walletDeposits)
    .where(
      and(
        eq(walletDeposits.orgId, input.orgId),
        eq(walletDeposits.coinType, input.usdcType),
        inArray(walletDeposits.status, ['held', 'blocked']),
      ),
    );
  return BigInt(row?.total ?? '0');
}

/** A top-up's USDC deposits so far, cleared and not (held or blocked). */
export async function intentUsdcTotals(db: DrizzleDb, input: { orgId: string; intentId: string; usdcType: string }): Promise<{ clearedMinor: bigint; heldMinor: bigint; count: number }> {
  const rows = await db
    .select({ status: walletDeposits.status, total: sql<string>`coalesce(sum(${walletDeposits.amountMinor}), 0)::text`, n: sql<number>`count(*)::int` })
    .from(walletDeposits)
    .where(and(eq(walletDeposits.orgId, input.orgId), eq(walletDeposits.intentId, input.intentId), eq(walletDeposits.coinType, input.usdcType)))
    .groupBy(walletDeposits.status);
  let clearedMinor = 0n;
  let heldMinor = 0n;
  let count = 0;
  for (const r of rows) {
    count += Number(r.n);
    if (r.status === 'cleared') clearedMinor += BigInt(r.total);
    else if (r.status !== 'returned') heldMinor += BigInt(r.total);
  }
  return { clearedMinor, heldMinor, count };
}

/** A top-up's USDC from Sui transactions other than this one, held or cleared (a blocked one counts for nothing). */
export async function intentUsdcFromOtherTransactions(db: DrizzleDb, input: { orgId: string; intentId: string; usdcType: string; suiDigest: string }): Promise<bigint> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${walletDeposits.amountMinor}), 0)::text` })
    .from(walletDeposits)
    .where(and(
      eq(walletDeposits.orgId, input.orgId),
      eq(walletDeposits.intentId, input.intentId),
      eq(walletDeposits.coinType, input.usdcType),
      inArray(walletDeposits.status, ['held', 'cleared']),
      sql`${walletDeposits.suiDigest} <> ${input.suiDigest}`,
    ));
  return BigInt(row?.total ?? '0');
}

/** Whether any deposit (of any coin) was recorded for this top-up. */
/** A top-up's deposits still held with the payer on the origin chain unconfirmed (they carry the route's Sui sender). */
export async function unconfirmedRouteDeposits(db: DrizzleDb, orgId: string, intentId: string): Promise<DepositRow[]> {
  return db.select().from(walletDeposits).where(and(eq(walletDeposits.orgId, orgId), eq(walletDeposits.intentId, intentId), eq(walletDeposits.status, 'held'), eq(walletDeposits.originChain, 'SUI')));
}

export async function intentHasDeposits(db: DrizzleDb, orgId: string, intentId: string): Promise<boolean> {
  const [row] = await db.select({ id: walletDeposits.id }).from(walletDeposits).where(and(eq(walletDeposits.orgId, orgId), eq(walletDeposits.intentId, intentId))).limit(1);
  return Boolean(row);
}

// ─── The scheduled re-check (lib/server/funding-recheck.ts) ─────────────────

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Holds that can end without a person. The others wait for one, however often they are looked at. */
const SELF_ENDING_HOLDS: readonly HoldReason[] = ['origin_unconfirmed', 'not_screened', 'source_unknown', 'source_unverified', 'source_removed'];

/** One business's rows in one run, so a wallet sent a thousand tiny deposits never keeps the others waiting. */
const CHECKS_PER_ORG = 20;
const CHECKS_PER_RUN = 200;

/** Due again: every run in its first hour, then every half hour for a day, every six hours for a month, and daily after that. */
function dueAgain(created: AnyColumn, looked: AnyColumn, now: Date) {
  const ago = (ms: number) => new Date(now.getTime() - ms);
  return or(
    lte(looked, ago(DAY)),
    and(gt(created, ago(30 * DAY)), lte(looked, ago(6 * HOUR))),
    and(gt(created, ago(DAY)), lte(looked, ago(30 * MINUTE))),
    and(gt(created, ago(HOUR)), lte(looked, ago(2 * MINUTE))),
  );
}

export type DueRow = { id: string; orgId: string; updatedAt: Date };

/** Held deposits, of every business, whose hold may have ended since anyone last looked. Longest unlooked-at first. */
export async function heldDepositsDueForStaff(db: DrizzleDb, input: { now: Date }): Promise<DueRow[]> {
  const t = walletDeposits;
  const ranked = db
    .select({ id: t.id, orgId: t.orgId, updatedAt: t.updatedAt, place: sql<number>`row_number() over (partition by ${t.orgId} order by ${t.updatedAt})`.as('place') })
    .from(t)
    .where(and(
      eq(t.status, 'held'),
      or(...SELF_ENDING_HOLDS.map((reason) => sql`${t.holdReasons} @> ${JSON.stringify([reason])}::jsonb`)),
      dueAgain(t.createdAt, t.updatedAt, input.now),
    ))
    .as('ranked');
  return db.select({ id: ranked.id, orgId: ranked.orgId, updatedAt: ranked.updatedAt }).from(ranked).where(lte(ranked.place, CHECKS_PER_ORG)).orderBy(asc(ranked.updatedAt)).limit(CHECKS_PER_RUN);
}

/**
 * Top-ups by this route, of every business, with an address that money may
 * still come to and nothing arrived. A cancelled one too: it can still be paid.
 * A top-up outlives its address by a day (openNearDeposit), and is then left.
 */
export async function routeIntentsDueForStaff(db: DrizzleDb, input: { provider: string; now: Date }): Promise<DueRow[]> {
  const t = fundingIntents;
  const ranked = db
    .select({ id: t.id, orgId: t.orgId, updatedAt: t.updatedAt, place: sql<number>`row_number() over (partition by ${t.orgId} order by ${t.updatedAt})`.as('place') })
    .from(t)
    .where(and(
      eq(t.provider, input.provider),
      inArray(t.status, ['awaiting_funds', 'cancelled']),
      sql`${t.instructions} -> 'deposit' ->> 'address' is not null`,
      gt(t.expiresAt, input.now),
      dueAgain(t.createdAt, t.updatedAt, input.now),
    ))
    .as('ranked');
  return db.select({ id: ranked.id, orgId: ranked.orgId, updatedAt: ranked.updatedAt }).from(ranked).where(lte(ranked.place, CHECKS_PER_ORG)).orderBy(asc(ranked.updatedAt)).limit(CHECKS_PER_RUN);
}

/** Just after the time a row was read with: the database keeps microseconds, a Date does not. */
const justAfter = (at: Date) => new Date(at.getTime() + 1);

/** Take a held deposit for this run. False when another run, or the button, got to it first. */
export async function claimDepositCheck(db: DrizzleDb, row: DueRow, now: Date): Promise<boolean> {
  const taken = await db
    .update(walletDeposits)
    .set({ updatedAt: now })
    .where(and(eq(walletDeposits.orgId, row.orgId), eq(walletDeposits.id, row.id), eq(walletDeposits.status, 'held'), lt(walletDeposits.updatedAt, justAfter(row.updatedAt))))
    .returning({ id: walletDeposits.id });
  return taken.length > 0;
}

/** Take a top-up for this run, the same way. */
export async function claimIntentCheck(db: DrizzleDb, row: DueRow, now: Date): Promise<boolean> {
  const taken = await db
    .update(fundingIntents)
    .set({ updatedAt: now })
    .where(and(eq(fundingIntents.orgId, row.orgId), eq(fundingIntents.id, row.id), inArray(fundingIntents.status, ['awaiting_funds', 'cancelled']), lt(fundingIntents.updatedAt, justAfter(row.updatedAt))))
    .returning({ id: fundingIntents.id });
  return taken.length > 0;
}

// ─── The deposit watcher's place in each wallet's history ──────────────────

export type SyncRow = typeof walletDepositSync.$inferSelect;

/** The watcher's row for this wallet, made at the start of its history when there is none. */
export async function syncRow(db: DrizzleDb, input: { orgId: string; walletAddress: string; usdcType: string }): Promise<SyncRow> {
  await db.insert(walletDepositSync).values({ orgId: input.orgId, walletAddress: input.walletAddress, usdcType: input.usdcType }).onConflictDoNothing();
  const [row] = await db.select().from(walletDepositSync).where(and(eq(walletDepositSync.orgId, input.orgId), eq(walletDepositSync.walletAddress, input.walletAddress))).limit(1);
  if (!row) throw new Error('the deposit watcher could not be stored');
  return row;
}

/**
 * Move the watcher past one page: only from the cursor it read, so two
 * watchers running at once count each transaction once (the loser re-reads).
 */
export async function advanceSync(
  db: DrizzleDb,
  input: { orgId: string; walletAddress: string; fromCursor: string | null; toCursor: string | null; netDeltaMinor: bigint; txs: number; now: Date },
): Promise<boolean> {
  const where = [eq(walletDepositSync.orgId, input.orgId), eq(walletDepositSync.walletAddress, input.walletAddress)];
  where.push(input.fromCursor === null ? isNull(walletDepositSync.cursor) : eq(walletDepositSync.cursor, input.fromCursor));
  const rows = await db
    .update(walletDepositSync)
    .set({
      cursor: input.toCursor,
      netUsdcMinor: sql`${walletDepositSync.netUsdcMinor} + ${input.netDeltaMinor.toString()}::bigint`,
      txCount: sql`${walletDepositSync.txCount} + ${input.txs}`,
      syncedAt: input.now,
      updatedAt: input.now,
    })
    .where(and(...where))
    .returning({ cursor: walletDepositSync.cursor });
  return rows.length > 0;
}

export async function touchSync(db: DrizzleDb, input: { orgId: string; walletAddress: string; now: Date }): Promise<void> {
  await db.update(walletDepositSync).set({ syncedAt: input.now, updatedAt: input.now }).where(and(eq(walletDepositSync.orgId, input.orgId), eq(walletDepositSync.walletAddress, input.walletAddress)));
}

// ─── Partner webhooks, once each ────────────────────────────────────────────

export async function providerEventSeen(db: DrizzleDb, provider: string, eventId: string): Promise<boolean> {
  const [row] = await db.select({ id: fundingProviderEvents.eventId }).from(fundingProviderEvents).where(and(eq(fundingProviderEvents.provider, provider), eq(fundingProviderEvents.eventId, eventId))).limit(1);
  return Boolean(row);
}

export async function recordProviderEvent(db: DrizzleDb, row: typeof fundingProviderEvents.$inferInsert): Promise<boolean> {
  const inserted = await db.insert(fundingProviderEvents).values(row).onConflictDoNothing().returning({ id: fundingProviderEvents.eventId });
  return inserted.length > 0;
}

// ─── The receiving account (0089) ───────────────────────────────────────────

export async function getReceivingAccount(db: DrizzleDb, orgId: string): Promise<ReceivingAccountRow | null> {
  const [row] = await db.select().from(receivingAccounts).where(eq(receivingAccounts.orgId, orgId)).limit(1);
  return row ?? null;
}

/**
 * Store the business's receiving account, once. Opening it again with the
 * same passkey only refreshes the addresses; a row for another account is
 * never overwritten.
 */
export async function saveReceivingAccount(db: DrizzleDb, row: typeof receivingAccounts.$inferInsert, now: Date): Promise<ReceivingAccountRow> {
  const [inserted] = await db.insert(receivingAccounts).values(row).onConflictDoNothing().returning();
  if (inserted) return inserted;
  const [updated] = await db
    .update(receivingAccounts)
    .set({ addresses: row.addresses, updatedAt: now })
    .where(and(eq(receivingAccounts.orgId, row.orgId), eq(receivingAccounts.accountId, row.accountId)))
    .returning();
  if (!updated) throw new Error('the receiving account could not be stored');
  return updated;
}

/** Every key Splash has a record of for this account, oldest first, removed ones included. */
export async function listReceivingKeys(db: DrizzleDb, orgId: string, accountId: string): Promise<ReceivingKeyRow[]> {
  return db.select().from(receivingAccountKeys)
    .where(and(eq(receivingAccountKeys.orgId, orgId), eq(receivingAccountKeys.accountId, accountId)))
    .orderBy(asc(receivingAccountKeys.createdAt), asc(receivingAccountKeys.id));
}

/** Insert a key record, once: the same key on the same account is never recorded twice. */
export async function insertReceivingKey(db: DrizzleDb, row: typeof receivingAccountKeys.$inferInsert): Promise<ReceivingKeyRow | null> {
  const [inserted] = await db.insert(receivingAccountKeys).values(row).onConflictDoNothing().returning();
  return inserted ?? null;
}

/**
 * Change a key record, only if it is still in the state the caller read
 * (status, and whether a change was pending). Two owners acting at once do
 * not both win.
 */
export async function patchReceivingKey(
  db: DrizzleDb,
  orgId: string,
  id: string,
  expect: { status: string; /** The change read: its preparedAt, or null for none. */ preparedAt?: string | null; /** No change sent. */ unsent?: true },
  patch: Partial<typeof receivingAccountKeys.$inferInsert>,
  now: Date,
): Promise<ReceivingKeyRow | null> {
  const conditions = [eq(receivingAccountKeys.orgId, orgId), eq(receivingAccountKeys.id, id), eq(receivingAccountKeys.status, expect.status)];
  if (expect.preparedAt === null) conditions.push(sql`(${receivingAccountKeys.change} IS NULL OR ${receivingAccountKeys.change} = 'null'::jsonb OR ${receivingAccountKeys.change}->>'preparedAt' IS NULL)`);
  else if (typeof expect.preparedAt === 'string') conditions.push(sql`${receivingAccountKeys.change}->>'preparedAt' = ${expect.preparedAt}`);
  if (expect.unsent) conditions.push(sql`(${receivingAccountKeys.change} IS NULL OR ${receivingAccountKeys.change}->>'sentAt' IS NULL)`);
  const [row] = await db.update(receivingAccountKeys)
    .set({ ...patch, updatedAt: now })
    .where(and(...conditions))
    .returning();
  return row ?? null;
}

/**
 * Hold the account's one key change for this key until `until`. Taken only
 * when free, already this key's, or past its time. False: another change is
 * in flight.
 */
export async function claimKeyChange(db: DrizzleDb, orgId: string, keyId: string, until: Date, now: Date): Promise<boolean> {
  const rows = await db.update(receivingAccounts)
    .set({ keyChangeKeyId: keyId, keyChangeUntil: until, updatedAt: now })
    .where(and(eq(receivingAccounts.orgId, orgId), sql`(${receivingAccounts.keyChangeKeyId} IS NULL OR ${receivingAccounts.keyChangeKeyId} = ${keyId} OR ${receivingAccounts.keyChangeUntil} < ${now.toISOString()})`))
    .returning({ id: receivingAccounts.id });
  return rows.length > 0;
}

/** Let go of the account's key change, if this key holds it. */
export async function releaseKeyChange(db: DrizzleDb, orgId: string, keyId: string, now: Date): Promise<void> {
  await db.update(receivingAccounts)
    .set({ keyChangeKeyId: null, keyChangeUntil: null, updatedAt: now })
    .where(and(eq(receivingAccounts.orgId, orgId), eq(receivingAccounts.keyChangeKeyId, keyId)));
}

/** Save a move on an intent only if none was saved: the first message stands. */
export async function saveMoveOnce(db: DrizzleDb, orgId: string, id: string, patch: Partial<typeof fundingIntents.$inferInsert>): Promise<IntentRow | null> {
  const [row] = await db.update(fundingIntents).set({ ...patch, updatedAt: new Date() })
    .where(and(eq(fundingIntents.orgId, orgId), eq(fundingIntents.id, id), sql`(${fundingIntents.instructions} IS NULL OR ${fundingIntents.instructions}->'move' IS NULL)`))
    .returning();
  return row ?? null;
}

/**
 * The people behind these keys: name, title, whether they are an owner of
 * this business now (role admin), and whether the passkey behind the key is
 * still their working one (not revoked).
 */
export async function receivingKeyPeople(db: DrizzleDb, orgId: string, userIds: string[], credentialIds: string[]) {
  const people = userIds.length === 0 ? [] : await db
    .select({ id: users.id, name: users.name, role: memberships.role, title: memberships.title })
    .from(users)
    .leftJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.orgId, orgId)))
    .where(inArray(users.id, userIds));
  const credentials = credentialIds.length === 0 ? [] : await db
    .select({ id: passkeyCredentials.id, revokedAt: passkeyCredentials.revokedAt })
    .from(passkeyCredentials)
    .where(inArray(passkeyCredentials.id, credentialIds));
  return {
    people: new Map(people.map((p) => [p.id, { name: p.name, title: p.title, owner: p.role === 'admin', member: p.role !== null }])),
    revoked: new Set(credentials.filter((c) => c.revokedAt !== null).map((c) => c.id)),
  };
}

/** This business's owners now, by user id. */
export async function businessOwnerIds(db: DrizzleDb, orgId: string): Promise<string[]> {
  const rows = await db.select({ userId: memberships.userId }).from(memberships).where(and(eq(memberships.orgId, orgId), eq(memberships.role, 'admin'))).orderBy(asc(memberships.userId));
  return rows.map((r) => r.userId);
}

/** Is this person an owner of this business now? */
export async function isBusinessOwner(db: DrizzleDb, orgId: string, userId: string): Promise<boolean> {
  const [row] = await db.select({ role: memberships.role }).from(memberships)
    .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId))).limit(1);
  return row?.role === 'admin';
}

/**
 * This business's moves that name any of these origin transactions and still
 * hold them. A move lets go of its transactions only if it ended without ever
 * being sent to the route, or the route returned the coin. One that was sent
 * keeps them for good: the coin has left the receiving account, and naming
 * the same transaction again would put its sender's name on other money.
 */
export async function liveIntentsNamingArrival(db: DrizzleDb, orgId: string, txIds: string[]): Promise<IntentRow[]> {
  if (txIds.length === 0) return [];
  const list = sql.join(txIds.map((t) => sql`${t}`), sql`, `);
  const rows = await db
    .select()
    .from(fundingIntents)
    .where(and(eq(fundingIntents.orgId, orgId), sql`(${fundingIntents.quote} -> 'detail' -> 'originTxIds') ?| ARRAY[${list}]::text[]`));
  return rows.filter((r) => !originClaimReleased(r));
}

/**
 * Whether a top-up or move has let go of the origin transactions it named:
 * only one that ended without ever being sent to the route, or whose coin
 * the route returned. One that was sent, or a top-up the route delivered,
 * keeps them for good.
 */
export function originClaimReleased(row: IntentRow): boolean {
  const ended = row.status === 'failed' || row.status === 'expired' || row.status === 'cancelled';
  if (!ended) return false;
  const move = ((row.instructions as { move?: { sentAt?: string | null; approvedAt?: string | null; refunded?: boolean } } | null)?.move ?? null);
  const sent = Boolean(move?.sentAt || move?.approvedAt);
  return !(sent && move?.refunded !== true);
}

// ─── One origin transfer counts once (0097) ───────────────────────────────

export type OriginTransferClaim = { ok: true } | { ok: false; heldBy: { orgId: string; intentId: string } };

class OriginTransferTaken extends Error {
  readonly heldBy: { orgId: string; intentId: string };
  constructor(heldBy: { orgId: string; intentId: string }) {
    super('that origin transfer already counts for another top-up');
    this.heldBy = heldBy;
  }
}

/**
 * Claim each transfer on the origin chain (chain, transaction hash, log
 * index) for this top-up or move, all or none, in one database transaction.
 * The primary key makes it hold under a race. Claiming again for the same
 * top-up is a no-op. A transfer another top-up or move holds is refused,
 * whichever business it is, unless that one has let go of it
 * (originClaimReleased), when it passes to this one.
 */
export async function claimOriginTransfers(
  db: DrizzleDb,
  input: { orgId: string; intentId: string; chain: string; transfers: Array<{ txHash: string; logIndex: number }>; now: Date },
): Promise<OriginTransferClaim> {
  const seen = new Set<string>();
  const keys = input.transfers.filter((t) => {
    const k = `${t.txHash}#${t.logIndex}`;
    if (seen.has(k) || !t.txHash || !Number.isInteger(t.logIndex)) return false;
    seen.add(k);
    return true;
  });
  if (keys.length === 0) return { ok: true };
  try {
    await db.transaction(async (tx) => {
      for (const k of keys) {
        const at = and(eq(fundingOriginTransfers.chain, input.chain), eq(fundingOriginTransfers.txHash, k.txHash), eq(fundingOriginTransfers.logIndex, k.logIndex));
        const [inserted] = await tx.insert(fundingOriginTransfers)
          .values({ chain: input.chain, txHash: k.txHash, logIndex: k.logIndex, orgId: input.orgId, intentId: input.intentId, claimedAt: input.now })
          .onConflictDoNothing()
          .returning();
        if (inserted) continue;
        const [held] = await tx.select().from(fundingOriginTransfers).where(at).limit(1);
        if (!held) throw new Error('the origin transfer could not be stored');
        if (held.intentId === input.intentId && held.orgId === input.orgId) continue;
        const [holder] = await tx.select().from(fundingIntents).where(eq(fundingIntents.id, held.intentId)).limit(1);
        if (holder && originClaimReleased(holder)) {
          const [moved] = await tx.update(fundingOriginTransfers)
            .set({ orgId: input.orgId, intentId: input.intentId, claimedAt: input.now })
            .where(and(at, eq(fundingOriginTransfers.intentId, held.intentId)))
            .returning();
          if (moved) continue;
        }
        throw new OriginTransferTaken({ orgId: held.orgId, intentId: held.intentId });
      }
    });
  } catch (error) {
    if (error instanceof OriginTransferTaken) return { ok: false, heldBy: error.heldBy };
    throw error;
  }
  return { ok: true };
}

/** The origin transfers this top-up or move holds. */
export async function originTransfersOf(db: DrizzleDb, orgId: string, intentId: string) {
  return db.select().from(fundingOriginTransfers).where(and(eq(fundingOriginTransfers.orgId, orgId), eq(fundingOriginTransfers.intentId, intentId))).orderBy(asc(fundingOriginTransfers.txHash), asc(fundingOriginTransfers.logIndex));
}
