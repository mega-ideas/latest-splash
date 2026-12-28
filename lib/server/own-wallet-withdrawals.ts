/**
 * Withdraw to a wallet the business saved (0106). USDC on Sui, to a saved Sui
 * wallet, and to nothing else: the request names the saved wallet by its id,
 * never an address.
 *
 *   quote    the amount, the network fee (Splashz pays it), and what the
 *            wallet can send now. Nothing is made.
 *   create   once per client key. The owners are asked to sign.
 *   sign     before EVERY signature the server asks again: is the wallet still
 *            saved, proven and past its 24 hours, is it the same address the
 *            bytes pay, is screening clear, is it within the limits, is the
 *            money not on hold, and was it not sent already.
 *
 * Where a withdrawal stands is read from its signing request, never copied, so
 * the two cannot disagree. The key of that request is `own:<withdrawal id>`:
 * two open requests for one withdrawal cannot exist, and one that was sent
 * stops every other.
 */
import { randomUUID } from 'node:crypto';

import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { normalizeSuiAddress } from '@mysten/sui/utils';

import { fundingSources, ownWalletWithdrawals, walletSigningRequests } from '../db/schema.ts';
import { formatUsdc } from '../fees/copy.ts';
import { moneyOutState, OWN_WITHDRAWAL_MIN_MINOR } from '../funding/saved-wallets.ts';
import { validClientKey } from '../funding/wallet-funding.ts';
import { formatLimit } from '../limits/rules.ts';
import { currentWalletMembers, fundsOnHold, requestTransferOut } from './business-wallet.ts';
import { savedWalletProblem } from './saved-wallet-lookup.ts';
import { inTransaction } from './team-admin.ts';
import { alreadySent, asSignRefusal, companyProblem, fromCurrentWallet, refuseOut, screenedClear, screenNow, sentBy, type OutRefusal, type SignRefusal, type TransferOutDeps } from './transfer-out-checks.ts';
import * as store from './wallet-funding-store.ts';
import { readRequestForSigner, settleInFlightRequest, type RequestView } from './wallet-signing.ts';
import { signingRequestFor, type DrizzleDb, type StoredRequest } from './wallet-signing-store.ts';

type Row = typeof ownWalletWithdrawals.$inferSelect;

export const ownWithdrawalKey = (withdrawalId: string): string => `own:${withdrawalId}`;

/** How long a withdrawal that has no signing request yet still takes up room in the limits: the time it takes to make one. */
const MAKING_MS = 30_000;

const amountOf = (value: unknown): bigint | null => (typeof value === 'string' && /^\d{1,18}$/.test(value) ? BigInt(value) : null);
const when = (d: Date): string => `${d.toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} UTC`;

// ─── The checks ─────────────────────────────────────────────────────────────

/** Why this saved wallet cannot be sent money now, or null. Read fresh every time. */
function destinationProblem(source: store.SourceRow | null, now: Date): OutRefusal | null {
  if (!source || source.kind !== 'wallet' || !source.address) return refuseOut(404, 'not_found', 'No such saved wallet.');
  const problem = savedWalletProblem(source);
  if (problem) return refuseOut(409, problem.code, problem.code === 'saved_wallet_required' ? 'That wallet was removed from your saved wallets, so nothing can be sent to it.' : problem.error);
  switch (moneyOutState(source, now)) {
    case 'ready':
      return null;
    case 'waiting':
      return refuseOut(409, 'wallet_waiting', `Money can be sent to this wallet from ${when(source.withdrawFrom as Date)}. New wallets wait 24 hours, so every owner can stop one they do not know.`, { from: source.withdrawFrom?.toISOString() ?? null });
    case 'not_here':
      return refuseOut(409, 'network_not_supported', 'Money can be sent out to a saved Sui wallet only.');
    default:
      return refuseOut(409, 'money_out_off', 'Money out is not turned on for this wallet. An owner turns it on under Saved wallets.');
  }
}

/** The business's own limits, over everything it sent to its saved wallets. `before` leaves out itself and whatever was asked for after it. */
async function limitProblem(deps: TransferOutDeps, db: DrizzleDb, amountMinor: bigint, before: Row | null): Promise<OutRefusal | null> {
  const limits = await deps.limits();
  if (amountMinor > limits.per_payment) return refuseOut(409, 'over_limit', `One withdrawal can be at most ${formatLimit('per_payment', limits.per_payment)}. Nothing was sent.`, { limit: 'per_payment' });
  const now = deps.now();
  const usedSince = async (from: Date): Promise<bigint> => {
    const [r] = await db
      .select({ total: sql<string>`coalesce(sum(${ownWalletWithdrawals.amountMinor}), 0)::text` })
      .from(ownWalletWithdrawals)
      .where(and(
        eq(ownWalletWithdrawals.orgId, deps.orgId),
        gte(ownWalletWithdrawals.createdAt, from),
        before ? sql`${ownWalletWithdrawals.id} <> ${before.id}` : undefined,
        sql`(exists (select 1 from ${walletSigningRequests} r where r.org_id = ${deps.orgId} and r.purpose = 'own_wallet_withdrawal' and r.dedupe_key = 'own:' || ${ownWalletWithdrawals.id}
              and (r.status in ('submitting', 'unknown', 'executed') or (r.status = 'collecting' and ${before ? sql`(${ownWalletWithdrawals.createdAt}, ${ownWalletWithdrawals.id}) < (${before.createdAt.toISOString()}::timestamptz, ${before.id})` : sql`true`})))
            or (${before ? sql`false` : sql`true`} and ${ownWalletWithdrawals.createdAt} > ${new Date(now.getTime() - MAKING_MS).toISOString()}::timestamptz))`,
      ));
    return BigInt(r?.total ?? '0');
  };
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  if ((await usedSince(day)) + amountMinor > limits.daily) return refuseOut(409, 'over_limit', `This would take today's withdrawals to your saved wallets above ${formatLimit('daily', limits.daily)}. Nothing was sent.`, { limit: 'daily' });
  if ((await usedSince(month)) + amountMinor > limits.monthly) return refuseOut(409, 'over_limit', `This would take this month's withdrawals to your saved wallets above ${formatLimit('monthly', limits.monthly)}. Nothing was sent.`, { limit: 'monthly' });
  return null;
}

function amountProblem(amountMinor: bigint | null): OutRefusal | null {
  if (amountMinor === null) return refuseOut(400, 'bad_amount', 'Enter an amount in USDC.');
  if (amountMinor < OWN_WITHDRAWAL_MIN_MINOR) return refuseOut(400, 'amount_too_small', `The least you can withdraw is ${formatUsdc(OWN_WITHDRAWAL_MIN_MINOR)} USDC.`);
  return null;
}

/** Money on hold is never sent. A server that cannot say what is on hold sends nothing. */
async function holdProblem(deps: TransferOutDeps, wallet: string, amountMinor: bigint): Promise<OutRefusal | null> {
  if (!deps.ctx.heldUsdc) return refuseOut(503, 'holds_unreadable', 'What is on hold could not be read, so nothing is sent yet. Try again shortly.');
  const problem = await fundsOnHold(deps.ctx, wallet, amountMinor);
  if (!problem) return null;
  if (problem.code === 'funds_on_hold') return refuseOut(409, 'funds_on_hold', 'Part of your USDC is held until where it came from is checked, so there is not enough to send this.');
  return refuseOut(problem.status, problem.code, 'Your balance and what is on hold could not be read, so nothing is sent yet. Try again shortly.');
}

// ─── What the screen shows ──────────────────────────────────────────────────

export type OwnWithdrawalStatus = 'awaiting_signatures' | 'sending' | 'sent' | 'failed' | 'cancelled' | 'not_made';

export function ownWithdrawalStatus(request: { status: string; expiresAt: Date } | null, now: Date): OwnWithdrawalStatus {
  if (!request) return 'not_made';
  if (request.status === 'executed') return 'sent';
  if (request.status === 'submitting' || request.status === 'unknown') return 'sending';
  if (request.status === 'collecting') return request.expiresAt.getTime() <= now.getTime() ? 'cancelled' : 'awaiting_signatures';
  return request.status === 'failed' ? 'failed' : 'cancelled';
}

export type OwnWithdrawalView = {
  id: string;
  sourceId: string;
  label: string;
  destination: string;
  amountMinor: string;
  status: OwnWithdrawalStatus;
  requestId: string | null;
  digest: string | null;
  createdAt: string;
};

function viewOf(row: Row, label: string, request: Pick<StoredRequest, 'id' | 'status' | 'expiresAt' | 'executedDigest'> | null, now: Date): OwnWithdrawalView {
  return {
    id: row.id,
    sourceId: row.sourceId,
    label,
    destination: row.destination,
    amountMinor: row.amountMinor.toString(),
    status: ownWithdrawalStatus(request, now),
    requestId: request?.id ?? null,
    digest: request?.status === 'executed' ? request.executedDigest : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The business's withdrawals to its saved wallets, newest first. One that never became a request is left out. */
export async function listOwnWithdrawals(deps: Pick<TransferOutDeps, 'db' | 'orgId' | 'now'>, limit = 50): Promise<OwnWithdrawalView[]> {
  const rows = await deps.db
    .select({ w: ownWalletWithdrawals, label: fundingSources.label })
    .from(ownWalletWithdrawals)
    .innerJoin(fundingSources, and(eq(fundingSources.id, ownWalletWithdrawals.sourceId), eq(fundingSources.orgId, ownWalletWithdrawals.orgId)))
    .where(eq(ownWalletWithdrawals.orgId, deps.orgId))
    .orderBy(desc(ownWalletWithdrawals.createdAt))
    .limit(limit);
  if (rows.length === 0) return [];
  const requests = await deps.db
    .select({ id: walletSigningRequests.id, status: walletSigningRequests.status, expiresAt: walletSigningRequests.expiresAt, executedDigest: walletSigningRequests.executedDigest, dedupeKey: walletSigningRequests.dedupeKey, createdAt: walletSigningRequests.createdAt })
    .from(walletSigningRequests)
    .where(and(eq(walletSigningRequests.orgId, deps.orgId), eq(walletSigningRequests.purpose, 'own_wallet_withdrawal'), inArray(walletSigningRequests.dedupeKey, rows.map((r) => ownWithdrawalKey(r.w.id)))));
  const rank = (s: string) => (['executed', 'submitting', 'unknown'].includes(s) ? 1 : 0);
  const best = new Map<string, (typeof requests)[number]>();
  for (const r of requests) {
    const had = best.get(r.dedupeKey);
    if (!had || rank(r.status) > rank(had.status) || (rank(r.status) === rank(had.status) && r.createdAt > had.createdAt)) best.set(r.dedupeKey, r);
  }
  const now = deps.now();
  return rows.flatMap(({ w, label }) => {
    const request = best.get(ownWithdrawalKey(w.id));
    return request ? [viewOf(w, label, { ...request, status: request.status as StoredRequest['status'] }, now)] : [];
  });
}

// ─── The quote ──────────────────────────────────────────────────────────────

export type OwnWithdrawalQuote = {
  sourceId: string;
  label: string;
  destination: string;
  amountMinor: string;
  /** What the saved wallet receives: all of it. */
  receiveMinor: string;
  /** Sui's network fee is paid by Splashz's gas sponsor, never out of this money. */
  networkFee: { paidBy: 'splashz' };
  /** USDC the wallet holds that is not on hold. */
  spendableMinor: string;
};

/** The amount and the network fee, before anything is made. Refuses what `create` would refuse, short of screening. */
export async function quoteOwnWithdrawal(deps: TransferOutDeps, input: { sourceId: unknown; amountMinor: unknown }): Promise<{ ok: true; quote: OwnWithdrawalQuote } | OutRefusal> {
  const amountMinor = amountOf(input.amountMinor);
  const bad = amountProblem(amountMinor);
  if (bad) return bad;
  const amount = amountMinor as bigint;
  const source = await store.getSource(deps.db, deps.orgId, String(input.sourceId ?? ''));
  const problem = destinationProblem(source, deps.now()) ?? (await companyProblem(deps)) ?? (await limitProblem(deps, deps.db, amount, null));
  if (problem) return problem;
  const spendable = await spendableNow(deps);
  if (!spendable.ok) return spendable;
  const short = shortfall(spendable, amount);
  if (short) return short;
  return {
    ok: true,
    quote: {
      sourceId: source!.id,
      label: source!.label,
      destination: normalizeSuiAddress(source!.address as string),
      amountMinor: amount.toString(),
      receiveMinor: amount.toString(),
      networkFee: { paidBy: 'splashz' },
      spendableMinor: spendable.minor.toString(),
    },
  };
}

/** What the wallet can send now: its USDC less everything on hold. Not known is a refusal, never a guess. */
export async function spendableNow(deps: Pick<TransferOutDeps, 'ctx'>): Promise<{ ok: true; minor: bigint; heldMinor: bigint } | OutRefusal> {
  const unreadable = () => refuseOut(503, 'balance_unreadable', 'Your balance could not be read, so nothing can be sent yet. Try again shortly.');
  if (!deps.ctx.readUsdc || !deps.ctx.heldUsdc) return unreadable();
  try {
    const { wallet } = await deps.ctx.readAccount();
    if (!wallet) return refuseOut(409, 'no_wallet', 'Your business has no Splashz wallet yet.');
    const b = await deps.ctx.readUsdc(normalizeSuiAddress(wallet));
    const balance = b.coinMinor + b.addressBalanceMinor;
    const held = await deps.ctx.heldUsdc(normalizeSuiAddress(wallet), balance);
    return { ok: true, minor: balance > held ? balance - held : 0n, heldMinor: held > balance ? balance : held };
  } catch {
    return unreadable();
  }
}

function shortfall(spendable: { minor: bigint; heldMinor: bigint }, amount: bigint): OutRefusal | null {
  if (amount <= spendable.minor) return null;
  const now = `You can send ${formatUsdc(spendable.minor)} USDC now.`;
  return refuseOut(409, 'not_enough', spendable.heldMinor > 0n ? `${now} ${formatUsdc(spendable.heldMinor)} USDC is held until where it came from is checked.` : now, { spendableMinor: spendable.minor.toString(), heldMinor: spendable.heldMinor.toString() });
}

// ─── Create ─────────────────────────────────────────────────────────────────

type Made = { ok: true; withdrawal: OwnWithdrawalView; request: RequestView | null; created: boolean };

async function answer(deps: TransferOutDeps, row: Row, label: string, request: StoredRequest | null, userId: string, created: boolean): Promise<Made> {
  const read = request ? await readRequestForSigner(deps.ctx.signing, { orgId: deps.orgId, userId, id: request.id }) : null;
  return { ok: true, withdrawal: viewOf(row, label, request, deps.now()), request: read?.ok ? read.request : null, created };
}

/** This withdrawal's request, with one that is on its way looked up on the chain first. */
async function standingRequest(deps: TransferOutDeps, row: Row): Promise<StoredRequest | null> {
  const request = await signingRequestFor(deps.db, deps.orgId, 'own_wallet_withdrawal', ownWithdrawalKey(row.id));
  if (request && (request.status === 'submitting' || request.status === 'unknown')) {
    const status = await settleInFlightRequest(deps.ctx.signing, request).catch(() => request.status);
    if (status !== request.status) return signingRequestFor(deps.db, deps.orgId, 'own_wallet_withdrawal', ownWithdrawalKey(row.id));
  }
  return request;
}

export async function createOwnWithdrawal(
  deps: TransferOutDeps,
  input: { userId: string; clientKey: unknown; sourceId: unknown; amountMinor: unknown },
): Promise<Made | OutRefusal> {
  const clientKey = validClientKey(input.clientKey);
  if (!clientKey) return refuseOut(400, 'bad_client_key', 'Send an Idempotency-Key with this withdrawal.');
  const parsed = amountOf(input.amountMinor);
  const bad = amountProblem(parsed);
  if (bad) return bad;
  const amount = parsed as bigint;
  const sourceId = String(input.sourceId ?? '');
  const byKey = async (db: DrizzleDb): Promise<Row | null> => (await db.select().from(ownWalletWithdrawals).where(and(eq(ownWalletWithdrawals.orgId, deps.orgId), eq(ownWalletWithdrawals.clientKey, clientKey))).limit(1))[0] ?? null;
  const other = () => refuseOut(409, 'client_key_reused', 'That withdrawal was already asked for with other details. Start a new one.');

  // The same press again answers with what the first one made, whatever the checks below would say now.
  const before = await byKey(deps.db);
  if (before) {
    if (before.sourceId !== sourceId || before.amountMinor !== amount) return other();
    const standing = await standingRequest(deps, before);
    const source = await store.getSource(deps.db, deps.orgId, before.sourceId);
    if (standing) return answer(deps, before, source?.label ?? '', standing, input.userId, false);
  }

  const source = await store.getSource(deps.db, deps.orgId, sourceId);
  const problem = destinationProblem(source, deps.now()) ?? (await companyProblem(deps));
  if (problem) return problem;
  const destination = normalizeSuiAddress(source!.address as string);
  if (deps.splashAddresses.some((a) => normalizeSuiAddress(a) === destination)) return refuseOut(400, 'splash_address', 'Splashz controls that address, so nothing is sent to it this way.');
  const wallet = await currentWalletMembers(deps.ctx, deps.db, deps.orgId);
  if (!wallet.ok) return wallet;
  if (wallet.address === destination) return refuseOut(400, 'own_wallet', 'That is your Splashz wallet itself.');
  const onHold = await holdProblem(deps, wallet.address, amount);
  if (onHold) return onHold;
  // Before it is put on record: more than there is never becomes a withdrawal.
  const spendable = await spendableNow(deps);
  const short = spendable.ok ? shortfall(spendable, amount) : spendable;
  if (short) return short;
  const screened = await screenNow(deps, destination, input.userId);
  if (screened) return screened;

  // One at a time per business, so two presses at once never both fit under one limit.
  const claimed = await inTransaction(deps.db, async (tx: DrizzleDb): Promise<{ ok: true; row: Row } | OutRefusal> => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`own-withdrawals:${deps.orgId}`}))`);
    const mine = await byKey(tx);
    if (mine) return mine.sourceId === sourceId && mine.amountMinor === amount && mine.destination === destination ? { ok: true, row: mine } : other();
    const over = await limitProblem(deps, tx, amount, null);
    if (over) return over;
    const at = deps.now();
    const [row] = await tx
      .insert(ownWalletWithdrawals)
      .values({ id: `oww_${randomUUID()}`, orgId: deps.orgId, clientKey, sourceId, destination, amountMinor: amount, createdBy: input.userId, createdAt: at, updatedAt: at })
      .returning();
    return { ok: true, row };
  });
  if (!claimed.ok) return claimed;
  const { row } = claimed;

  const opened = await requestTransferOut(deps.ctx, {
    orgId: deps.orgId,
    requestedBy: input.userId,
    wallet: wallet.members,
    purpose: 'own_wallet_withdrawal',
    recipient: destination,
    amountMinor: amount,
    dedupeKey: ownWithdrawalKey(row.id),
    summaryText: {
      headline: `Send ${formatUsdc(amount)} USDC to your saved wallet ${source!.label}`,
      lines: [`To ${destination}`, 'Network fee on Sui: paid by Splashz.', 'This cannot be called back once it is sent.'],
    },
  });
  if (!opened.ok && opened.code !== 'request_open') return opened;
  // The other press of the same button made it: answer with that one.
  const request = await signingRequestFor(deps.db, deps.orgId, 'own_wallet_withdrawal', ownWithdrawalKey(row.id));
  if (!request) return refuseOut(409, 'changed', 'This withdrawal changed while it was being made. Look again.');
  return answer(deps, row, source!.label, request, input.userId, opened.ok);
}

// ─── Before every signature ─────────────────────────────────────────────────

/** Null lets the signature through. Anything that cannot be read stops it. */
export async function ownWithdrawalBeforeSign(deps: TransferOutDeps, request: StoredRequest): Promise<SignRefusal | null> {
  if (request.purpose !== 'own_wallet_withdrawal') return null;
  const changed = (error: string): SignRefusal => ({ code: 'withdrawal_changed', error });
  const id = request.dedupeKey.startsWith('own:') ? request.dedupeKey.slice(4) : '';
  const [row] = await deps.db.select().from(ownWalletWithdrawals).where(and(eq(ownWalletWithdrawals.orgId, request.orgId), eq(ownWalletWithdrawals.id, id))).limit(1);
  const sends = sentBy(request);
  if (!row || request.orgId !== deps.orgId || !sends) return changed('This withdrawal is not on record, so it is not signed.');
  if (sends.amountMinor !== row.amountMinor || sends.recipient !== normalizeSuiAddress(row.destination)) return changed('This does not match the withdrawal that was asked for, so it is not signed.');

  const source = await store.getSource(deps.db, deps.orgId, row.sourceId);
  const problem = destinationProblem(source, deps.now());
  if (problem) return asSignRefusal(problem);
  if (normalizeSuiAddress(source!.address as string) !== sends.recipient) return changed('The saved wallet is not the one this pays any more, so it is not signed.');

  const sent = await alreadySent(deps.db, request);
  if (sent) return sent;
  const moved = await fromCurrentWallet(deps, request);
  if (moved) return moved;
  const late = (await companyProblem(deps)) ?? (await screenedClear(deps, sends.recipient, 'splash:before-sign')) ?? (await limitProblem(deps, deps.db, row.amountMinor, row));
  if (late) return asSignRefusal(late);
  const onHold = await holdProblem(deps, request.senderAddress, row.amountMinor);
  return onHold ? asSignRefusal(onHold) : null;
}
