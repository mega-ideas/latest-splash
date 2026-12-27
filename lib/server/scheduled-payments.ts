/**
 * Scheduled batches (v2 Phase 3): what an owner (or the Finance lead, where
 * the role allows) does with a schedule, and what the Scheduled tab reads.
 *
 * A schedule is a batch of payments to verified recipients that falls due
 * once, every week or every month, in one of two modes an owner chooses:
 *
 *   ask    "Ask me first". The default. At the due time Splash prepares the
 *          batch and asks for approval (the existing Batch payouts signing
 *          request, to the owners' phones); nothing is paid until a passkey
 *          signs it.
 *   auto   "Pay automatically within my limits". At the due time Splash pays
 *          with no one present, only inside an allowance the owners signed to
 *          the scheduled payer (lib/server/scheduled-payer-signer.ts), only to
 *          recipients that were paid before, and only after every check in
 *          lib/schedule/auto-check.ts passes. Otherwise the run is handed
 *          back to "ask", and the owners are told why.
 *
 * This file is the management side: create, edit, skip, stop, resume, delete,
 * the kill switch, and asking the owners to give or take back the allowance.
 * The runner (lib/server/scheduled-runner.ts) does the paying.
 *
 * What must hold, and where:
 *   - Every read and write takes the org from the caller. Another business's
 *     schedule, run, recipient or allowance reads as absent (404).
 *   - Owners change anything, at once, with no cooldown. The Finance lead sets
 *     and changes "ask me first" schedules only: an automatic schedule, the
 *     kill switch and the allowance are an owner's alone.
 *   - A schedule pays a Splash business or a wallet this business saved and
 *     Splash screened. Never an exchange account (its Travel Rule message is
 *     per payment), a bank account or another chain. A sheet-style name can
 *     never introduce a payee: a payee is an id the business already has.
 *   - Idempotent by the client's key (8 to 80 letters, digits, - or _): the
 *     same key with the same schedule answers the schedule already made.
 *   - Nothing here moves money, signs, or calls a partner.
 */
import { createHash, randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';
import { normalizeSuiAddress } from '@mysten/sui/utils';

import { memberships, organizations, users } from '../db/schema.ts';
import { validClientKey } from '../funding/wallet-funding.ts';
import { MOVE_KIND } from '../recipients/wallet-recipients.ts';
import {
  ALLOWANCE_DEFAULTS,
  ASK_MIN_LEAD_MS,
  AUTO_MIN_LEAD_MS,
  CADENCES,
  MAX_START_AHEAD_MS,
  RUN_STATE,
  SCHEDULE_MAX_ITEMS,
  SCHEDULE_MODES,
  allowanceRule,
  cadenceSummary,
  dueDateOf,
  nextDueAfter,
  parseAllowanceInput,
  parseGraceMinutes,
  type AllowanceInput,
  type Cadence,
  type RunStatus,
  type ScheduleMode,
  type ScheduleStatus,
} from '../schedule/rules.ts';
import { allowanceLimitProblems, effectiveDailyCap } from '../limits/rules.ts';
import { scheduledRunPath, SCHEDULED_PATH, type ScheduleNotice } from '../schedule/notice.ts';
import type { AutomaticStatus, ItemView, RunView, ScheduleView } from '../schedule/views.ts';
import { parseAmountMinor } from '../transfer/plan.ts';
import { automaticSummary, paymentsOfSchedules, summaryDigest, type AutomaticSummary } from '../schedule/summary.ts';
import { currentLimits } from './business-limits.ts';
import { recipientPayable, type WalletContext } from './business-wallet.ts';
import { listOrgOwners } from './near-threshold-store.ts';
import {
  advanceSchedule,
  dailyCapOf,
  getRun,
  getRunForDate,
  getSchedule,
  getScheduleByKey,
  getSettings,
  graceMinutesOf,
  insertRunOnce,
  insertSchedule,
  itemsOf,
  listRunPayments,
  listRuns,
  listSchedules,
  moveRun,
  moveRunUnlessPaying,
  paidBefore,
  saveSettings,
  autoPaidSince,
  updateSchedule,
  type RunRow,
  type ScheduleItem,
  type ScheduleRow,
} from './scheduled-store.ts';
import type { PayerResult } from './scheduled-payer-signer.ts';
import { changeSpendingRule, issueSpendingRule, readStaffRule, revokeSpendingRule, type SpendContext } from './spend-rules.ts';
import { cancelSigningRequest, type RequestView } from './wallet-signing.ts';
import { recordAuthorityEvent } from './wallet-authority.ts';
import { getBatch, type BatchDeps } from './wallet-batches.ts';
import { isUniqueViolation, maskAddress, resolvePayee, type PayeeInput } from './wallet-transfers.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export type { AutomaticStatus, ItemView, RunView, ScheduleView };
export type Actor = { userId: string; role: string; financeLead?: boolean };
export type Fail = { ok: false; status: number; code: string; error: string; details?: Record<string, unknown> };
export const fail = (status: number, code: string, error: string, details?: Record<string, unknown>): Fail => ({ ok: false, status, code, error, ...(details ? { details } : {}) });

export type ScheduleDeps = BatchDeps & {
  /** The scheduled payer's signer, or why there is none (lib/server/scheduled-payer-signer.ts). */
  payer: () => Promise<PayerResult>;
  /**
   * Tell the owners something about a schedule. Answers how many owners it reached. A notice that does not go out never undoes
   * what happened, but the warning window before an automatic payment is given only if this answers above zero.
   */
  notify: (notice: ScheduleNotice) => Promise<number>;
};

// ─── Who may do what ────────────────────────────────────────────────────────

const isOwner = (a: Actor) => a.role === 'OWNER';
/** An owner changes any schedule; the Finance lead sets and changes "ask me first" schedules. Nobody else changes one. */
function mayManage(a: Actor, mode: ScheduleMode): boolean {
  return isOwner(a) || (a.financeLead === true && a.role === 'APPROVER' && mode === 'ask');
}
const ownersOnly = (what: string) => fail(403, 'owner_only', `Only an owner can ${what}.`);
const cannotManage = (mode: ScheduleMode) =>
  mode === 'auto' ? ownersOnly('set up or change a schedule that pays automatically') : fail(403, 'cannot_schedule', 'Only an owner or the Finance lead can set up a scheduled payment.');

// ─── Views ──────────────────────────────────────────────────────────────────

function itemView(i: ScheduleItem, firstPayment = false): ItemView {
  return {
    position: i.position,
    payeeKind: i.payee.kind,
    payeeId: i.payee.kind === 'splash_business' ? i.payee.businessId : i.payee.recipientId,
    name: i.name,
    masked: maskAddress(i.address),
    country: i.country,
    amountMinor: i.amountMinor,
    reference: i.reference,
    feeMinor: i.feeMinor,
    firstPayment,
  };
}

/** A schedule's payments as views, each with whether nothing has ever been paid to it from this business (a first payment is never automatic). */
async function itemViewsOf(db: DrizzleDb, orgId: string, row: ScheduleRow): Promise<ItemView[]> {
  const out: ItemView[] = [];
  for (const i of itemsOf(row)) out.push(itemView(i, !(await paidBefore(db, orgId, i.address))));
  return out;
}

/** `plan` is what an unstarted run will be: a run that has not started has no totals of its own yet, so it shows its schedule's. */
export function runView(run: RunRow, scheduleName: string, payments: Awaited<ReturnType<typeof listRunPayments>> | null = null, plan: { itemCount: number; totalMinor: bigint; feeMinor: bigint } | null = null, nowMs: number = Date.now()): RunView {
  const state = RUN_STATE[run.status as RunStatus];
  const started = (payments ?? []).some((p) => p.status === 'submitting' || p.status === 'paid');
  return {
    id: run.id,
    scheduleId: run.scheduleId,
    scheduleName,
    dueDate: run.dueDate,
    dueAt: run.dueAt.toISOString(),
    mode: run.mode as ScheduleMode,
    ranAs: (run.ranAs as ScheduleMode | null) ?? null,
    status: run.status as RunStatus,
    label: state.label,
    tone: state.tone,
    group: state.group,
    reason: run.reason ?? null,
    reasonCode: run.reasonCode ?? null,
    fallback: run.fallback,
    itemCount: run.itemCount || plan?.itemCount || 0,
    totalMinor: (run.totalMinor > 0n ? run.totalMinor : (plan?.totalMinor ?? 0n)).toString(),
    feeMinor: (run.totalMinor > 0n ? run.feeMinor : (plan?.feeMinor ?? 0n)).toString(),
    batchId: run.batchId ?? null,
    startsAt: run.startsAt ? run.startsAt.toISOString() : null,
    windowOpen: run.status === 'scheduled' && run.startsAt !== null && run.startsAt.getTime() > nowMs,
    serverNowMs: nowMs,
    canSkip: (run.status === 'scheduled' || run.status === 'waiting_approval' || (run.status === 'approved' && run.ranAs === 'auto')) && !started,
    receiptPath: run.status === 'paid' ? (run.ranAs === 'auto' || !run.batchId ? `/dashboard/history/scheduled/${encodeURIComponent(run.id)}` : `/dashboard/history/batch/${encodeURIComponent(run.batchId)}`) : null,
    payments: payments
      ? payments.map((p) => ({ position: p.position, payeeName: p.payeeName, masked: maskAddress(p.address), amountMinor: p.amountMinor.toString(), feeMinor: p.maxFeeMinor.toString(), status: p.status, digest: p.digest && !p.digest.startsWith('sandbox:') ? p.digest : null, error: p.error }))
      : null,
    createdAt: run.createdAt.toISOString(),
  };
}

async function scheduleView(deps: ScheduleDeps, actor: Actor, row: ScheduleRow, known?: RunRow[]): Promise<ScheduleView> {
  // A list of schedules reads the business's runs once and hands them to each; a single schedule reads them itself.
  const runs = known ?? (await listRuns(deps.db, deps.orgId, 400));
  const mine = runs.filter((r) => r.scheduleId === row.id).slice(0, 8);
  const views: RunView[] = [];
  for (const r of mine) views.push(runView(r, row.name, r.ranAs === 'auto' ? await listRunPayments(deps.db, deps.orgId, r.id) : null, { itemCount: row.itemCount, totalMinor: row.totalMinor, feeMinor: row.feeMinor }, deps.now().getTime()));
  const manage = mayManage(actor, row.mode as ScheduleMode);
  return {
    id: row.id,
    name: row.name,
    mode: row.mode as ScheduleMode,
    cadence: row.cadence as Cadence,
    cadenceText: cadenceSummary(row.cadence as Cadence, row.firstDueAt.getTime()),
    firstDueAt: row.firstDueAt.toISOString(),
    nextDueAt: row.nextDueAt ? row.nextDueAt.toISOString() : null,
    status: row.status as ScheduleStatus,
    createdBy: row.createdBy,
    createdAs: row.createdAs as 'owner' | 'finance_lead',
    itemCount: row.itemCount,
    totalMinor: row.totalMinor.toString(),
    feeMinor: row.feeMinor.toString(),
    items: await itemViewsOf(deps.db, deps.orgId, row),
    version: row.version,
    can: { edit: manage, skip: manage, stop: manage, delete: manage },
    runs: views,
  };
}

/** This business's schedules with their latest runs. Another business's are never in it. */
export async function listScheduleViews(deps: ScheduleDeps, actor: Actor): Promise<ScheduleView[]> {
  const rows = await listSchedules(deps.db, deps.orgId);
  const runs = await listRuns(deps.db, deps.orgId, 400);
  const out: ScheduleView[] = [];
  for (const row of rows) out.push(await scheduleView(deps, actor, row, runs));
  return out;
}

export async function getScheduleView(deps: ScheduleDeps, actor: Actor, id: string): Promise<ScheduleView | null> {
  const row = await getSchedule(deps.db, deps.orgId, id);
  return row && row.status !== 'deleted' ? scheduleView(deps, actor, row) : null;
}

/** Every run of this business, newest first: what History lists. */
export async function listRunViews(deps: Pick<ScheduleDeps, 'db' | 'orgId' | 'now'>, limit = 100): Promise<RunView[]> {
  const rows = await listRuns(deps.db, deps.orgId, limit);
  const known = new Map((await listSchedules(deps.db, deps.orgId)).map((s) => [s.id, s]));
  const out: RunView[] = [];
  for (const r of rows) {
    // A deleted schedule's runs stay in History under the name it had.
    const sch = known.get(r.scheduleId) ?? (await getSchedule(deps.db, deps.orgId, r.scheduleId));
    out.push(runView(r, sch?.name ?? 'Scheduled payment', r.ranAs === 'auto' ? await listRunPayments(deps.db, deps.orgId, r.id) : null, sch ? { itemCount: sch.itemCount, totalMinor: sch.totalMinor, feeMinor: sch.feeMinor } : null, deps.now().getTime()));
  }
  return out;
}

export async function getRunView(deps: Pick<ScheduleDeps, 'db' | 'orgId' | 'now'>, id: string): Promise<RunView | null> {
  const run = await getRun(deps.db, deps.orgId, id);
  if (!run) return null;
  const sch = await getSchedule(deps.db, deps.orgId, run.scheduleId);
  return runView(run, sch?.name ?? 'Scheduled payment', run.ranAs === 'auto' ? await listRunPayments(deps.db, deps.orgId, run.id) : null, sch ? { itemCount: sch.itemCount, totalMinor: sch.totalMinor, feeMinor: sch.feeMinor } : null, deps.now().getTime());
}

// ─── Making the items ───────────────────────────────────────────────────────

export type ItemInput = { recipientId?: unknown; businessId?: unknown; amount?: unknown; reference?: unknown };

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

async function nameOfUser(db: DrizzleDb, userId: string): Promise<string | null> {
  const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.name ?? null;
}

async function businessName(deps: Pick<ScheduleDeps, 'db' | 'orgId'>): Promise<string> {
  const [org] = await deps.db.select({ name: organizations.name, legalName: organizations.legalName }).from(organizations).where(eq(organizations.id, deps.orgId)).limit(1);
  return org?.legalName || org?.name || 'Your business';
}

/**
 * A schedule's recipients and amounts, checked the way a batch's rows are: a
 * payee the business already has (a saved recipient, or a Splash business
 * found by id), a Splash business or a wallet only, screened, priced from the
 * schedule on chain, never the business's own wallet or Splash's. The address
 * and the fee shown are kept, so a run can tell when either changed.
 */
async function makeItems(
  deps: ScheduleDeps,
  actor: Actor,
  raw: unknown,
  opts: { confirmNewPayees: boolean },
): Promise<{ ok: true; items: ScheduleItem[]; totalMinor: bigint; feeMinor: bigint; needsConfirmation: boolean } | Fail> {
  const list = Array.isArray(raw) ? (raw as ItemInput[]) : [];
  if (list.length === 0) return fail(400, 'no_items', 'Add at least one payment to the schedule.');
  if (list.length > SCHEDULE_MAX_ITEMS) return fail(400, 'too_many_items', `A scheduled batch pays at most ${SCHEDULE_MAX_ITEMS} recipients. Split it into smaller schedules.`);
  const members = await deps.walletMembers();
  const own = members.ok ? normalizeSuiAddress(members.address) : null;
  const splash = (await deps.splashAddresses()).map((a) => normalizeSuiAddress(a));
  const seen = new Set<string>();
  const items: ScheduleItem[] = [];
  let total = 0n;
  let fees = 0n;
  let needsConfirmation = false;
  for (let i = 0; i < list.length; i += 1) {
    const at = `Payment ${i + 1}: `;
    const input = list[i] ?? {};
    const businessId = typeof input.businessId === 'string' ? input.businessId.trim() : '';
    const recipientId = typeof input.recipientId === 'string' ? input.recipientId.trim() : '';
    if ((businessId ? 1 : 0) + (recipientId ? 1 : 0) !== 1) return fail(400, 'bad_payee', `${at}choose one recipient you have saved, or one business on Splashz.`);
    const amount = parseAmountMinor(String(input.amount ?? ''));
    if (amount === null) return fail(400, 'bad_amount', `${at}say how much USDC to pay: an amount above zero, with at most six decimals.`);
    const reference = typeof input.reference === 'string' ? input.reference.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '').trim().slice(0, 60) : '';
    const payee: PayeeInput = businessId ? { kind: 'splash_business', businessId } : { kind: 'recipient', recipientId };
    const resolved = await resolvePayee(deps, payee);
    if ('ok' in resolved) return fail(resolved.status, resolved.code, `${at}${resolved.error}`);
    if (resolved.kind !== MOVE_KIND.SPLASH_BUSINESS && resolved.kind !== MOVE_KIND.WALLET) {
      return fail(409, 'not_payable_in_a_schedule', `${at}an exchange account is paid one at a time from Transfer, which sends the exchange its Travel Rule message first.`);
    }
    const address = normalizeSuiAddress(resolved.address);
    if (own && address === own) return fail(400, 'own_wallet', `${at}that is this business's own wallet.`);
    if (splash.includes(address)) return fail(409, 'splash_controlled_address', `${at}that address belongs to Splashz.`);
    const dup = `${address}|${amount}|${reference}`;
    if (seen.has(dup)) return fail(409, 'duplicate_row', `${at}the same recipient, amount and reference appears twice. Remove one.`);
    const screened = await recipientPayable(deps.ctx as WalletContext, deps.orgId, address, resolved.kind, actor.userId);
    if (screened) return fail(screened.status, screened.code, `${at}${screened.error}`);
    const fee = await deps.splashFee({ kind: resolved.kind, principalMinor: amount });
    if (resolved.payeeKind === 'splash_business' && !opts.confirmNewPayees) needsConfirmation = true;
    seen.add(dup);
    total += amount;
    fees += fee.feeMinor;
    items.push({
      position: i + 1,
      payee: businessId ? { kind: 'splash_business', businessId } : { kind: 'recipient', recipientId },
      name: resolved.name,
      address,
      country: resolved.country,
      amountMinor: amount.toString(),
      reference,
      feeKind: resolved.kind,
      feeMinor: fee.feeMinor.toString(),
    });
  }
  return { ok: true, items, totalMinor: total, feeMinor: fees, needsConfirmation };
}

// ─── Create ─────────────────────────────────────────────────────────────────

export type ScheduleInput = {
  clientKey: unknown;
  name: unknown;
  mode: unknown;
  cadence: unknown;
  /** ISO time, or milliseconds. */
  firstDueAt: unknown;
  items: unknown;
  /** The person has seen the full address and country of each Splash business named by id, and means to pay it. */
  confirmNewPayees?: unknown;
};

const msOf = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Date.parse(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

const cleanName = (v: unknown): string => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '').trim().slice(0, 80);

const sameSchedule = (row: ScheduleRow, c: { name: string; mode: string; cadence: string; firstDueMs: number; items: ScheduleItem[] }) =>
  row.name === c.name &&
  row.mode === c.mode &&
  row.cadence === c.cadence &&
  row.firstDueAt.getTime() === c.firstDueMs &&
  JSON.stringify(itemsOf(row).map((i) => [i.payee, i.amountMinor, i.reference])) === JSON.stringify(c.items.map((i) => [i.payee, i.amountMinor, i.reference]));

/** Why a schedule's mode, cadence and first due time are or are not acceptable. */
function checkWhen(deps: Pick<ScheduleDeps, 'now'>, mode: ScheduleMode, firstDueMs: number): Fail | null {
  const now = deps.now().getTime();
  const lead = mode === 'auto' ? AUTO_MIN_LEAD_MS : ASK_MIN_LEAD_MS;
  if (firstDueMs < now + lead) {
    return fail(400, 'due_too_soon', mode === 'auto' ? 'An automatic schedule must fall due at least an hour from now, so your owners can read the notice first.' : 'Choose a time at least a few minutes from now.');
  }
  if (firstDueMs > now + MAX_START_AHEAD_MS) return fail(400, 'due_too_far', 'A schedule can start at most a year from now.');
  return null;
}

export async function createSchedule(
  deps: ScheduleDeps,
  actor: Actor,
  input: ScheduleInput,
): Promise<{ ok: true; created: boolean; schedule: ScheduleView; allowance: 'unknown' } | Fail> {
  const mode = SCHEDULE_MODES.includes(input.mode as ScheduleMode) ? (input.mode as ScheduleMode) : null;
  if (!mode) return fail(400, 'bad_mode', 'Choose “Ask me first” or “Pay automatically within my limits”.');
  if (!mayManage(actor, mode)) return cannotManage(mode);
  const clientKey = validClientKey(input.clientKey);
  if (!clientKey) return fail(400, 'idempotency_key_required', 'An id for this schedule (8 to 80 letters, digits, - or _) is needed.');
  const cadence = CADENCES.includes(input.cadence as Cadence) ? (input.cadence as Cadence) : null;
  if (!cadence) return fail(400, 'bad_cadence', 'Choose once, every week or every month.');
  const name = cleanName(input.name);
  if (!name) return fail(400, 'bad_name', 'Give the schedule a name.');
  const firstDueMs = msOf(input.firstDueAt);
  if (firstDueMs === null) return fail(400, 'bad_due', 'Choose when the first payment falls due.');

  const made = await makeItems(deps, actor, input.items, { confirmNewPayees: input.confirmNewPayees === true });
  if (!made.ok) return made;

  // A retry is answered from the schedule already made.
  const prior = await getScheduleByKey(deps.db, deps.orgId, clientKey);
  if (prior) {
    if (prior.createdBy !== actor.userId || !sameSchedule(prior, { name, mode, cadence, firstDueMs, items: made.items })) {
      return fail(409, 'idempotency_key_reused', 'That id was used for a different schedule.');
    }
    return { ok: true, created: false, schedule: await scheduleView(deps, actor, prior), allowance: 'unknown' };
  }

  const when = checkWhen(deps, mode, firstDueMs);
  if (when) return when;
  if (made.needsConfirmation) {
    return fail(409, 'new_payee_needs_confirmation', 'A business on Splashz is in this schedule that nobody on your team has saved. Check its name, address and country, and confirm it is the one you mean to pay.', {
      payees: made.items.filter((i) => i.payee.kind === 'splash_business').map((i) => ({ name: i.name, address: i.address, country: i.country })),
    });
  }
  if (mode === 'auto') {
    // An automatic schedule needs the scheduled payer to exist here at all. (Whether the owners have signed the allowance is checked at every run.)
    const payer = await deps.payer();
    if (!payer.ok) return fail(409, 'auto_not_available', 'Automatic payments are not switched on for your business here yet, so this schedule would only ever ask for approval. Choose “Ask me first”.');
  }

  const id = `psc_${randomUUID()}`;
  const now = deps.now();
  try {
    await insertSchedule(deps.db, {
      id,
      orgId: deps.orgId,
      clientKey,
      name,
      mode,
      cadence,
      firstDueAt: new Date(firstDueMs),
      nextDueAt: new Date(firstDueMs),
      status: 'active',
      createdBy: actor.userId,
      createdAs: isOwner(actor) ? 'owner' : 'finance_lead',
      items: made.items,
      itemCount: made.items.length,
      totalMinor: made.totalMinor,
      feeMinor: made.feeMinor,
      confirmedNewPayees: made.items.some((i) => i.payee.kind === 'splash_business'),
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const other = await getScheduleByKey(deps.db, deps.orgId, clientKey);
    if (other && other.createdBy === actor.userId && sameSchedule(other, { name, mode, cadence, firstDueMs, items: made.items })) {
      return { ok: true, created: false, schedule: await scheduleView(deps, actor, other), allowance: 'unknown' };
    }
    return fail(409, 'idempotency_key_reused', 'That id was used for a different schedule.');
  }
  await recordAuthorityEvent(deps.db, { orgId: deps.orgId, actorUserId: actor.userId, action: 'schedule_created', ref: id, detail: { mode, cadence, items: made.items.length, totalMinor: made.totalMinor.toString() }, now: deps.now });
  return { ok: true, created: true, schedule: await scheduleView(deps, actor, (await getSchedule(deps.db, deps.orgId, id)) as ScheduleRow), allowance: 'unknown' };
}

// ─── Edit ───────────────────────────────────────────────────────────────────

export type SchedulePatch = Partial<Omit<ScheduleInput, 'clientKey'>>;

/** A database check that refused a change (23514): the caller gets a plain sentence, never the query. */
function isCheckViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  return e?.code === '23514' || e?.cause?.code === '23514';
}

/** Runs that were closed by the schedule being changed or stopped, not by a person's choice: they open again when their time comes back. */
const reopenable = (r: RunRow) => r.status === 'skipped' && (r.reasonCode === 'stopped' || r.reasonCode === 'schedule_changed');

/**
 * Where the schedule's next run really falls, once its time has changed (an
 * edit, or starting it again), and the run for that day made to agree.
 *
 * A run is made once per schedule and day, so the day's run may already exist:
 *   - waiting to start, on another time of that day: it takes the new time (a
 *     payment never goes out at a time the owner moved it away from), and the
 *     day-before notice is sent again for the new time;
 *   - closed only because the schedule was changed or stopped: it opens again;
 *   - finished, or skipped by a person: that time is spent. A recurring
 *     schedule moves on to its next time; a "once" schedule says so, so
 *     nothing quietly never runs.
 * With `apply` false it only works out the answer.
 */
async function placeRun(
  deps: ScheduleDeps,
  sch: { id: string; cadence: Cadence; firstDueMs: number },
  candidateMs: number | null,
  apply: boolean,
  now: Date,
): Promise<{ ok: true; nextMs: number | null } | Fail> {
  let candidate = candidateMs;
  for (let guard = 0; guard < 60 && candidate !== null; guard += 1) {
    const run = await getRunForDate(deps.db, deps.orgId, sch.id, dueDateOf(candidate));
    if (!run) return { ok: true, nextMs: candidate };
    if (run.status === 'scheduled' || reopenable(run)) {
      if (apply && (run.status !== 'scheduled' || run.dueAt.getTime() !== candidate)) {
        await moveRun(
          deps.db,
          deps.orgId,
          run.id,
          { status: 'scheduled', dueAt: new Date(candidate), reasonCode: null, reason: null, skippedBy: null, skippedAt: null, claimedAt: null, noticeDayBeforeAt: null, startsAt: null, windowVersion: null, noticeRunningAt: null, updatedAt: now },
          [run.status as RunStatus],
        );
      }
      return { ok: true, nextMs: candidate };
    }
    if (sch.cadence === 'once') {
      return fail(409, 'already_ran_that_day', 'This payment already ran, or was skipped, on that day. Choose another day to run it again.');
    }
    candidate = nextDueAfter(sch.cadence, sch.firstDueMs, candidate);
  }
  return { ok: true, nextMs: candidate };
}

/**
 * Change a schedule, at once. Switching it to "ask me first" takes effect for
 * the very next run. Changing the time or the recipients of a run already
 * waiting for its due time takes that run back: the next one is made fresh.
 */
export async function editSchedule(deps: ScheduleDeps, actor: Actor, id: string, patch: SchedulePatch): Promise<{ ok: true; schedule: ScheduleView } | Fail> {
  const row = await getSchedule(deps.db, deps.orgId, id);
  if (!row || row.status === 'deleted') return fail(404, 'schedule_not_found', 'No such schedule.');
  const wasMode = row.mode as ScheduleMode;
  const mode = patch.mode === undefined ? wasMode : SCHEDULE_MODES.includes(patch.mode as ScheduleMode) ? (patch.mode as ScheduleMode) : null;
  if (!mode) return fail(400, 'bad_mode', 'Choose “Ask me first” or “Pay automatically within my limits”.');
  // The Finance lead may change an "ask me first" schedule and may not make one automatic.
  if (!mayManage(actor, wasMode) || !mayManage(actor, mode)) return cannotManage(wasMode === 'auto' || mode === 'auto' ? 'auto' : 'ask');

  const cadence = patch.cadence === undefined ? (row.cadence as Cadence) : CADENCES.includes(patch.cadence as Cadence) ? (patch.cadence as Cadence) : null;
  if (!cadence) return fail(400, 'bad_cadence', 'Choose once, every week or every month.');
  const name = patch.name === undefined ? row.name : cleanName(patch.name);
  if (!name) return fail(400, 'bad_name', 'Give the schedule a name.');
  const firstChanged = patch.firstDueAt !== undefined;
  const firstDueMs = firstChanged ? msOf(patch.firstDueAt) : row.firstDueAt.getTime();
  if (firstDueMs === null) return fail(400, 'bad_due', 'Choose when the first payment falls due.');
  const timeChanged = firstChanged || cadence !== row.cadence;
  // The time the schedule next falls due, after this change: the new first time, or the first one after now.
  const nextMs = timeChanged ? (cadence === 'once' ? firstDueMs : firstChanged && firstDueMs > deps.now().getTime() ? firstDueMs : nextDueAfter(cadence, firstDueMs, deps.now().getTime())) : (row.nextDueAt?.getTime() ?? null);
  if (firstChanged) {
    const when = checkWhen(deps, mode, firstDueMs);
    if (when) return when;
  }
  // An automatic schedule's coming run must leave the owners time to read the notice, however it became automatic.
  if (nextMs !== null && mode === 'auto' && (timeChanged || wasMode !== 'auto')) {
    const when = checkWhen(deps, mode, nextMs);
    if (when) return when;
  }
  // An owner makes a schedule pay automatically only after being shown its payments and confirming them: they are sent again, so
  // nobody's changes (a Finance lead's included) ride into automatic mode unseen.
  const toAuto = mode === 'auto' && wasMode !== 'auto';
  if (toAuto && patch.items === undefined) {
    return fail(400, 'confirm_payments', 'Check this schedule’s payments before it pays automatically: review each recipient and amount, then save. Paying automatically needs an owner to confirm them.');
  }
  // Where it really falls due, once the run already made for that day is taken into account.
  let finalNext = nextMs;
  if (timeChanged) {
    const placed = await placeRun(deps, { id, cadence, firstDueMs }, nextMs, false, deps.now());
    if (!placed.ok) return placed;
    finalNext = placed.nextMs;
  }

  let items = itemsOf(row);
  let total = row.totalMinor;
  let fees = row.feeMinor;
  let confirmed = row.confirmedNewPayees;
  if (patch.items !== undefined) {
    const made = await makeItems(deps, actor, patch.items, { confirmNewPayees: patch.confirmNewPayees === true });
    if (!made.ok) return made;
    if (made.needsConfirmation) {
      return fail(409, 'new_payee_needs_confirmation', 'A business on Splashz is in this schedule that nobody on your team has saved. Check its name, address and country, and confirm it is the one you mean to pay.', {
        payees: made.items.filter((i) => i.payee.kind === 'splash_business').map((i) => ({ name: i.name, address: i.address, country: i.country })),
      });
    }
    items = made.items;
    total = made.totalMinor;
    fees = made.feeMinor;
    confirmed = made.items.some((i) => i.payee.kind === 'splash_business');
  }
  if (mode === 'auto') {
    const payer = await deps.payer();
    if (!payer.ok) return fail(409, 'auto_not_available', 'Automatic payments are not switched on for your business here yet. Choose “Ask me first”.');
  }

  const now = deps.now();
  const moved = timeChanged || patch.items !== undefined || mode !== wasMode;
  // An owner who edits the payments, or makes the schedule automatic, has made it theirs: an automatic schedule is an owner's.
  const ownerAuthored = isOwner(actor) && (patch.items !== undefined || toAuto);
  let updated: ScheduleRow | null;
  try {
    updated = await updateSchedule(
      deps.db,
      deps.orgId,
      id,
      {
        name,
        mode,
        cadence,
        firstDueAt: new Date(firstDueMs),
        nextDueAt: finalNext === null ? null : new Date(finalNext),
        status: finalNext === null && row.status === 'active' ? 'completed' : row.status === 'completed' && finalNext !== null ? 'active' : row.status,
        items,
        itemCount: items.length,
        totalMinor: total,
        feeMinor: fees,
        confirmedNewPayees: confirmed,
        ...(ownerAuthored ? { createdBy: actor.userId, createdAs: 'owner' as const } : {}),
        version: row.version + 1,
        updatedAt: now,
      },
      { from: ['active', 'stopped', 'completed'] },
    );
  } catch (error) {
    // A rule the database keeps (an automatic schedule is an owner's, for one) answers in words, never with the query.
    if (!isCheckViolation(error)) throw error;
    return fail(409, 'change_not_allowed', 'That change is not allowed for this schedule. An automatic schedule has to be an owner’s: open it, review its payments and save.');
  }
  if (!updated) return fail(409, 'schedule_changed', 'The schedule changed while you were editing it. Reload it and try again.');
  if (timeChanged) {
    // The run for the new time agrees with it; a run made for an old day that has not started is taken back.
    await placeRun(deps, { id, cadence, firstDueMs }, finalNext, true, now);
    const stale = (await listRuns(deps.db, deps.orgId, 400)).filter((r) => r.scheduleId === id && r.status === 'scheduled' && (finalNext === null || dueDateOf(r.dueAt.getTime()) !== dueDateOf(finalNext)));
    for (const r of stale) await moveRun(deps.db, deps.orgId, r.id, { status: 'skipped', reasonCode: 'schedule_changed', reason: 'The schedule was changed, so this run was taken back. Nothing was paid.', skippedBy: actor.userId, skippedAt: now, updatedAt: now }, ['scheduled']);
  }
  if (moved) await recordAuthorityEvent(deps.db, { orgId: deps.orgId, actorUserId: actor.userId, action: 'schedule_changed', ref: id, detail: { mode, cadence, items: items.length }, now: deps.now });
  return { ok: true, schedule: await scheduleView(deps, actor, updated) };
}

// ─── Skip, stop, resume, delete ─────────────────────────────────────────────

/**
 * Skip one run, at once. With no run named, the next one that has not started.
 * A run waiting for approval has its request withdrawn; an automatic run is
 * skipped only while none of its payments has gone out.
 */
export async function skipRun(deps: ScheduleDeps, actor: Actor, scheduleId: string, which: { runId?: string } = {}): Promise<{ ok: true; run: RunView } | Fail> {
  const sch = await getSchedule(deps.db, deps.orgId, scheduleId);
  if (!sch || sch.status === 'deleted') return fail(404, 'schedule_not_found', 'No such schedule.');
  if (!mayManage(actor, sch.mode as ScheduleMode)) return cannotManage(sch.mode as ScheduleMode);
  const now = deps.now();

  let run: RunRow | null = null;
  if (which.runId) {
    run = await getRun(deps.db, deps.orgId, which.runId);
    if (!run || run.scheduleId !== sch.id) return fail(404, 'run_not_found', 'No such run.');
  } else {
    if (!sch.nextDueAt || sch.status !== 'active') return fail(409, 'nothing_to_skip', 'There is no coming run to skip.');
    const dueDate = dueDateOf(sch.nextDueAt.getTime());
    run = (await getRunForDate(deps.db, deps.orgId, sch.id, dueDate)) ?? (await insertRunOnce(deps.db, { id: `psr_${randomUUID()}`, scheduleId: sch.id, orgId: deps.orgId, dueDate, dueAt: sch.nextDueAt, mode: sch.mode, status: 'scheduled', createdAt: now, updatedAt: now })).run;
  }

  const patch = { status: 'skipped' as const, reasonCode: 'skipped', reason: 'An owner skipped this run. Nothing was paid.', skippedBy: actor.userId, skippedAt: now, updatedAt: now };
  let moved: RunRow | null = null;
  if (run.status === 'scheduled') {
    moved = await moveRun(deps.db, deps.orgId, run.id, patch, ['scheduled']);
  } else if (run.status === 'waiting_approval') {
    const batch = run.batchId ? await getBatch(deps, run.batchId) : null;
    if (batch?.signingRequestId) {
      const cancelled = await cancelSigningRequest(deps.ctx.signing, { orgId: deps.orgId, userId: batch.requestedBy, id: batch.signingRequestId });
      if (!cancelled.ok) return fail(409, 'cannot_withdraw', 'The owners already started signing this one, or it just closed, so it could not be skipped. Check its state and try again.');
    }
    moved = await moveRun(deps.db, deps.orgId, run.id, patch, ['waiting_approval']);
  } else if (run.status === 'approved') {
    if (run.ranAs !== 'auto') return fail(409, 'already_paying', 'The owners already signed this one and it is on its way, so it cannot be skipped.');
    const payments = await listRunPayments(deps.db, deps.orgId, run.id);
    if (payments.some((p) => p.status === 'submitting' || p.status === 'paid')) return fail(409, 'already_paying', 'Part of this run has already gone out, so it cannot be skipped. Nothing more will be started if you stop the schedule.');
    // One statement that also checks no payment has been claimed, under the lock a payment's claim takes: a Skip and a first payment never both go through.
    moved = await moveRunUnlessPaying(deps.db, deps.orgId, run.id, patch, ['approved']);
    if (!moved) return fail(409, 'already_paying', 'Part of this run has just gone out, so it cannot be skipped. Nothing more will be started if you stop the schedule.');
  } else {
    return fail(409, 'run_finished', run.status === 'skipped' ? 'That run was already skipped.' : 'That run has already finished, so it cannot be skipped.');
  }
  if (!moved) return fail(409, 'run_moved', 'That run just changed. Reload it and check its state.');

  // A skipped run is a run made: the schedule moves on to its next time.
  if (sch.nextDueAt && sch.nextDueAt.getTime() === moved.dueAt.getTime()) {
    const next = nextDueAfter(sch.cadence as Cadence, sch.firstDueAt.getTime(), moved.dueAt.getTime());
    await advanceSchedule(deps.db, sch, moved.dueAt, next === null ? null : new Date(next), now);
  }
  await recordAuthorityEvent(deps.db, { orgId: deps.orgId, actorUserId: actor.userId, action: 'schedule_run_skipped', ref: moved.id, detail: { schedule: sch.id, dueDate: moved.dueDate }, now: deps.now });
  void notifySkip(deps, sch, moved, actor).catch(() => undefined);
  return { ok: true, run: runView(moved, sch.name, null, null, deps.now().getTime()) };
}

async function notifySkip(deps: ScheduleDeps, sch: ScheduleRow, run: RunRow, actor: Actor): Promise<void> {
  await deps.notify({
    kind: 'skipped',
    orgId: deps.orgId,
    businessName: await businessName(deps),
    scheduleId: sch.id,
    scheduleName: sch.name,
    runId: run.id,
    mode: sch.mode as ScheduleMode,
    dueAtMs: run.dueAt.getTime(),
    totalMinor: sch.totalMinor.toString(),
    feeMinor: sch.feeMinor.toString(),
    itemCount: sch.itemCount,
    reason: null,
    by: await nameOfUser(deps.db, actor.userId),
    path: scheduledRunPath(run.id),
  });
}

/** Stop a schedule, at once: no run starts until it is resumed. A run that is waiting to start, or prepared and not yet paid, is skipped with it. */
export async function stopSchedule(deps: ScheduleDeps, actor: Actor, id: string): Promise<{ ok: true; schedule: ScheduleView } | Fail> {
  const row = await getSchedule(deps.db, deps.orgId, id);
  if (!row || row.status === 'deleted') return fail(404, 'schedule_not_found', 'No such schedule.');
  if (!mayManage(actor, row.mode as ScheduleMode)) return cannotManage(row.mode as ScheduleMode);
  const now = deps.now();
  const stopped = await updateSchedule(deps.db, deps.orgId, id, { status: 'stopped', stoppedAt: now, stoppedBy: actor.userId, updatedAt: now }, { from: ['active', 'completed'] });
  if (!stopped) return row.status === 'stopped' ? { ok: true, schedule: await scheduleView(deps, actor, row) } : fail(409, 'schedule_changed', 'That schedule just changed. Reload it and try again.');
  // The run that is about to start does not.
  for (const r of (await listRuns(deps.db, deps.orgId, 400)).filter((x) => x.scheduleId === id && (x.status === 'scheduled' || x.status === 'approved'))) {
    const patch = { status: 'skipped' as const, reasonCode: 'stopped', reason: 'The schedule was stopped, so this run was not started. Nothing was paid.', skippedBy: actor.userId, skippedAt: now, updatedAt: now };
    // A run already being paid is left to finish what has gone out; one that has not paid anything yet is stopped in one statement.
    // (A run the owners already signed is on its way; stopping the schedule does not take it back.)
    if (r.status === 'approved') {
      if (r.ranAs === 'auto') await moveRunUnlessPaying(deps.db, deps.orgId, r.id, patch, ['approved']);
    } else await moveRun(deps.db, deps.orgId, r.id, patch, ['scheduled']);
  }
  await recordAuthorityEvent(deps.db, { orgId: deps.orgId, actorUserId: actor.userId, action: 'schedule_stopped', ref: id, detail: {}, now: deps.now });
  return { ok: true, schedule: await scheduleView(deps, actor, stopped) };
}

/** Start a stopped schedule again. Its next run is the next time it falls due after now; nothing missed is run late. */
export async function resumeSchedule(deps: ScheduleDeps, actor: Actor, id: string): Promise<{ ok: true; schedule: ScheduleView } | Fail> {
  const row = await getSchedule(deps.db, deps.orgId, id);
  if (!row || row.status === 'deleted') return fail(404, 'schedule_not_found', 'No such schedule.');
  if (!mayManage(actor, row.mode as ScheduleMode)) return cannotManage(row.mode as ScheduleMode);
  if (row.status !== 'stopped') return fail(409, 'not_stopped', 'That schedule is not stopped.');
  const now = deps.now();
  const first = nextDueAfter(row.cadence as Cadence, row.firstDueAt.getTime(), now.getTime() + (row.mode === 'auto' ? AUTO_MIN_LEAD_MS : ASK_MIN_LEAD_MS) - 1);
  if (first === null) return fail(409, 'nothing_left', 'That schedule has no coming run. Edit its time to start it again.');
  // The time it was stopped before still runs if it is still ahead: the run the stop closed opens again. A time an owner skipped stays skipped, and the schedule moves on.
  const spec = { id, cadence: row.cadence as Cadence, firstDueMs: row.firstDueAt.getTime() };
  const placed = await placeRun(deps, spec, first, false, now);
  if (!placed.ok) return fail(409, 'time_already_used', 'Its coming time was already skipped or has already run. Edit its time to start it again.');
  const next = placed.nextMs;
  if (next === null) return fail(409, 'nothing_left', 'That schedule has no coming run. Edit its time to start it again.');
  const updated = await updateSchedule(deps.db, deps.orgId, id, { status: 'active', nextDueAt: new Date(next), stoppedAt: null, stoppedBy: null, updatedAt: now }, { from: ['stopped'] });
  if (!updated) return fail(409, 'schedule_changed', 'That schedule just changed. Reload it and try again.');
  await placeRun(deps, spec, next, true, now);
  await recordAuthorityEvent(deps.db, { orgId: deps.orgId, actorUserId: actor.userId, action: 'schedule_resumed', ref: id, detail: {}, now: deps.now });
  return { ok: true, schedule: await scheduleView(deps, actor, updated) };
}

/** Delete a schedule, at once. Its history stays; nothing more runs. */
export async function deleteSchedule(deps: ScheduleDeps, actor: Actor, id: string): Promise<{ ok: true } | Fail> {
  const row = await getSchedule(deps.db, deps.orgId, id);
  if (!row || row.status === 'deleted') return fail(404, 'schedule_not_found', 'No such schedule.');
  if (!mayManage(actor, row.mode as ScheduleMode)) return cannotManage(row.mode as ScheduleMode);
  const stopped = await stopSchedule(deps, actor, id);
  if (!stopped.ok && stopped.code !== 'schedule_changed') return stopped;
  const now = deps.now();
  await updateSchedule(deps.db, deps.orgId, id, { status: 'deleted', nextDueAt: null, updatedAt: now });
  await recordAuthorityEvent(deps.db, { orgId: deps.orgId, actorUserId: actor.userId, action: 'schedule_deleted', ref: id, detail: {}, now: deps.now });
  return { ok: true };
}

// ─── Automatic payments: the kill switch and the allowance ──────────────────

function spendOf(deps: ScheduleDeps): Promise<SpendContext | null> {
  const sc = typeof deps.spend === 'function' ? deps.spend() : Promise.resolve(deps.spend ?? null);
  return sc.then((c) => (c && c.orgId === deps.orgId ? c : null));
}

export async function automaticStatus(deps: ScheduleDeps): Promise<AutomaticStatus> {
  const settings = await getSettings(deps.db, deps.orgId);
  const cap = await dailyCapOf(deps.db, deps.orgId);
  const limits = await currentLimits(deps.db, deps.orgId, deps.now);
  const payer = await deps.payer();
  const now = deps.now();
  const used = await autoPaidSince(deps.db, deps.orgId, new Date(now.getTime() - 24 * 3_600_000));
  let allowance: AutomaticStatus['allowance'] = { state: 'none' };
  if (payer.ok) {
    const sc = await spendOf(deps);
    if (!sc) {
      allowance = { state: 'unreadable' };
    } else {
      const read = await readStaffRule(sc, { addresses: [payer.payer.address] });
      if (!read.ok) allowance = { state: 'unreadable' };
      else if (read.read.facts.rule) {
        const r = read.read.facts.rule;
        allowance = {
          state: r.status === 'active' ? 'active' : r.status === 'expired' ? 'expired' : r.status === 'not_started' ? 'not_started' : 'revoked',
          perPaymentMaxMinor: r.perPaymentMaxMinor,
          spendableNowMinor: r.spendableNowMinor,
          startsAtMs: r.startsAtMs ?? null,
          expiresAtMs: r.expiresAtMs ?? null,
          renewsAtMs: r.renewsAtMs ?? null,
        };
      }
    }
  }
  return {
    payer: payer.ok ? { ready: true, kind: payer.payer.kind, reason: null, address: maskAddress(payer.payer.address) } : { ready: false, kind: null, reason: payer.reason, address: null },
    paused: settings?.autoPaused ?? false,
    graceMinutes: await graceMinutesOf(deps.db, deps.orgId),
    pausedBy: settings?.pausedBy ?? null,
    pausedAt: settings?.pausedAt ? settings.pausedAt.toISOString() : null,
    dailyCapMinor: effectiveDailyCap(cap.capMinor, limits).toString(),
    limits: { perPaymentMinor: limits.per_payment.toString(), dailyMinor: limits.daily.toString(), monthlyMinor: limits.monthly.toString(), days: Number(limits.days) },
    pendingDailyCapMinor: cap.pending ? cap.pending.capMinor.toString() : null,
    dailyUsedMinor: used.toString(),
    allowance,
    defaults: ALLOWANCE_DEFAULTS,
  };
}

/** The kill switch: one owner pauses every automatic payment for the business, at once. The next automatic run comes to the owners instead. */
export async function pauseAutomatic(deps: ScheduleDeps, actor: Actor): Promise<{ ok: true; paused: true } | Fail> {
  if (!isOwner(actor)) return ownersOnly('pause automatic payments');
  const now = deps.now();
  await saveSettings(deps.db, deps.orgId, { autoPaused: true, pausedBy: actor.userId, pausedAt: now }, now);
  await recordAuthorityEvent(deps.db, { orgId: deps.orgId, actorUserId: actor.userId, action: 'automatic_payments_paused', ref: null, detail: {}, now: deps.now });
  void deps
    .notify({
      kind: 'paused',
      orgId: deps.orgId,
      businessName: await businessName(deps),
      scheduleId: null,
      scheduleName: 'Automatic payments',
      runId: null,
      mode: 'auto',
      dueAtMs: null,
      totalMinor: '0',
      feeMinor: '0',
      itemCount: 0,
      reason: null,
      by: await nameOfUser(deps.db, actor.userId),
      path: SCHEDULED_PATH,
    })
    .catch(() => undefined);
  return { ok: true, paused: true };
}

export async function resumeAutomatic(deps: ScheduleDeps, actor: Actor): Promise<{ ok: true; paused: false } | Fail> {
  if (!isOwner(actor)) return ownersOnly('turn automatic payments back on');
  const now = deps.now();
  await saveSettings(deps.db, deps.orgId, { autoPaused: false, pausedBy: null, pausedAt: null }, now);
  await recordAuthorityEvent(deps.db, { orgId: deps.orgId, actorUserId: actor.userId, action: 'automatic_payments_resumed', ref: null, detail: {}, now: deps.now });
  return { ok: true, paused: false };
}

/**
 * The warning window before the first automatic payment of a run, in whole
 * minutes from 0 to 60 (10 unless an owner says otherwise): an owner's own
 * change, in force at once with no cooldown, recorded on the owners' trail. A
 * run's window is fixed when its notice goes out, so this never moves a start
 * that was announced; it applies to the next run that starts.
 */
export async function setGraceWindow(deps: ScheduleDeps, actor: Actor, minutes: unknown): Promise<{ ok: true; graceMinutes: number } | Fail> {
  if (!isOwner(actor)) return ownersOnly('set the warning window for automatic payments');
  const m = parseGraceMinutes(minutes);
  if (m === null) return fail(400, 'bad_grace', 'Choose a whole number of minutes from 0 to 60. 0 means no warning window.');
  const now = deps.now();
  await saveSettings(deps.db, deps.orgId, { graceMinutes: m }, now);
  await recordAuthorityEvent(deps.db, { orgId: deps.orgId, actorUserId: actor.userId, action: 'automatic_grace_changed', ref: null, detail: { minutes: m }, now: deps.now });
  return { ok: true, graceMinutes: m };
}

export type { AllowanceInput };

/**
 * Ask the owners to sign an allowance to the scheduled payer (through the same
 * signed request flow as a spending rule): a per-payment maximum, a monthly
 * cap on chain, an expiry, and a daily limit Splash's server holds runs to.
 * It is revocable and expiring; it works only for recipients the owners
 * verified. The request goes to the owners' wallet; nothing is in force until
 * their passkeys sign it.
 */
export async function requestAllowance(deps: ScheduleDeps, actor: Actor, input: AllowanceInput): Promise<{ ok: true; request: RequestView; summary: AutomaticSummary } | Fail> {
  if (!isOwner(actor)) return ownersOnly('give Splashz an allowance to pay automatically');
  // What was typed is read one way, here and on the page; the request and the summary are both built from `form`.
  const { form, problems } = parseAllowanceInput(input);
  if (problems.length > 0) return fail(400, 'bad_allowance', problems.join(' '), { problems });
  // The business's own limits (Settings, Limits): a standard, a lower one the owners chose, or a higher one Splash approved and whose notice has passed.
  const overLimit = allowanceLimitProblems(form, await currentLimits(deps.db, deps.orgId, deps.now));
  if (overLimit.length > 0) return fail(400, 'above_limit', overLimit.join(' '), { problems: overLimit });
  const payer = await deps.payer();
  if (!payer.ok) return fail(409, 'payer_unavailable', 'Automatic payments are not switched on for your business here yet, so there is nothing to give an allowance to.');
  const sc = await spendOf(deps);
  if (!sc) return fail(503, 'spending_rules_unavailable', 'Spending rules are not set up for your business here, so an allowance cannot be asked for.');
  const members = await deps.walletMembers();
  if (!members.ok) return fail(members.status, members.code, members.error);
  const nowMs = deps.now().getTime();
  const rule = allowanceRule(form, payer.payer.address, nowMs);

  // The summary the owners read is built here from the schedules as they are NOW, the same form and the same clock as the rule, and
  // checked against the rule itself. What the owner confirmed on the page is a digest of the summary the page showed: if the server's
  // differs (a payee added, an amount changed, a limit retyped, the day turned), nothing is asked and the owner sees the new one.
  const rows = await listSchedules(deps.db, deps.orgId);
  const views: Parameters<typeof paymentsOfSchedules>[0] = [];
  for (const r of rows) {
    const live = r.mode === 'auto' && r.status === 'active';
    views.push({ name: r.name, mode: r.mode as ScheduleMode, status: r.status as ScheduleStatus, nextDueAt: r.nextDueAt ? r.nextDueAt.toISOString() : null, cadence: r.cadence as Cadence, cadenceText: cadenceSummary(r.cadence as Cadence, r.firstDueAt.getTime()), firstDueAt: r.firstDueAt.toISOString(), items: live ? await itemViewsOf(deps.db, deps.orgId, r) : [] });
  }
  const { payments, schedules, firstPaymentMs } = paymentsOfSchedules(views);
  const summary = automaticSummary({ payments, schedules, form, graceMinutes: await graceMinutesOf(deps.db, deps.orgId), nowMs, firstPaymentMs });
  if (summary.perPaymentMinor !== rule.perPaymentMaxMinor.toString() || summary.monthlyMinor !== rule.cap.limitMinor.toString() || BigInt(summary.endsAtMs) !== rule.expiresAtMs) {
    return fail(500, 'summary_mismatch', 'The summary and the allowance did not agree, so nothing was asked. Try again.');
  }
  const confirmed = typeof input.summaryDigest === 'string' && /^[0-9a-f]{64}$/.test(input.summaryDigest) ? input.summaryDigest : null;
  if (!confirmed) return fail(400, 'summary_not_confirmed', 'Check the summary first: the request has to carry the summary you confirmed. Nothing was asked.');
  const digest = await summaryDigest(summary);
  if (confirmed !== digest) {
    return fail(409, 'summary_changed', 'Something changed while you were reading the summary, so nothing was asked. Read the new summary and confirm it again.', { summary, digest });
  }

  const args = { orgId: deps.orgId, requestedBy: actor.userId, wallet: members.members, rule, summaryText: { headline: summary.headline, lines: summary.lines } };
  let opened = await issueSpendingRule(sc, args);
  // An allowance already exists: change it (revoke and reissue in one signed request), keeping what was spent.
  if (!opened.ok && opened.code === 'rule_exists') opened = await changeSpendingRule(sc, args);
  if (!opened.ok) return fail(opened.status, opened.code, opened.error, 'details' in opened ? (opened.details as Record<string, unknown> | undefined) : undefined);
  // The daily limit asked for waits with this request: it applies when the owners have signed, and not before.
  await saveSettings(deps.db, deps.orgId, { pendingDailyCapMinor: form.dailyMinor, pendingCapRequestId: opened.request.id }, deps.now());
  await recordAuthorityEvent(deps.db, { orgId: deps.orgId, actorUserId: actor.userId, action: 'automatic_allowance_requested', ref: opened.request.id, detail: { perPaymentMinor: form.perPaymentMinor.toString(), dailyMinor: form.dailyMinor.toString(), monthlyMinor: form.monthlyMinor.toString(), days: form.expiresInDays }, now: deps.now });
  return { ok: true, request: opened.request, summary };
}

/** Ask the owners to sign the allowance's end. Taking effect when the owners sign; the kill switch and "ask me first" take effect at once. */
export async function revokeAllowance(deps: ScheduleDeps, actor: Actor): Promise<{ ok: true; request: RequestView } | Fail> {
  if (!isOwner(actor)) return ownersOnly('take back the allowance for automatic payments');
  const payer = await deps.payer();
  if (!payer.ok) return fail(409, 'payer_unavailable', 'Automatic payments are not switched on for your business here yet.');
  const sc = await spendOf(deps);
  if (!sc) return fail(503, 'spending_rules_unavailable', 'Spending rules are not set up for your business here.');
  const members = await deps.walletMembers();
  if (!members.ok) return fail(members.status, members.code, members.error);
  const opened = await revokeSpendingRule(sc, { orgId: deps.orgId, requestedBy: actor.userId, wallet: members.members, spender: payer.payer.address });
  if (!opened.ok) return fail(opened.status, opened.code, opened.error);
  await recordAuthorityEvent(deps.db, { orgId: deps.orgId, actorUserId: actor.userId, action: 'automatic_allowance_revoke_requested', ref: opened.request.id, detail: {}, now: deps.now });
  return { ok: true, request: opened.request };
}

/** Is this person an owner of this business now? The runner asks it of a schedule's creator at every automatic run. */
export async function isOwnerOf(db: DrizzleDb, orgId: string, userId: string): Promise<boolean> {
  const [m] = await db.select({ role: memberships.role }).from(memberships).where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId))).limit(1);
  return m?.role === 'admin';
}

export { listOrgOwners, sha as scheduleHash, nameOfUser, businessName, spendOf };
