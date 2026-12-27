/**
 * Batch payouts (v2 Phase 3, brief 5.6): up to BATCH_MAX_PAYMENTS payments from
 * the Splash Wallet in ONE transaction the owners sign once.
 *
 *   Upload     a sheet of recipient, amount and reference (lib/batch/sheet.ts).
 *   Review     every row is matched to a recipient THIS business already saved
 *              (or to a business on Splash by its registered name), screened,
 *              priced from the schedule on chain, and given its own error. A
 *              sheet is untrusted data: it can never introduce a payee, an
 *              account or a fee.
 *   Approve    the owners' multisig signs the whole batch once. A batch a staff
 *              member prepared waits for an owner to start the signatures.
 *              A batch scheduled to run later under a rule is not carried out
 *              on this server yet (BATCH_SCHEDULE_WIRED), and says so.
 *   Send       the signed transaction is submitted at the threshold: all the
 *              payments, or none.
 *   Receipts   one receipt per payment (lib/server/batch-receipts.ts).
 *
 * What must hold, and where:
 *   - Idempotent by the batch's intent id (the client's key, unique per
 *     business): the same key with the same batch answers the batch already
 *     made, the same key with another batch is a 409, two requests racing on
 *     one key make one batch. A retry is answered from the stored batch before
 *     anything is checked again (the batch is its normalised cells), so it still
 *     answers once a recipient, a fee or the balance has moved. Each row's
 *     payment reference is unique per business, which only stops one row being
 *     stored twice.
 *   - The same sheet under a NEW intent id is a new batch on purpose, so the
 *     review compares every row (address, amount, reference) with the rows of
 *     this business's batches of the last DUPLICATE_WINDOW_DAYS days that have
 *     not lapsed or failed, and the batch is made only when the person has said
 *     yes to the repeats (`confirmDuplicates`). Batches already out for
 *     signatures are counted against the wallet balance.
 *   - A Splash business a sheet names only by its registered name is a payee
 *     nobody on the team has saved: it is shown with its full address and
 *     country, and the batch is made only once the person has confirmed it
 *     (`confirmNewPayees`).
 *   - The fee shown is the batch's fee bound: a fee above it is refused with
 *     the new fee (`fee_changed`), a bound above the ceiling is refused, and
 *     every row's fee comes from `deps.splashFee` (the schedule on chain).
 *   - The review is done again, by the server, at creation and again when the
 *     signatures are started: nothing the page sent about a row is believed.
 *   - Every read and write takes the org from the caller. Another business's
 *     recipient, batch or receipt reads as absent.
 *   - The sealed audit bundle is made here and fails closed in production
 *     (lib/server/payment-record.ts); no stand-in is ever anchored.
 *   - Splash's own addresses and the business's own wallet are never paid in a
 *     batch.
 *
 * Every recipient type (Sky, 20 Dec 2026: "add all types to batch"). A row is
 * paid on one of two rails, and the review says which:
 *   batch    a Splash business or a saved Sui wallet: inside the owners' ONE
 *            Sui transaction, as before (all of these, or none).
 *   single   an exchange account or a bank account: its own payment through
 *            Transfer's server path, linked to the batch row, made when an
 *            owner starts the batch. One transaction cannot carry them: an
 *            exchange payment is signed only once its own Travel Rule message
 *            is with the provider (lib/server/payment-compliance-gate.ts), and
 *            a bank payout instructs the partner first and is its own
 *            composed transaction (lib/server/partner-payouts.ts). So a batch
 *            can be partly paid: each single row keeps its own status, its own
 *            receipt (Transfer's or the payout's) and its own failure in words.
 *   Each single row meets exactly the checks a single Transfer of its type
 *   meets: an exchange row is screened and needs the Travel Rule details
 *   (the business's verified KYB and registered address, the recipient's
 *   exchange and country) before it can be in a batch, and its message is
 *   sent for that row before the row can be signed; a bank row is paid only
 *   while bank payouts are open (`deps.bank`, the launch scope), with the
 *   partner's quote and the batch's declaration (purpose and source of
 *   funds), otherwise it is shown as opening Q1 2027 and blocked. USDC to
 *   another chain is recognised and blocked with Transfer's own reason: no
 *   bridge adapter is registered, so Transfer does not pay it either.
 */
import { createHash, randomUUID } from 'node:crypto';

import { and, asc, desc, eq, gte, inArray } from 'drizzle-orm';
import { isValidSuiAddress, normalizeSuiAddress } from '@mysten/sui/utils';

import { typedAsName } from '../business-name.ts';
import { kybCases, organizations, suppliers, walletBatches, walletBatchRows, walletSigningRequests, walletTransfers } from '../db/schema.ts';
import { BATCH_MAX_PAYMENTS, PROBLEM_TEXT, problemsOf, type SheetRow } from '../batch/sheet.ts';
import { FEE_CEILING_BPS, BPS_DENOM } from '../fees/schedule.ts';
import { MOVE_KIND } from '../recipients/wallet-recipients.ts';
import { parseAmountMinor, U64_MAX } from '../transfer/plan.ts';
import { PURPOSE_OPTIONS, SOURCE_OPTIONS } from '../transfer/payee.ts';
import { blockedReason } from '../transfer/recipient-state.ts';
import { validClientKey } from '../funding/wallet-funding.ts';
import { recipientPayable, requestWalletBatch, type WalletMembers } from './business-wallet.ts';
import { readRequestForSigner, type RequestView } from './wallet-signing.ts';
import { declinersOfRequests, endedByPeople } from './wallet-signing-store.ts';
import type { Decliners } from '../team/declined-by.ts';
import { createTransfer, getTransfer, resolvePayee, isUniqueViolation, maskAddress, TRANSFER_INTENT_LIFETIME_MS, TRANSFER_SETTLE_WINDOW_MS, type PayeeInput, type TransferDeps } from './wallet-transfers.ts';
import { travelRuleProviderFor } from './exchange-disclosure.ts';
import { KYB_VERIFIED, payerOf } from './exchange-payment-compliance.ts';
import { buildPaymentTrail } from './payment-trail.ts';

/** A batch to run later under a rule (splash_spend, the operator named as executor by an owner) is not built on this server yet. */
export const BATCH_SCHEDULE_WIRED = false;

export type BatchFailure = { ok: false; status: number; code: string; error: string; feeMinor?: string; rows?: RowReview[] };
const fail = (status: number, code: string, error: string, more: { feeMinor?: string; rows?: RowReview[] } = {}): BatchFailure => ({ ok: false, status, code, error, ...more });

type Refusal = { ok: false; status: number; code: string; error: string };

/** A business's saved bank account, as the payout partners hold it (lib/server/partner-payouts.ts BeneficiaryView). */
export type BatchBankAccount = { id: string; holderName: string; label: string; country: string; currency: string; last4: string; status: string };

/**
 * Bank payouts, as Transfer makes them (lib/server/partner-payouts.ts), for a batch row. Absent, or `open()` false (the launch
 * scope), and a bank row is shown as opening Q1 2027 and is not paid.
 */
export type BankRail = {
  open: () => boolean;
  accounts: () => Promise<BatchBankAccount[]>;
  /** The partner's quote: Splash's fee (the bank-payout kind, from the schedule on chain) and what the supplier receives. */
  quote: (beneficiaryId: string, amountMinor: bigint) => Promise<{ ok: true; feeMinor: bigint; feesOn: boolean; receiveMinor: bigint; currency: string } | Refusal>;
  /** createPartnerPayout: the partner is instructed first, then the owners are asked to sign this payout on its own. */
  pay: (
    userId: string,
    input: { clientKey: string; beneficiaryId: string; amountMinor: bigint; acceptedReceiveMinor: bigint; maxFeeMinor: bigint; purposeCode: string; sourceOfFunds: string; remittanceInfo: string | null },
  ) => Promise<{ ok: true; payoutId: string } | Refusal>;
  /** Where a payout stands (lib/payouts/withdrawal-rules.ts WithdrawalStatus), or null when it reads as absent. */
  status: (payoutId: string) => Promise<{ status: string; failure: string | null } | null>;
};

export type BatchDeps = TransferDeps & {
  /** What the wallet can spend now (USDC minor units), or null when it cannot be read. Absent: the balance is not checked here. */
  walletBalance?: () => Promise<bigint | null>;
  /** Tells the owners a staff member's batch is waiting. A notice that does not go out does not undo the batch. */
  notifyBatch?: (n: { batchId: string; rowCount: number; totalMinor: bigint; requestedBy: string }) => Promise<void>;
  /** Bank payouts for bank rows. Absent: bank rows are not open. */
  bank?: BankRail;
  /**
   * Send the owners' Travel Rule message for an exchange row's own payment (lib/server/exchange-payment-compliance.ts
   * travelRuleForPayment), by its signing request. Absent: the message is not sent here, the row says so, and the payment
   * is not signed until it has gone (the signing gate holds it).
   */
  sendTravelRule?: (input: { signingRequestId: string; purpose: string | null; createdBy: string }) => Promise<{ ok: true } | Refusal>;
};

/** Where a row is paid: in the owners' one Sui transaction, or as its own payment linked to the batch. */
export type BatchRail = 'batch' | 'single';

/** Names no currency: which ones open first is said in one place only (lib/server/help-facts.ts). */
export const BANK_ROW_CLOSED_TEXT = 'Bank payouts open in Q1 2027, so this row cannot be paid yet. Remove it, or pay this supplier another way.';

export type RowReview = {
  line: number;
  recipient: string;
  amount: string;
  reference: string;
  ok: boolean;
  code: string | null;
  error: string | null;
  payee: {
    kind: 'splash_business' | 'self_custody' | 'exchange' | 'bank';
    name: string;
    masked: string;
    /** The Sui address paid. Empty for a bank row (the partner's deposit address is the business's own, chosen at payment). */
    address: string;
    country: string | null;
    recipientId: string | null;
    businessId: string | null;
    beneficiaryId?: string | null;
  } | null;
  /** Where the row is paid; null for a row that cannot be paid. */
  rail: BatchRail | null;
  /** A recipient type that is recognised but not open: when it opens, in the dashboard's own status words. */
  opens: 'Q1 2027' | 'Soon' | null;
  /** A bank row: what the partner's quote says the supplier receives, in local minor units. */
  receive: { minor: string; currency: string } | null;
  /** A Splash business found by the registered name in the sheet, not one this business saved: it must be confirmed. */
  newPayee: boolean;
  /** The earlier batch that already pays this same recipient, amount and reference, or null. */
  duplicateOf: { batchId: string; position: number } | null;
  amountMinor: string | null;
  feeMinor: string | null;
  feeKind: number | null;
};

export type BatchReview = {
  rows: RowReview[];
  okCount: number;
  errorCount: number;
  totalMinor: string;
  feeMinor: string;
  feesOn: boolean;
  /** Exactly the fee shown: send it back as `maxFeeMinor`. */
  maxFeeMinor: string;
  totalDebitMinor: string;
  maxPayments: number;
  /** Rows that repeat a payment of a batch already made or out for signatures. */
  duplicateCount: number;
  /** Rows paying a Splash business the sheet named by its registered name. */
  newPayeeCount: number;
  /** Cleared rows paid in the owners' one transaction, and cleared rows paid each as its own payment. */
  batchCount: number;
  singleCount: number;
  /** Cleared bank rows: the batch then needs its declaration (`purposeCode`, `sourceOfFunds`). */
  bankCount: number;
  balance: { state: 'ok'; usdcMinor: string; shortByMinor: string; heldMinor: string } | { state: 'unknown' };
  /** Nothing is wrong with any row, and there is at least one. */
  ready: boolean;
};

export type BatchStatus = 'prepared' | 'awaiting_signatures' | 'on_the_way' | 'settled' | 'failed' | 'expired' | 'declined' | 'withdrawn';

export type BatchView = {
  id: string;
  label: string | null;
  status: BatchStatus;
  rowCount: number;
  totalMinor: string;
  feeMinor: string;
  signingRequestId: string | null;
  requestedBy: string;
  createdAt: string;
  /** Present only when the owners declined it: who, by the signing request's own record, plain names in the order they declined. Said by lib/team/declined-by.ts. */
  declinedBy?: Decliners;
  /** A bank row's declaration, when the batch has one. */
  declaration: { purposeCode: string; sourceOfFunds: string } | null;
  rows: Array<{
    position: number;
    paymentRef: string;
    payeeKind: string;
    payeeName: string;
    payeeMasked: string | null;
    address: string;
    payeeCountry: string | null;
    amountMinor: string;
    feeMinor: string;
    feeKind: number;
    reference: string | null;
    rail: BatchRail;
    /** This row's own status: the batch transaction's for a batch row, its own payment's for a single row. */
    status: BatchStatus;
    /** A single row's own payment (a transfer or a bank payout), once made: its receipt is read by this id. */
    linkedId: string | null;
    /** Why a single row was not made, or why it waits, in words. */
    failure: string | null;
  }>;
};

type BatchRow = typeof walletBatches.$inferSelect;
type RowRow = typeof walletBatchRows.$inferSelect;

const sha = (text: string) => createHash('sha256').update(text).digest();

/** How far back a repeated payment is looked for. */
export const DUPLICATE_WINDOW_DAYS = 30;
const ownerError = 'Only an owner starts the signatures for a batch.';

function digitsOf(value: unknown): bigint | null {
  const s = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^\d{1,20}$/.test(s)) return null;
  const n = BigInt(s);
  return n <= U64_MAX ? n : null;
}

// ─── Review ─────────────────────────────────────────────────────────────────

type Saved = {
  id: string;
  name: string;
  legalName: string | null;
  walletAddress: string | null;
  destinationAddress: string | null;
  deliveryKind: string;
  exchangeId: string | null;
  country: string | null;
  addressCountry: string | null;
};

async function savedRecipients(deps: BatchDeps): Promise<Saved[]> {
  const rows = await deps.db
    .select({
      id: suppliers.id,
      name: suppliers.name,
      legalName: suppliers.legalName,
      walletAddress: suppliers.walletAddress,
      destinationAddress: suppliers.destinationAddress,
      deliveryKind: suppliers.deliveryKind,
      exchangeId: suppliers.exchangeId,
      country: suppliers.country,
      addressCountry: suppliers.addressCountry,
    })
    .from(suppliers)
    .where(eq(suppliers.orgId, deps.orgId));
  return rows;
}

const same = (a: string | null | undefined, b: string) => (a ?? '').trim().toLowerCase() === b.trim().toLowerCase();

type CellMatch = { ok: true; payee: PayeeInput; byName: boolean; saved: Saved | null } | { ok: true; bank: BatchBankAccount } | { ok: false; code: string; error: string; opens?: 'Q1 2027' | 'Soon' };

/** Bank payouts are open for this batch: the rail is wired and the launch scope has them. */
const bankOpen = (deps: BatchDeps) => Boolean(deps.bank && deps.bank.open());

/** A saved recipient the sheet names that is a bank account: paid only as a saved bank account, and only while bank payouts are open. */
async function bankFromSaved(deps: BatchDeps, s: Saved): Promise<CellMatch> {
  if (!bankOpen(deps)) return { ok: false, code: 'bank_payouts_not_open', error: BANK_ROW_CLOSED_TEXT, opens: 'Q1 2027' };
  const accounts = (await (deps.bank as BankRail).accounts()).filter((a) => a.status !== 'revoked' && (same(a.holderName, s.legalName || s.name) || same(a.holderName, s.name)));
  if (accounts.length === 1) return { ok: true, bank: accounts[0] };
  if (accounts.length > 1) return { ok: false, code: 'ambiguous_recipient', error: 'More than one saved bank account is held in this name. Name the account by its label instead.' };
  return { ok: false, code: 'use_payout_route', error: "This supplier has no bank account saved for payouts yet. Add their bank account in Recipients, then name it in the sheet." };
}

/** What one cell of the sheet names: a recipient this business saved, a bank account it saved, or a business on Splash. Never anything else. */
async function payeeFromCell(deps: BatchDeps, saved: Saved[], cell: string): Promise<CellMatch> {
  const asAddress = /^0x/i.test(cell.trim());
  // USDC on another chain is saved with the destination chain's own address, which is not a Sui address.
  if (asAddress) {
    const chainHit = saved.filter((s) => s.deliveryKind === 'CROSS_CHAIN' && s.destinationAddress && same(s.destinationAddress, cell));
    if (chainHit.length === 1) return { ok: true, payee: { kind: 'recipient', recipientId: chainHit[0].id }, byName: false, saved: chainHit[0] };
  }
  if (asAddress) {
    let address: string;
    try {
      address = normalizeSuiAddress(cell.trim());
    } catch {
      return { ok: false, code: 'bad_address', error: 'That is not a valid Sui address.' };
    }
    if (!isValidSuiAddress(address)) return { ok: false, code: 'bad_address', error: 'That is not a valid Sui address.' };
    const hit = saved.filter((s) => s.walletAddress && normalizeSuiAddress(s.walletAddress) === address);
    if (hit.length === 1) return { ok: true, payee: { kind: 'recipient', recipientId: hit[0].id }, byName: false, saved: hit[0] };
    if (hit.length > 1) return { ok: false, code: 'ambiguous_recipient', error: 'More than one saved recipient has this address. Fix it in Recipients.' };
    return { ok: false, code: 'recipient_not_saved', error: 'This address is not one of your saved recipients. A batch pays only recipients you have saved and Splashz has screened: add it in Recipients first.' };
  }
  const hits = saved.filter((s) => same(s.name, cell) || same(s.legalName, cell));
  if (hits.length === 1) return hits[0].deliveryKind === 'BANK' ? bankFromSaved(deps, hits[0]) : { ok: true, payee: { kind: 'recipient', recipientId: hits[0].id }, byName: false, saved: hits[0] };
  if (hits.length > 1) return { ok: false, code: 'ambiguous_recipient', error: 'More than one saved recipient has this name. Use the wallet address instead.' };
  // A bank account the business saved for payouts, by its holder's name or its label: only while bank payouts are open.
  if (bankOpen(deps)) {
    const accounts = (await (deps.bank as BankRail).accounts()).filter((a) => a.status !== 'revoked' && (same(a.holderName, cell) || same(a.label, cell)));
    if (accounts.length === 1) return { ok: true, bank: accounts[0] };
    if (accounts.length > 1) return { ok: false, code: 'ambiguous_recipient', error: 'More than one saved bank account has this name. Name the account by its label instead.' };
  }
  if (cell.trim().length >= 3) {
    const found = (await deps.searchBusinesses(cell.trim().slice(0, 80))).filter((b) => b.id !== deps.orgId && (same(b.name, cell) || typedAsName(cell)));
    if (found.length === 1) return { ok: true, payee: { kind: 'splash_business', businessId: found[0].id }, byName: true, saved: null };
  }
  return { ok: false, code: 'recipient_not_found', error: 'No saved recipient or Splashz business has this name. A batch pays only recipients you have saved: add it in Recipients first.' };
}

/**
 * What the owners' Travel Rule message for an exchange row needs, read now: the provider, the business's verified KYB and
 * registered address, and the recipient's exchange and country (the same facts travelRuleForPayment reads). Null when the
 * message can be sent; otherwise why not, in the words a single payment would be refused with. Reads only.
 */
async function travelRuleDetailsMissing(deps: BatchDeps, s: Saved): Promise<{ code: string; error: string } | null> {
  const provider = travelRuleProviderFor(deps);
  if (!provider.ok) return { code: provider.code, error: provider.error };
  if (!s.exchangeId) return { code: 'travel_rule_details_missing', error: "This exchange recipient has no exchange saved, so its Travel Rule message cannot be sent. Open it in Recipients and choose the exchange." };
  if (!(s.addressCountry || s.country)) return { code: 'travel_rule_details_missing', error: "This exchange recipient's country is missing, so its Travel Rule message cannot be sent. Open it in Recipients and finish its details." };
  const payer = await payerOf(deps.db, deps.orgId);
  if (!payer?.country) return { code: 'travel_rule_details_missing', error: "The business's registered address is not complete, so no Travel Rule message can be sent for an exchange row. Complete it first." };
  const [kyb] = await deps.db.select({ applicant: kybCases.sumsubApplicantId }).from(kybCases).where(eq(kybCases.orgId, deps.orgId)).orderBy(desc(kybCases.updatedAt)).limit(1);
  if (!kyb?.applicant || !KYB_VERIFIED.has(payer.kybLifecycle ?? '')) {
    return { code: 'travel_rule_details_missing', error: "The business's verification is not approved yet, so no Travel Rule message can be sent for an exchange row." };
  }
  return null;
}

/** The text a single Transfer gives a recipient on another chain (lib/transfer/recipient-state.ts), for the batch. */
const CROSS_CHAIN_ROW_TEXT = blockedReason({ deliveryKind: 'CROSS_CHAIN' }) as string;

const DECLARATION_PURPOSES = new Set(PURPOSE_OPTIONS.map((o) => o.code));
const DECLARATION_SOURCES = new Set(SOURCE_OPTIONS.map((o) => o.code));

/** The key a stored or reviewed row is compared by for repeats: the Sui address, or the bank account. */
const repeatKey = (where: { address: string; beneficiaryId?: string | null }, amount: bigint, reference: string | null | undefined) =>
  `${where.beneficiaryId ? `bank:${where.beneficiaryId}` : normalizeSuiAddress(where.address)}|${amount}|${reference ?? ''}`;

type Earlier = { rows: Map<string, { batchId: string; position: number }>; heldMinor: bigint };

/**
 * What this business's earlier batches (of the last DUPLICATE_WINDOW_DAYS days,
 * not failed or lapsed) already pay, and how much the ones still out for
 * signatures hold of the wallet. A repeated sheet under a new intent id would
 * otherwise be a second batch that pays everything again.
 */
async function earlierBatches(deps: BatchDeps): Promise<Earlier> {
  const since = new Date(deps.now().getTime() - DUPLICATE_WINDOW_DAYS * 86_400_000);
  const batches = await deps.db.select().from(walletBatches).where(and(eq(walletBatches.orgId, deps.orgId), gte(walletBatches.createdAt, since))).orderBy(asc(walletBatches.createdAt)).limit(200);
  const live: string[] = [];
  let held = 0n;
  for (const b of batches) {
    const linked = await withLink(deps, b);
    const status = await requestStatusOf(deps, linked);
    if (status === 'failed' || status === 'expired' || status === 'declined' || status === 'withdrawn') continue;
    live.push(b.id);
    if (status === 'awaiting_signatures' || status === 'on_the_way') held += b.totalAmountMinor + b.totalMaxFeeMinor;
  }
  const rows = new Map<string, { batchId: string; position: number }>();
  if (live.length > 0) {
    const stored = await deps.db.select().from(walletBatchRows).where(and(eq(walletBatchRows.orgId, deps.orgId), inArray(walletBatchRows.batchId, live))).orderBy(asc(walletBatchRows.createdAt), asc(walletBatchRows.position));
    for (const r of stored) {
      const key = repeatKey(r, r.amountMinor, r.reference);
      if (!rows.has(key)) rows.set(key, { batchId: r.batchId, position: r.position });
    }
  }
  return { rows, heldMinor: held };
}

const rowFail = (row: SheetRow, code: string, error: string, opens: RowReview['opens'] = null): RowReview => ({
  line: row.line,
  recipient: row.recipient,
  amount: row.amount,
  reference: row.reference,
  ok: false,
  code,
  error,
  payee: null,
  rail: null,
  opens,
  receive: null,
  newPayee: false,
  duplicateOf: null,
  amountMinor: null,
  feeMinor: null,
  feeKind: null,
});

/**
 * Every row of a sheet, checked: its cells, its payee, its screening, its fee.
 * Reads only: nothing is stored, and nothing in a cell is read as an instruction.
 */
export async function reviewBatch(deps: BatchDeps, actor: { userId: string; role: string }, sheet: SheetRow[]): Promise<{ ok: true; review: BatchReview } | BatchFailure> {
  if (actor.role !== 'OWNER' && actor.role !== 'MAKER' && actor.role !== 'APPROVER') return fail(403, 'cannot_pay', 'Viewers can look at payments but cannot make them.');
  if (sheet.length === 0) return fail(400, 'empty_sheet', 'The sheet has no rows. Add at least one payment.');
  if (sheet.length > BATCH_MAX_PAYMENTS) return fail(400, 'too_many_rows', `A batch pays at most ${BATCH_MAX_PAYMENTS} recipients, and this sheet has ${sheet.length}. Split it into smaller batches.`);

  const members = await deps.walletMembers();
  const own = members.ok ? normalizeSuiAddress(members.address) : null;
  const splash = (await deps.splashAddresses()).map((a) => normalizeSuiAddress(a));
  const saved = await savedRecipients(deps);
  const earlier = await earlierBatches(deps);
  const seen = new Set<string>();
  const out: RowReview[] = [];
  let total = 0n;
  let fees = 0n;
  let feesOn = true;

  for (const row of sheet) {
    const problems = problemsOf(row);
    if (problems.length > 0) {
      out.push(rowFail(row, problems[0], PROBLEM_TEXT[problems[0]]));
      continue;
    }
    const amount = parseAmountMinor(row.amount) as bigint;
    const cell = await payeeFromCell(deps, saved, row.recipient);
    if (!cell.ok) {
      out.push(rowFail(row, cell.code, cell.error, cell.opens ?? null));
      continue;
    }
    if ('bank' in cell) {
      // A bank row: Transfer's bank payout, quoted by the partner now. Its fee is Splash's bank-payout fee from the schedule on chain.
      const account = cell.bank;
      const dupKey = repeatKey({ address: '', beneficiaryId: account.id }, amount, row.reference);
      if (seen.has(dupKey)) {
        out.push(rowFail(row, 'duplicate_row', 'This payment appears twice in the sheet: the same recipient, amount and reference. Remove one.'));
        continue;
      }
      const quote = await (deps.bank as BankRail).quote(account.id, amount);
      if (!quote.ok) {
        out.push(rowFail(row, quote.code, quote.error));
        continue;
      }
      feesOn = quote.feesOn;
      seen.add(dupKey);
      total += amount;
      fees += quote.feeMinor;
      out.push({
        line: row.line,
        recipient: row.recipient,
        amount: row.amount,
        reference: row.reference,
        ok: true,
        code: null,
        error: null,
        payee: { kind: 'bank', name: account.holderName, masked: `··${account.last4}`, address: '', country: account.country, recipientId: null, businessId: null, beneficiaryId: account.id },
        rail: 'single',
        opens: null,
        receive: { minor: quote.receiveMinor.toString(), currency: account.currency },
        newPayee: false,
        duplicateOf: earlier.rows.get(dupKey) ?? null,
        amountMinor: amount.toString(),
        feeMinor: quote.feeMinor.toString(),
        feeKind: MOVE_KIND.BANK_PAYOUT,
      });
      continue;
    }
    if (cell.saved?.deliveryKind === 'CROSS_CHAIN') {
      // Recognised, and blocked with Transfer's own words: no bridge adapter is registered, so no single payment pays it either.
      out.push(rowFail(row, 'cross_chain_not_built', CROSS_CHAIN_ROW_TEXT, 'Soon'));
      continue;
    }
    const resolved = await resolvePayee(deps, cell.payee);
    if ('ok' in resolved) {
      out.push(rowFail(row, resolved.code, resolved.error, resolved.code === 'cross_chain_not_built' ? 'Soon' : null));
      continue;
    }
    if (resolved.kind !== MOVE_KIND.SPLASH_BUSINESS && resolved.kind !== MOVE_KIND.WALLET && resolved.kind !== MOVE_KIND.EXCHANGE) {
      out.push(rowFail(row, 'not_payable_in_a_batch', 'This recipient cannot be paid in a batch. Pay it from Transfer.'));
      continue;
    }
    const address = normalizeSuiAddress(resolved.address);
    if (own && address === own) {
      out.push(rowFail(row, 'own_wallet', "That is this business's own wallet. Pay another recipient."));
      continue;
    }
    if (splash.includes(address)) {
      out.push(rowFail(row, 'splash_controlled_address', 'That address belongs to Splashz, so it cannot be paid as a recipient.'));
      continue;
    }
    const dupKey = repeatKey({ address }, amount, row.reference);
    if (seen.has(dupKey)) {
      out.push(rowFail(row, 'duplicate_row', 'This payment appears twice in the sheet: the same recipient, amount and reference. Remove one.'));
      continue;
    }
    // The screening and the recipient's own rule (v2 §4.6, §4.7): a fresh CLEAR, and a wallet proven (or an exchange account confirmed), as for a single payment.
    const screened = await recipientPayable(deps.ctx, deps.orgId, address, resolved.kind, actor.userId);
    if (screened) {
      out.push(rowFail(row, screened.code, screened.error));
      continue;
    }
    const exchange = resolved.payeeKind === 'exchange';
    if (exchange) {
      // The Travel Rule message goes for this row's own payment before it can be signed: without its details the row is not cleared.
      const missing = await travelRuleDetailsMissing(deps, cell.saved as Saved);
      if (missing) {
        out.push(rowFail(row, missing.code, missing.error));
        continue;
      }
    }
    const fee = await deps.splashFee({ kind: resolved.kind, principalMinor: amount });
    feesOn = fee.feesOn;
    seen.add(dupKey);
    total += amount;
    fees += fee.feeMinor;
    out.push({
      line: row.line,
      recipient: row.recipient,
      amount: row.amount,
      reference: row.reference,
      ok: true,
      code: null,
      error: null,
      payee: { kind: resolved.payeeKind, name: resolved.name, masked: maskAddress(address), address, country: resolved.country, recipientId: resolved.recipientId, businessId: resolved.businessId },
      rail: exchange ? 'single' : 'batch',
      opens: null,
      receive: null,
      newPayee: cell.byName,
      duplicateOf: earlier.rows.get(dupKey) ?? null,
      amountMinor: amount.toString(),
      feeMinor: fee.feeMinor.toString(),
      feeKind: resolved.kind,
    });
  }

  const okCount = out.filter((r) => r.ok).length;
  const errorCount = out.length - okCount;
  let balance: BatchReview['balance'] = { state: 'unknown' };
  if (deps.walletBalance) {
    const have = await deps.walletBalance().catch(() => null);
    if (have !== null) {
      // What batches already out for signatures will take is not free to spend again.
      const need = total + fees + earlier.heldMinor;
      balance = { state: 'ok', usdcMinor: have.toString(), shortByMinor: (need > have ? need - have : 0n).toString(), heldMinor: earlier.heldMinor.toString() };
    }
  }
  return {
    ok: true,
    review: {
      rows: out,
      okCount,
      errorCount,
      totalMinor: total.toString(),
      feeMinor: fees.toString(),
      feesOn,
      maxFeeMinor: fees.toString(),
      totalDebitMinor: (total + fees).toString(),
      maxPayments: BATCH_MAX_PAYMENTS,
      duplicateCount: out.filter((r) => r.duplicateOf).length,
      newPayeeCount: out.filter((r) => r.newPayee).length,
      batchCount: out.filter((r) => r.ok && r.rail === 'batch').length,
      singleCount: out.filter((r) => r.ok && r.rail === 'single').length,
      bankCount: out.filter((r) => r.ok && r.payee?.kind === 'bank').length,
      balance,
      ready: errorCount === 0 && okCount > 0,
    },
  };
}

// ─── The batch ──────────────────────────────────────────────────────────────

/**
 * The batch's own request, found by its dedupe key `batch:<id>` when the stored
 * link is missing or older than the newest request (a link that failed to save
 * after the request opened must not leave a batch reading "prepared" while
 * owners hold a live request). The link is written again, best effort.
 */
async function withLink(deps: Pick<BatchDeps, 'db'>, row: BatchRow): Promise<BatchRow> {
  const [newest] = await deps.db
    .select({ id: walletSigningRequests.id })
    .from(walletSigningRequests)
    .where(and(eq(walletSigningRequests.orgId, row.orgId), eq(walletSigningRequests.dedupeKey, `batch:${row.id}`)))
    .orderBy(desc(walletSigningRequests.createdAt))
    .limit(1);
  if (!newest || newest.id === row.signingRequestId) return row;
  await deps.db.update(walletBatches).set({ signingRequestId: newest.id, updatedAt: new Date() }).where(and(eq(walletBatches.id, row.id), eq(walletBatches.orgId, row.orgId))).catch(() => {});
  return { ...row, signingRequestId: newest.id };
}

async function requestStatusOf(deps: BatchDeps, row: BatchRow): Promise<BatchStatus> {
  if (!row.signingRequestId) return 'prepared';
  const [r] = await deps.db.select({ status: walletSigningRequests.status, error: walletSigningRequests.error }).from(walletSigningRequests).where(and(eq(walletSigningRequests.orgId, row.orgId), eq(walletSigningRequests.id, row.signingRequestId))).limit(1);
  switch (r?.status) {
    case 'collecting': return 'awaiting_signatures';
    case 'submitting':
    case 'unknown': return 'on_the_way';
    case 'executed': return 'settled';
    case 'expired': return 'expired';
    // The sender took the batch back, or the owners declined it: a person's own no, never a failure.
    case 'cancelled': return endedByPeople(r.error);
    default: return 'failed';
  }
}

async function rowsOf(deps: Pick<BatchDeps, 'db'>, orgId: string, batchId: string): Promise<RowRow[]> {
  return deps.db.select().from(walletBatchRows).where(and(eq(walletBatchRows.orgId, orgId), eq(walletBatchRows.batchId, batchId))).orderBy(asc(walletBatchRows.position));
}

/** A bank payout's status (lib/payouts/withdrawal-rules.ts) in the batch's words. */
function payoutStatus(status: string): BatchStatus {
  switch (status) {
    case 'preparing':
    case 'awaiting_signatures': return 'awaiting_signatures';
    case 'sent':
    case 'partner_received': return 'on_the_way';
    case 'paid_out': return 'settled';
    case 'cancelled': return 'withdrawn';
    default: return 'failed';
  }
}

/** A single row's own status: its payment's, once made; failed with its words when it was not made; prepared before an owner starts the batch. */
async function singleStatusOf(deps: BatchDeps, r: RowRow): Promise<{ status: BatchStatus; failure: string | null }> {
  if (!r.linkedId) return { status: r.failure ? 'failed' : 'prepared', failure: r.failure };
  if (r.payeeKind === 'bank') {
    const read = deps.bank ? await deps.bank.status(r.linkedId).catch(() => null) : null;
    if (!read) return { status: 'on_the_way', failure: r.failure };
    return { status: payoutStatus(read.status), failure: read.failure ?? r.failure };
  }
  const transfer = await getTransfer(deps, r.linkedId);
  if (!transfer) return { status: 'failed', failure: r.failure };
  return { status: transfer.status === 'asked_owners' ? 'awaiting_signatures' : transfer.status, failure: r.failure };
}

/**
 * The batch's own status. With rows in the owners' transaction, that transaction's (unchanged). With single rows only, from the
 * rows: waiting while any waits, settled once any is paid and none waits, otherwise failed. Each row carries its own as well.
 */
function overallOf(ptb: BatchStatus | null, singles: BatchStatus[]): BatchStatus {
  if (ptb !== null) return ptb;
  if (singles.length === 0 || singles.every((s) => s === 'prepared')) return 'prepared';
  if (singles.some((s) => s === 'awaiting_signatures' || s === 'prepared')) return 'awaiting_signatures';
  if (singles.some((s) => s === 'on_the_way')) return 'on_the_way';
  if (singles.some((s) => s === 'settled')) return 'settled';
  if (singles.every((s) => s === 'declined')) return 'declined';
  if (singles.every((s) => s === 'withdrawn')) return 'withdrawn';
  return 'failed';
}

async function viewOf(deps: BatchDeps, row: BatchRow): Promise<BatchView> {
  const rows = await rowsOf(deps, row.orgId, row.id);
  const hasPtb = rows.some((r) => r.rail !== 'single');
  const ptbStatus = hasPtb ? await requestStatusOf(deps, row) : null;
  const rowStates = await Promise.all(rows.map((r) => (r.rail === 'single' ? singleStatusOf(deps, r) : Promise.resolve({ status: ptbStatus as BatchStatus, failure: null }))));
  const status = overallOf(ptbStatus, rowStates.filter((_, i) => rows[i].rail === 'single').map((s) => s.status));
  const declinedBy = status === 'declined' && row.signingRequestId ? ((await declinersOfRequests(deps.db, row.orgId, [row.signingRequestId])).get(row.signingRequestId) ?? { names: [], unnamed: 0 }) : status === 'declined' ? { names: [], unnamed: 0 } : null;
  return {
    id: row.id,
    label: row.label,
    status,
    ...(declinedBy ? { declinedBy } : {}),
    rowCount: row.rowCount,
    totalMinor: row.totalAmountMinor.toString(),
    feeMinor: row.totalMaxFeeMinor.toString(),
    signingRequestId: row.signingRequestId,
    requestedBy: row.requestedBy,
    createdAt: row.createdAt.toISOString(),
    declaration: row.purposeCode && row.sourceOfFunds ? { purposeCode: row.purposeCode, sourceOfFunds: row.sourceOfFunds } : null,
    rows: rows.map((r, i) => ({
      position: r.position,
      paymentRef: r.paymentRef,
      payeeKind: r.payeeKind,
      payeeName: r.payeeName,
      payeeMasked: r.payeeMasked,
      address: r.address,
      payeeCountry: r.payeeCountry,
      amountMinor: r.amountMinor.toString(),
      feeMinor: r.maxFeeMinor.toString(),
      feeKind: r.feeKind,
      reference: r.reference,
      rail: r.rail === 'single' ? 'single' : 'batch',
      status: rowStates[i].status,
      linkedId: r.linkedId,
      failure: rowStates[i].failure,
    })),
  };
}

async function getRow(deps: Pick<BatchDeps, 'db' | 'orgId'>, id: string): Promise<BatchRow | null> {
  const [row] = await deps.db.select().from(walletBatches).where(and(eq(walletBatches.orgId, deps.orgId), eq(walletBatches.id, id))).limit(1);
  return row ? withLink(deps, row) : null;
}

async function getByKey(deps: Pick<BatchDeps, 'db' | 'orgId'>, clientKey: string): Promise<BatchRow | null> {
  const [row] = await deps.db.select().from(walletBatches).where(and(eq(walletBatches.orgId, deps.orgId), eq(walletBatches.clientKey, clientKey))).limit(1);
  return row ? withLink(deps, row) : null;
}

export async function getBatch(deps: BatchDeps, id: string): Promise<BatchView | null> {
  const row = await getRow(deps, id);
  return row ? viewOf(deps, row) : null;
}

export async function listBatches(deps: BatchDeps): Promise<BatchView[]> {
  const rows = await deps.db.select().from(walletBatches).where(eq(walletBatches.orgId, deps.orgId)).orderBy(desc(walletBatches.createdAt)).limit(50);
  const out: BatchView[] = [];
  for (const row of rows) out.push(await viewOf(deps, await withLink(deps, row)));
  return out;
}

/**
 * What the batch IS, read from what was SUBMITTED: who (the cell, trimmed and
 * lower-cased), how much (as an amount when it reads as one), the reference,
 * in order. Nothing that was looked up is part of it, so a retry can be
 * answered without reviewing again; the fee bound is not part of it either.
 */
const requestHashOf = (rows: SheetRow[], declaration: { purposeCode: string; sourceOfFunds: string } | null = null) =>
  sha(
    JSON.stringify([
      'batch-cells',
      rows.map((r) => [String(r.recipient ?? '').trim().toLowerCase(), parseAmountMinor(String(r.amount ?? ''))?.toString() ?? String(r.amount ?? '').trim(), String(r.reference ?? '').trim()]),
      // A bank row's declaration is part of what was submitted; a batch without one hashes exactly as before.
      ...(declaration ? [[declaration.purposeCode, declaration.sourceOfFunds]] : []),
    ]),
  ).toString('hex');

/** The declaration a batch with a bank row carries, from the request: only the codes Transfer offers. Null when none was given. */
function declarationOf(input: { purposeCode?: unknown; sourceOfFunds?: unknown }): { purposeCode: string; sourceOfFunds: string } | null {
  const purposeCode = typeof input.purposeCode === 'string' ? input.purposeCode.trim() : '';
  const sourceOfFunds = typeof input.sourceOfFunds === 'string' ? input.sourceOfFunds.trim() : '';
  return DECLARATION_PURPOSES.has(purposeCode) && DECLARATION_SOURCES.has(sourceOfFunds) ? { purposeCode, sourceOfFunds } : null;
}

export type CreateBatchResult = BatchFailure | { ok: true; created: boolean; batch: BatchView; signingRequest: RequestView | null };

export async function createBatch(
  deps: BatchDeps,
  actor: { userId: string; role: string },
  input: {
    clientKey: unknown;
    rows: SheetRow[];
    maxFeeMinor: unknown;
    label?: unknown;
    confirmDuplicates?: unknown;
    confirmNewPayees?: unknown;
    settleWindowMs?: number;
    /** A batch with a bank row: the ISO 20022 purpose code and the source of funds, as Transfer asks them for a bank payout. */
    purposeCode?: unknown;
    sourceOfFunds?: unknown;
  },
  attempt = 0,
): Promise<CreateBatchResult> {
  if (actor.role !== 'OWNER' && actor.role !== 'MAKER' && actor.role !== 'APPROVER') return fail(403, 'cannot_pay', 'Viewers can look at payments but cannot make them.');
  const clientKey = validClientKey(input.clientKey);
  if (!clientKey) return fail(400, 'idempotency_key_required', 'An intent id (8 to 80 letters, digits, - or _) is needed.');
  const rowsIn = Array.isArray(input.rows) ? input.rows : [];
  const declaration = declarationOf(input);
  const requestHash = requestHashOf(rowsIn, declaration);
  // A retry is answered from the batch already made, before anything about the world is read again.
  const prior = await getByKey(deps, clientKey);
  if (prior) return replay(deps, actor, prior, requestHash);

  const maxFee = digitsOf(input.maxFeeMinor);
  if (maxFee === null) return fail(400, 'bad_fee', 'The fee that was shown is needed with the batch.');
  const label = typeof input.label === 'string' && input.label.trim() ? input.label.trim().slice(0, 80) : null;
  if (attempt >= 3) return fail(409, 'in_progress', 'This batch is still being prepared. Wait a moment and try again; nothing is sent twice.');

  const reviewed = await reviewBatch(deps, actor, rowsIn);
  if (!reviewed.ok) return reviewed;
  const { review } = reviewed;
  if (!review.ready) {
    return fail(422, 'rows_have_errors', 'Some rows cannot be paid. Fix or remove them: a batch is signed once, so every row in it must be cleared.', { rows: review.rows });
  }
  const total = BigInt(review.totalMinor);
  const fees = BigInt(review.feeMinor);
  if (maxFee * BPS_DENOM > total * FEE_CEILING_BPS) return fail(400, 'fee_above_ceiling', 'The fee bound is above what Splashz may ever charge on this batch.');
  if (maxFee < fees) return fail(409, 'fee_changed', 'The fee changed since it was shown. Check the new fee and approve again.', { feeMinor: fees.toString() });
  if (review.balance.state === 'ok' && BigInt(review.balance.shortByMinor) > 0n) {
    return fail(409, 'insufficient_balance', 'The wallet does not hold enough for this batch and its fees. Add funds, or remove rows.', { feeMinor: fees.toString() });
  }

  if (review.duplicateCount > 0 && input.confirmDuplicates !== true) {
    return fail(409, 'duplicate_of_earlier_batch', 'Some of these payments are already in a batch you made. Paying them again sends the money twice: check the rows, and confirm if you mean to.', { rows: review.rows });
  }
  if (review.newPayeeCount > 0 && input.confirmNewPayees !== true) {
    return fail(409, 'new_payee_needs_confirmation', 'A business on Splashz is named in this sheet that nobody on your team has saved. Check its name, address and country, and confirm it is the one you mean to pay.', { rows: review.rows });
  }
  if (review.bankCount > 0 && !declaration) {
    return fail(400, 'declaration_required', 'A bank payout says what it is for and where the money comes from. Choose both for the bank rows, then approve again.');
  }

  const id = `wbt_${randomUUID()}`;
  const now = deps.now();
  try {
    await deps.db.transaction(async (tx) => {
      await tx.insert(walletBatches).values({
        id,
        orgId: deps.orgId,
        clientKey,
        requestHash,
        label,
        rowCount: review.rows.length,
        totalAmountMinor: total,
        totalMaxFeeMinor: fees,
        requestedBy: actor.userId,
        purposeCode: review.bankCount > 0 ? (declaration as { purposeCode: string }).purposeCode : null,
        sourceOfFunds: review.bankCount > 0 ? (declaration as { sourceOfFunds: string }).sourceOfFunds : null,
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(walletBatchRows).values(
        review.rows.map((r, i) => ({
          id: `wbr_${randomUUID()}`,
          batchId: id,
          orgId: deps.orgId,
          position: i + 1,
          paymentRef: sha(`splash-batch-row|${deps.orgId}|${clientKey}|${i + 1}`).toString('hex'),
          payeeKind: (r.payee as NonNullable<RowReview['payee']>).kind,
          recipientId: r.payee?.recipientId ?? null,
          businessId: r.payee?.businessId ?? null,
          payeeName: (r.payee as NonNullable<RowReview['payee']>).name,
          payeeMasked: r.payee?.masked ?? null,
          payeeCountry: r.payee?.country ?? null,
          address: (r.payee as NonNullable<RowReview['payee']>).address,
          amountMinor: BigInt(r.amountMinor as string),
          maxFeeMinor: BigInt(r.feeMinor as string),
          feeKind: r.feeKind as number,
          reference: r.reference || null,
          rail: r.rail ?? 'batch',
          beneficiaryId: r.payee?.beneficiaryId ?? null,
          acceptedReceiveMinor: r.receive ? BigInt(r.receive.minor) : null,
          createdAt: now,
        })),
      );
    });
  } catch (error) {
    // Only a clash on the key means another request holds it; anything else (a database fault) is not ours to swallow.
    if (!isUniqueViolation(error)) throw error;
    const other = await getByKey(deps, clientKey);
    if (other) return replay(deps, actor, other, requestHash);
    return createBatch(deps, actor, input, attempt + 1);
  }

  const row = (await getByKey(deps, clientKey)) as BatchRow;
  if (actor.role !== 'OWNER') {
    // A staff member prepares; an owner starts the signatures. Owners are told.
    if (deps.notifyBatch) await deps.notifyBatch({ batchId: id, rowCount: review.rows.length, totalMinor: total, requestedBy: actor.userId }).catch(() => {});
    return { ok: true, created: true, batch: await viewOf(deps, row), signingRequest: null };
  }
  const started = await startBatchSigning(deps, actor, id, { settleWindowMs: input.settleWindowMs });
  if (!started.ok) {
    // Nothing was asked of the owners: the batch is not left half made under a key a retry would find.
    await deps.db.delete(walletBatches).where(and(eq(walletBatches.id, id), eq(walletBatches.orgId, deps.orgId)));
    return started;
  }
  return { ok: true, created: true, batch: started.batch, signingRequest: started.signingRequest };
}

async function replay(deps: BatchDeps, actor: { userId: string }, row: BatchRow, requestHash: string): Promise<CreateBatchResult> {
  if (row.requestHash !== requestHash) return fail(409, 'idempotency_key_reused', 'That intent id was used for a different batch.');
  let signingRequest: RequestView | null = null;
  if (row.signingRequestId) {
    const read = await readRequestForSigner(deps.ctx.signing, { orgId: deps.orgId, userId: actor.userId, id: row.signingRequestId });
    if (read.ok) signingRequest = read.request;
  }
  return { ok: true, created: false, batch: await viewOf(deps, row), signingRequest };
}

/**
 * An owner starts the signatures for a batch (made by the owner, or prepared by
 * a staff member). Every row is checked again, against what is saved NOW: a
 * recipient who changed, was removed, or is no longer cleared stops the batch.
 * Idempotent: a batch already collecting or sent answers its request, and one
 * whose request lapsed opens a new one.
 */
export async function startBatchSigning(
  deps: BatchDeps,
  actor: { userId: string; role: string },
  batchId: string,
  opts: { schedule?: boolean; settleWindowMs?: number } = {},
): Promise<{ ok: true; batch: BatchView; signingRequest: RequestView | null } | BatchFailure> {
  if (actor.role !== 'OWNER') return fail(403, 'owner_only', ownerError);
  if (opts.schedule && !BATCH_SCHEDULE_WIRED) {
    return fail(409, 'schedule_not_wired', 'Scheduled batches are not switched on for your business yet, so nothing was scheduled. Your owners can sign this batch now.');
  }
  const row = await getRow(deps, batchId);
  if (!row) return fail(404, 'batch_not_found', 'No such batch.');
  const all = await rowsOf(deps, deps.orgId, batchId);
  // The rows in the owners' one transaction; the others are each paid as their own payment, after it is opened.
  const rows = all.filter((r) => r.rail !== 'single');
  const singles = all.filter((r) => r.rail === 'single');
  if (rows.length === 0) {
    // No transaction for the owners to sign together: each row is its own payment.
    if (singles.length > 0 && opts.schedule) return fail(409, 'schedule_not_wired', 'Scheduled batches are not switched on for your business yet, so nothing was scheduled.');
    await paySingles(deps, actor, row, singles);
    return { ok: true, batch: await viewOf(deps, (await getRow(deps, batchId)) as BatchRow), signingRequest: null };
  }
  const status = await requestStatusOf(deps, row);
  if (status === 'awaiting_signatures' || status === 'on_the_way' || status === 'settled') {
    // The transaction is already out: any single row not yet made (a start that stopped part way) is made now.
    await paySingles(deps, actor, row, singles);
    const read = row.signingRequestId ? await readRequestForSigner(deps.ctx.signing, { orgId: deps.orgId, userId: actor.userId, id: row.signingRequestId }) : null;
    return { ok: true, batch: await viewOf(deps, row), signingRequest: read && read.ok ? read.request : null };
  }

  const members = await deps.walletMembers();
  if (!members.ok) return fail(members.status, members.code, members.error);
  const splash = (await deps.splashAddresses()).map((a) => normalizeSuiAddress(a));

  // Each row again, against what is saved now.
  let totalFee = 0n;
  for (const r of rows) {
    const payee: PayeeInput = r.businessId ? { kind: 'splash_business', businessId: r.businessId } : { kind: 'recipient', recipientId: r.recipientId ?? '' };
    const resolved = await resolvePayee(deps, payee);
    if ('ok' in resolved) return fail(resolved.status, resolved.code, `Payment ${r.position}: ${resolved.error}`);
    const address = normalizeSuiAddress(resolved.address);
    if (address !== normalizeSuiAddress(r.address) || resolved.kind !== r.feeKind) {
      return fail(409, 'recipient_changed', `Payment ${r.position}: the recipient changed since the batch was prepared. Prepare the batch again.`);
    }
    if (address === normalizeSuiAddress(members.address)) return fail(400, 'own_wallet', `Payment ${r.position}: that is this business's own wallet.`);
    if (splash.includes(address)) return fail(409, 'splash_controlled_address', `Payment ${r.position}: that address belongs to Splashz.`);
    const fee = await deps.splashFee({ kind: resolved.kind, principalMinor: r.amountMinor });
    if (fee.feeMinor > r.maxFeeMinor) return fail(409, 'fee_changed', 'The fee changed since the batch was prepared. Check the new fee and prepare the batch again.', { feeMinor: fee.feeMinor.toString() });
    totalFee += r.maxFeeMinor;
  }

  const [org] = await deps.db.select({ name: organizations.name, legalName: organizations.legalName }).from(organizations).where(eq(organizations.id, deps.orgId)).limit(1);
  const payer = org?.legalName || org?.name || deps.orgId;
  const total = rows.reduce((sum, r) => sum + r.amountMinor, 0n);
  // One sealed bundle for the batch; each payment anchors it. It fails closed in production.
  // The record always says who started the batch, when and by which route, and which owners can approve it (lib/server/payment-trail.ts).
  const now = deps.now();
  const trail = await buildPaymentTrail(deps.db, { orgId: deps.orgId, actor, route: 'batch_owners', rule: null, spender: null, at: now });
  const record = await deps.paymentRecord({ orgId: deps.orgId, transferId: batchId, payer, payee: `${rows.length} recipients`, amountMinor: total.toString(), maxFeeMinor: totalFee.toString(), reference: row.label, trail });
  if (!record.ok) return fail(record.status, record.code, record.error);

  const expiresAtMs = BigInt(now.getTime()) + BigInt(TRANSFER_INTENT_LIFETIME_MS);
  // A batch a person starts by hand is signed within the hour its quote lasts. A scheduled batch is prepared before the owners
  // are at their desks, so the scheduler names a longer window (at most the signing layer's own 24 hours).
  const window = Number.isFinite(opts.settleWindowMs) && (opts.settleWindowMs as number) >= 60_000 ? Math.min(opts.settleWindowMs as number, 24 * 3_600_000) : TRANSFER_SETTLE_WINDOW_MS;
  const settleByMs = BigInt(now.getTime() + window);
  const opened = await requestWalletBatch(deps.ctx, {
    orgId: deps.orgId,
    requestedBy: actor.userId,
    wallet: members.members as WalletMembers,
    batchId,
    payments: rows.map((r) => ({
      paymentRef: new Uint8Array(Buffer.from(r.paymentRef, 'hex')),
      recipient: r.address,
      beneficiaryRef: new Uint8Array(),
      amountMinor: r.amountMinor,
      targetCurrency: 'USDC',
      fxRateUsdLocal: 1_000_000n,
      commitment: new Uint8Array(sha(JSON.stringify(['splash-batch-commitment', deps.orgId, batchId, r.position, r.address, r.amountMinor.toString(), r.maxFeeMinor.toString(), r.feeKind]))),
      kind: r.feeKind,
      railCommitment: new Uint8Array(sha(`splash-transfer-rail|${r.feeKind}`)),
      expiresAtMs,
      maxFeeMinor: r.maxFeeMinor,
      settleByMs,
      contentHash: record.contentHash,
      walrusBlobId: record.walrusBlobId,
    })),
  });
  if (!opened.ok) {
    if (opened.code === 'request_open') {
      // Another owner started it a moment ago: its request is the answer.
      const again = await getRow(deps, batchId);
      if (again?.signingRequestId) {
        const read = await readRequestForSigner(deps.ctx.signing, { orgId: deps.orgId, userId: actor.userId, id: again.signingRequestId });
        return { ok: true, batch: await viewOf(deps, again), signingRequest: read.ok ? read.request : null };
      }
      return fail(409, 'in_progress', 'The signatures for this batch are being started. Wait a moment and try again; nothing is sent twice.');
    }
    return fail(opened.status, opened.code, opened.error);
  }
  // The request carries the batch's dedupe key, so a link that fails to save here is found again (withLink), never orphaned.
  await deps.db.update(walletBatches).set({ signingRequestId: opened.request.id, updatedAt: deps.now() }).where(and(eq(walletBatches.id, batchId), eq(walletBatches.orgId, deps.orgId))).catch(() => {});
  // Only once the owners' transaction is open: each other row as its own payment. One that is not made does not undo the rest.
  await paySingles(deps, actor, row, singles);
  const after = (await getRow(deps, batchId)) as BatchRow;
  return { ok: true, batch: await viewOf(deps, after), signingRequest: opened.request };
}

// ─── Rows paid each as its own payment ──────────────────────────────────────

/** A single row's own intent id: from its batch and its place, so starting the batch again finds the payment already made. */
const singleKeyOf = (batchId: string, position: number) => `bat-${sha(`splash-batch-single|${batchId}|${position}`).toString('hex').slice(0, 40)}`;

/** A refusal's words, saying once that nothing was sent. */
const withNothingSent = (error: string) => (/nothing (was|has been) sent|nothing left/i.test(error) ? error : `${error.trim()} Nothing was sent for this payment.`);

async function noteRow(deps: BatchDeps, r: RowRow, change: { linkedId?: string; failure?: string | null }) {
  await deps.db.update(walletBatchRows).set(change).where(and(eq(walletBatchRows.id, r.id), eq(walletBatchRows.orgId, deps.orgId)));
}

/**
 * Each single row not yet tried, as its own payment through Transfer's server path, with the owner who started the batch as
 * the one who asks. Each meets that path's own checks again (the recipient, the screening, the fee bound, the wallet), and
 * keeps its own outcome: a row that is refused says why and the others go on. A row already made, or already refused, is
 * left as it is (a refused row is paid from Transfer, where the person sees the refusal and decides).
 */
async function paySingles(deps: BatchDeps, actor: { userId: string; role: string }, batch: BatchRow, singles: RowRow[]): Promise<void> {
  for (const r of singles) {
    if (r.linkedId || r.failure) continue;
    try {
      if (r.payeeKind === 'bank') await payBankRow(deps, actor, batch, r);
      else await payExchangeRow(deps, actor, batch, r);
    } catch (error) {
      // A fault (not a refusal) on one row is that row's: it is recorded, and nothing it did not make is claimed.
      await noteRow(deps, r, { failure: `This payment could not be made just now (${error instanceof Error ? error.message.slice(0, 120) : 'an error'}). Nothing was sent for it. Pay it from Transfer.` }).catch(() => {});
    }
  }
}

async function payExchangeRow(deps: BatchDeps, actor: { userId: string; role: string }, batch: BatchRow, r: RowRow): Promise<void> {
  const clientKey = singleKeyOf(batch.id, r.position);
  const made = await createTransfer(deps, actor, {
    clientKey,
    payee: { kind: 'recipient', recipientId: r.recipientId ?? '' },
    amountMinor: r.amountMinor.toString(),
    maxFeeMinor: r.maxFeeMinor.toString(),
    reference: r.reference,
  });
  let transferId: string | null = null;
  let signingRequestId: string | null = null;
  if (made.ok) {
    transferId = made.transfer.id;
    signingRequestId = made.transfer.signingRequestId;
  } else if (made.code === 'idempotency_key_reused') {
    // Another owner started this row a moment ago: its payment is the answer.
    const [other] = await deps.db.select({ id: walletTransfers.id, signingRequestId: walletTransfers.signingRequestId }).from(walletTransfers).where(and(eq(walletTransfers.orgId, deps.orgId), eq(walletTransfers.clientKey, clientKey))).limit(1);
    if (other) {
      await noteRow(deps, r, { linkedId: other.id });
      return;
    }
  }
  if (!transferId) {
    await noteRow(deps, r, { failure: `${withNothingSent((made as Refusal).error)}` });
    return;
  }
  await noteRow(deps, r, { linkedId: transferId });
  // The owners' Travel Rule message for this payment, now: it is signed only once the message is with the provider.
  if (!signingRequestId) return;
  const sent = deps.sendTravelRule
    ? await deps.sendTravelRule({ signingRequestId, purpose: r.reference, createdBy: actor.userId }).catch((error: unknown) => ({ ok: false as const, status: 502, code: 'travel_rule_failed', error: error instanceof Error ? error.message : 'the provider did not answer' }))
    : ({ ok: false as const, status: 503, code: 'travel_rule_unavailable', error: 'The Travel Rule message is not sent from here.' });
  if (!sent.ok) {
    await noteRow(deps, r, { failure: `The exchange's Travel Rule message has not gone yet: ${sent.error} This payment is signed only once it has gone. Nothing has left your wallet for it.` });
  }
}

async function payBankRow(deps: BatchDeps, actor: { userId: string; role: string }, batch: BatchRow, r: RowRow): Promise<void> {
  if (!bankOpen(deps)) {
    await noteRow(deps, r, { failure: BANK_ROW_CLOSED_TEXT });
    return;
  }
  if (!r.beneficiaryId || r.acceptedReceiveMinor === null || !batch.purposeCode || !batch.sourceOfFunds) {
    await noteRow(deps, r, { failure: 'This bank row is missing its account, its quote or its declaration. Nothing was sent for it. Pay it from Transfer.' });
    return;
  }
  const paid = await (deps.bank as BankRail).pay(actor.userId, {
    clientKey: singleKeyOf(batch.id, r.position),
    beneficiaryId: r.beneficiaryId,
    amountMinor: r.amountMinor,
    acceptedReceiveMinor: r.acceptedReceiveMinor,
    maxFeeMinor: r.maxFeeMinor,
    purposeCode: batch.purposeCode,
    sourceOfFunds: batch.sourceOfFunds,
    remittanceInfo: r.reference,
  });
  if (paid.ok) await noteRow(deps, r, { linkedId: paid.payoutId });
  else await noteRow(deps, r, { failure: `${withNothingSent(paid.error)}` });
}
