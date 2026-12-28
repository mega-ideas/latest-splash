/**
 * Paying a supplier on BNB Chain (BSC, chain id 56) from the business's Sui
 * USDC, through NEAR Intents 1Click (BSC build spec section 5).
 *
 *   1. The business adds the supplier's BNB Chain address. It is screened
 *      (OFAC and KYT) before it is kept, and BNB Chain is asked whether it
 *      holds code. The supplier can prove it is theirs by signing Splash's
 *      challenge with it (EIP-191 personal_sign). A contract address is paid
 *      only once proven, or once an owner confirms it is an exchange's deposit
 *      address.
 *   2. Preview: a price only (dry), after a fresh screening. Amount in, amount
 *      out, Splash's fee, the rate, and Splash's deadline.
 *   3. Confirm: a fresh screening, the caps, then a real quote whose deadline
 *      is Splash's own (PAYOUT_NEAR_BSC_QUOTE_WINDOW_MINUTES). Its Sui
 *      deposit address is paid by the owners' multisig, declared as the kind
 *      priced for money that leaves Sui (LEAVES_SUI_KIND; no new fee kind on
 *      Sui, decision A), refunding to the business's own
 *      Sui wallet (decision B). The intent id, derived from the payment
 *      reference, is the payout's idempotency key for life.
 *   4. Before every signature, and so immediately before the last one sends
 *      it: the price must still stand (Splash's deadline, not the route's
 *      later one, decision C), and the supplier is screened again. An unclear
 *      answer holds the payout; nothing is sent to be fixed later.
 *   5. The poll (app/api/cron/bsc-payouts): the route's status, then Splash's
 *      own read of BNB Chain. Paid only when the delivery transaction is
 *      confirmed there (lib/payouts/bsc-delivery.ts). A delivery that is not
 *      this payout is held for review and alerted; a node that does not
 *      answer is read again, never paid. A route that does not deliver by
 *      Splash's deadline is "Delayed, we are checking" and alerted; its
 *      refund counts only once the business's Sui wallet shows it. The same
 *      poll runs for one business while its payouts page is open
 *      (followBscPayouts, app/api/wallet/payouts/bsc-status).
 *
 * Every payout keeps a Travel Rule record (lib/compliance/travel-rule.ts),
 * and its sealed receipt is anchored on Sui by the payment itself
 * (anchor_receipt in the same transaction, lib/server/payment-record.ts).
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils';
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';

import { travelRuleSnapshot, type OriginatorRecord } from '../compliance/travel-rule.ts';
import type { KytProvider } from '../compliance/kyt.ts';
import { bscPayoutEvents, bscPayoutRecipients, bscPayouts } from '../db/schema.ts';
import { LEAVES_SUI_KIND, destinationKind, type RegistryClass } from '../fees/destination.ts';
import { FeeKindMismatchError } from '../fees/schedule.ts';
import { OneClickError } from '../funding/near-intents.ts';
import { signedByWallet } from '../funding/wallet-proof-secp.ts';
import type { LimitValues } from '../limits/rules.ts';
import type { BscReader, DeliveryReading } from '../payouts/bsc-delivery.ts';
import { bscPayoutLine, type BscPayoutStatus } from '../payouts/bsc-payout-words.ts';
import { BNB_CHAIN, BSC_TOKEN_ASSET, checksumAddress, isBscToken, nearBscPayoutEnabled, PROOF_WINDOW_MS, proofChallengeText, quoteWindowMs, signatureBytes, supplierAddress, type BscToken, type NearBscPayoutPartner, type PayoutQuote } from '../payouts/near-bsc.ts';
import { PayoutPartnerUnavailable } from '../payouts/partner.ts';
import { crossChainRecipientGate, screenRecipient } from './kyt-screenings.ts';
import type { OperatorAlert } from './operator-alerts.ts';
import type { PaymentRecorder } from './payment-record.ts';
import type { WalletPayment } from './sui-v2-builders.ts';
import type { RequestView, SigningSummaryText } from './wallet-signing.ts';
import type { DrizzleDb, StoredRequest } from './wallet-signing-store.ts';

export type Refusal = { ok: false; status: number; code: string; error: string } & Record<string, unknown>;
const refuse = (status: number, code: string, error: string, extra: Record<string, unknown> = {}): Refusal => ({ ok: false, status, code, error, ...extra });

export type BscRecipientRow = typeof bscPayoutRecipients.$inferSelect;
export type BscPayoutRow = typeof bscPayouts.$inferSelect;
export type BscPayoutAlert = Extract<OperatorAlert, { kind: 'bsc_payout_review' }>;

/** A Sui transaction as read from the fullnode (lib/server/withdrawals-deps.ts readWithdrawalTransaction). */
export type SuiTxReading = { digest: string; success: boolean; sender: string | null; balanceChanges: Array<{ coinType: string; address: string; amount: string }> };

export type BscPayoutDeps = {
  db: DrizzleDb;
  orgId: string;
  env: Record<string, string | undefined>;
  now: () => Date;
  /** The route as a payout partner. Throws PayoutPartnerUnavailable when it is off or not configured. */
  partner: () => NearBscPayoutPartner;
  /** The BNB Chain lane is confirmed against the route's token list (lib/server/funding-near.ts confirmedLanes). */
  laneConfirmed: () => Promise<boolean>;
  reader: BscReader;
  /** The server's screening provider; null when none is at hand (then nothing is screened, and nothing is paid). */
  kyt: KytProvider | null;
  maxAgeMs: number;
  /**
   * The business wallet: its address (the sender, and where refunds go), its
   * owners, and whether one owner's key alone meets its threshold.
   */
  walletMembers: () => Promise<{ ok: true; address: string; members: unknown; singleSigner: boolean } | { ok: false; status: number; code: string; error: string }>;
  /** Splash's fee on this principal when it leaves Sui (LEAVES_SUI_KIND), from FeeConfig (the one fee source). */
  payoutFee: (principalMinor: bigint) => Promise<{ feeMinor: bigint; feesOn: boolean }>;
  /** What Splash's address registry holds for a Sui address (the route's deposit address). */
  registry: (address: string) => Promise<RegistryClass>;
  /** This business's app limits (lib/server/business-limits.ts currentLimits). */
  limits: () => Promise<LimitValues>;
  /** The paying business, from its KYB record. */
  originator: () => Promise<OriginatorRecord>;
  paymentRecord: PaymentRecorder;
  /** The Sui intent id for a payment reference (lib/payouts/withdrawal-rules.ts withdrawalIntentId). */
  intentIdOf: (paymentRef: Uint8Array) => string;
  /** The owners' signing request for the Sui payment (lib/server/business-wallet.ts requestWalletPayment, nearBsc). */
  openPayment: (input: { requestedBy: string; members: unknown; payment: Omit<WalletPayment, 'wallet' | 'account' | 'gas'>; depositAddress: string; summaryText: SigningSummaryText }) => Promise<{ ok: true; request: RequestView } | { ok: false; status: number; code: string; error: string }>;
  /** Closes an open signing request before anyone signs it again. */
  closeRequest: (id: string) => Promise<boolean>;
  alert: (alert: BscPayoutAlert) => Promise<void>;
};

const SCREENING_CHAIN = 'BSC';
/** BSC build spec section 5: above 1,000 USDC a second owner signs, so a wallet one owner can sign alone does not send it. */
export const SECOND_OWNER_ABOVE_MINOR = 1_000_000_000n;
/** A payout counts toward the day's and the month's caps unless it ended with nothing sent. */
const COUNTED: BscPayoutStatus[] = ['preparing', 'awaiting_signatures', 'sent', 'confirming', 'paid', 'under_review', 'delayed'];
/** After the Sui payment: the poll reads these. */
export const POLLED: BscPayoutStatus[] = ['sent', 'confirming', 'delayed'];

async function event(db: DrizzleDb, input: { orgId: string; payoutId: string; actor: string; action: string; detail?: Record<string, unknown>; at: Date }): Promise<void> {
  await db.insert(bscPayoutEvents).values({ orgId: input.orgId, payoutId: input.payoutId, actor: input.actor, action: input.action, detail: input.detail ?? null, at: input.at });
}

function unavailable(error: unknown): Refusal | null {
  if (error instanceof PayoutPartnerUnavailable) return refuse(error.code === 'partner_disabled' ? 403 : 503, error.code, error.message);
  if (error instanceof OneClickError) return refuse(error.code === 'mismatch' || error.code === 'bad_answer' ? 502 : 400, `route_${error.code}`, error.message);
  if (error && typeof error === 'object' && (error as { name?: string }).name === 'NearRouteUnavailable') {
    const e = error as { code?: string; message?: string };
    return refuse(503, e.code ?? 'route_unavailable', e.message ?? 'NEAR Intents is not answering right now. Nothing was sent.');
  }
  return null;
}

async function lane(deps: BscPayoutDeps): Promise<{ partner: NearBscPayoutPartner } | Refusal> {
  if (!nearBscPayoutEnabled(deps.env)) return refuse(403, 'partner_disabled', `Paying a supplier on ${BNB_CHAIN} is switched off. Nothing was sent.`);
  let partner: NearBscPayoutPartner;
  try {
    partner = deps.partner();
  } catch (error) {
    const u = unavailable(error);
    if (u) return u;
    throw error;
  }
  if (!(await deps.laneConfirmed().catch(() => false))) return refuse(503, 'lane_unconfirmed', `NEAR Intents' token list has not confirmed USDT and USDC on ${BNB_CHAIN}, so this is not offered right now. Nothing was sent.`);
  return { partner };
}

// ─── Screening ──────────────────────────────────────────────────────────────

/**
 * Screen the supplier now and decide on that answer. A sanctions listing or
 * BLOCK refuses ("Cannot pay this address"); anything that is not a fresh
 * CLEAR holds. No provider at hand: nothing is paid.
 */
export async function screenSupplier(deps: Pick<BscPayoutDeps, 'db' | 'orgId' | 'now' | 'kyt' | 'maxAgeMs' | 'env'>, address: string, requestedBy: string): Promise<Refusal | null> {
  const now = deps.now();
  if (deps.kyt) {
    const fresh = await screenRecipient({ db: deps.db, kyt: deps.kyt, orgId: deps.orgId, now: deps.now }, { kind: 'cross_chain_recipient', chain: SCREENING_CHAIN, address, requestedBy }).catch(() => null);
    if (fresh && !fresh.ok) return refuse(400, fresh.code, fresh.error);
  }
  const gate = await crossChainRecipientGate({ db: deps.db, orgId: deps.orgId, now, kyt: deps.kyt, maxAgeMs: deps.maxAgeMs, requestedBy, env: deps.env as NodeJS.ProcessEnv }, SCREENING_CHAIN, address);
  if (!gate) return null;
  if (gate.status === 403) return refuse(403, 'recipient_blocked', 'Cannot pay this address. It failed screening. Nothing was sent.');
  return refuse(409, 'screening_hold', 'The screening of this address was not a clear answer, so it is held and nothing was sent. Splashz reviews it.', { screening: gate.code });
}

// ─── Recipients ─────────────────────────────────────────────────────────────

export type BscRecipientView = {
  id: string;
  chain: typeof BNB_CHAIN;
  address: string;
  label: string;
  holderName: string;
  country: string | null;
  isContract: boolean | null;
  proven: boolean;
  exchangeConfirmed: boolean;
  payable: boolean;
  whyNot: string | null;
  createdAt: string;
};

/** Why this supplier cannot be paid yet, or null. */
export function notPayableBecause(r: Pick<BscRecipientRow, 'status' | 'proofState' | 'exchangeConfirmedAt' | 'isContract'>): string | null {
  if (r.status !== 'active') return 'This supplier was removed.';
  if (r.proofState === 'proven' || r.exchangeConfirmedAt) return null;
  if (r.isContract === false) return null;
  if (r.isContract === true) return `This address is a contract on ${BNB_CHAIN}. It is paid only once the supplier proves it is theirs, or an owner confirms it is an exchange deposit address.`;
  return `Splashz could not read whether this address is a contract on ${BNB_CHAIN}. Ask the supplier to prove it is theirs, or an owner to confirm it is an exchange deposit address.`;
}

export function recipientView(r: BscRecipientRow): BscRecipientView {
  const whyNot = notPayableBecause(r);
  return {
    id: r.id,
    chain: BNB_CHAIN,
    address: checksumAddress(r.address),
    label: r.label,
    holderName: r.holderName,
    country: r.country,
    isContract: r.isContract,
    proven: r.proofState === 'proven',
    exchangeConfirmed: Boolean(r.exchangeConfirmedAt),
    payable: whyNot === null,
    whyNot,
    createdAt: r.createdAt.toISOString(),
  };
}

const cleanText = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export async function listBscRecipients(deps: Pick<BscPayoutDeps, 'db' | 'orgId'>): Promise<BscRecipientView[]> {
  const rows = await deps.db.select().from(bscPayoutRecipients).where(and(eq(bscPayoutRecipients.orgId, deps.orgId), eq(bscPayoutRecipients.status, 'active'))).orderBy(desc(bscPayoutRecipients.createdAt));
  return rows.map(recipientView);
}

async function recipientRow(deps: Pick<BscPayoutDeps, 'db' | 'orgId'>, id: string): Promise<BscRecipientRow | null> {
  const [row] = await deps.db.select().from(bscPayoutRecipients).where(and(eq(bscPayoutRecipients.orgId, deps.orgId), eq(bscPayoutRecipients.id, id))).limit(1);
  return row ?? null;
}

/** Add a supplier's BNB Chain address. Screened first: a refused or unclear address is not kept. */
export async function addBscRecipient(
  deps: BscPayoutDeps,
  userId: string,
  input: { address: unknown; holderName: unknown; label?: unknown; country?: unknown },
): Promise<{ ok: true; created: boolean; recipient: BscRecipientView } | Refusal> {
  if (!nearBscPayoutEnabled(deps.env)) return refuse(403, 'partner_disabled', `Paying a supplier on ${BNB_CHAIN} is switched off.`);
  const address = supplierAddress(input.address);
  if (!address) return refuse(400, 'bad_address', `This is not an address on ${BNB_CHAIN}. Check it: 0x and 40 letters or digits, and a mixed-case address must match its checksum.`);
  const holderName = cleanText(input.holderName, 140);
  if (holderName.length < 2) return refuse(400, 'holder_name_required', 'Give the name of the supplier who holds this address. It travels with every payment (Travel Rule).');
  const label = cleanText(input.label, 80) || holderName;
  const countryRaw = cleanText(input.country, 2).toUpperCase();
  const country = /^[A-Z]{2}$/.test(countryRaw) ? countryRaw : null;
  const [existing] = await deps.db.select().from(bscPayoutRecipients).where(and(eq(bscPayoutRecipients.orgId, deps.orgId), eq(bscPayoutRecipients.address, address), eq(bscPayoutRecipients.status, 'active'))).limit(1);
  if (existing) return { ok: true, created: false, recipient: recipientView(existing) };
  const screened = await screenSupplier(deps, address, userId);
  if (screened) return { ...screened, error: screened.code === 'recipient_blocked' ? 'Cannot pay this address. It failed screening, so it was not added.' : 'The screening of this address was not a clear answer, so it was not added. Splashz reviews it.' };
  const isContract = await deps.reader.isContract(address);
  const now = deps.now();
  const id = `bsr_${randomUUID()}`;
  const [row] = await deps.db
    .insert(bscPayoutRecipients)
    .values({ id, orgId: deps.orgId, address, label, holderName, country, isContract, status: 'active', createdBy: userId, createdAt: now, updatedAt: now })
    .onConflictDoNothing()
    .returning();
  if (!row) {
    const [winner] = await deps.db.select().from(bscPayoutRecipients).where(and(eq(bscPayoutRecipients.orgId, deps.orgId), eq(bscPayoutRecipients.address, address), eq(bscPayoutRecipients.status, 'active'))).limit(1);
    if (winner) return { ok: true, created: false, recipient: recipientView(winner) };
    return refuse(409, 'conflict', 'The supplier could not be added. Try again.');
  }
  return { ok: true, created: true, recipient: recipientView(row) };
}

/** The text the supplier signs, fresh each time it is asked for. */
export async function bscProofChallenge(deps: Pick<BscPayoutDeps, 'db' | 'orgId' | 'now'>, recipientId: string): Promise<{ ok: true; message: string; expiresAt: string } | Refusal> {
  const r = await recipientRow(deps, recipientId);
  if (!r || r.status !== 'active') return refuse(404, 'not_found', 'No such supplier.');
  if (r.proofState === 'proven') return refuse(409, 'already_proven', 'The supplier already proved this address.');
  const now = deps.now();
  const expiresAt = new Date(now.getTime() + PROOF_WINDOW_MS);
  const message = proofChallengeText({ orgId: deps.orgId, recipientId: r.id, address: r.address, nonce: randomBytes(16).toString('hex'), expiresAt });
  await deps.db.update(bscPayoutRecipients).set({ proofChallenge: message, proofChallengeExpiresAt: expiresAt, updatedAt: now }).where(and(eq(bscPayoutRecipients.orgId, deps.orgId), eq(bscPayoutRecipients.id, r.id)));
  return { ok: true, message, expiresAt: expiresAt.toISOString() };
}

/** The supplier's signature over the challenge (EIP-191 personal_sign), checked against the address. */
export async function proveBscRecipient(deps: Pick<BscPayoutDeps, 'db' | 'orgId' | 'now'>, recipientId: string, signature: unknown): Promise<{ ok: true; recipient: BscRecipientView } | Refusal> {
  const r = await recipientRow(deps, recipientId);
  if (!r || r.status !== 'active') return refuse(404, 'not_found', 'No such supplier.');
  if (r.proofState === 'proven') return { ok: true, recipient: recipientView(r) };
  const now = deps.now();
  if (!r.proofChallenge || !r.proofChallengeExpiresAt || r.proofChallengeExpiresAt.getTime() <= now.getTime()) return refuse(409, 'challenge_expired', 'Ask for a new message to sign: this one has expired.');
  const sig = signatureBytes(signature);
  if (!sig) return refuse(400, 'bad_signature', 'The signature is 0x followed by 130 letters or digits, as the wallet gives it.');
  if (!signedByWallet('EVM', r.address, new TextEncoder().encode(r.proofChallenge), sig)) {
    return refuse(400, 'wrong_signer', `That signature was not made by ${checksumAddress(r.address)} over this message. Nothing was changed.`);
  }
  const [row] = await deps.db
    .update(bscPayoutRecipients)
    .set({ proofState: 'proven', proofSignature: `0x${Buffer.from(sig).toString('hex')}`, provedAt: now, proofChallenge: null, proofChallengeExpiresAt: null, updatedAt: now })
    .where(and(eq(bscPayoutRecipients.orgId, deps.orgId), eq(bscPayoutRecipients.id, r.id)))
    .returning();
  return { ok: true, recipient: recipientView(row) };
}

/** An owner says this contract address is an exchange's deposit address (the exchange holds it, not the supplier). */
export async function confirmBscExchangeAddress(deps: Pick<BscPayoutDeps, 'db' | 'orgId' | 'now'>, userId: string, recipientId: string): Promise<{ ok: true; recipient: BscRecipientView } | Refusal> {
  const r = await recipientRow(deps, recipientId);
  if (!r || r.status !== 'active') return refuse(404, 'not_found', 'No such supplier.');
  const now = deps.now();
  const [row] = await deps.db
    .update(bscPayoutRecipients)
    .set({ exchangeConfirmedBy: userId, exchangeConfirmedAt: now, updatedAt: now })
    .where(and(eq(bscPayoutRecipients.orgId, deps.orgId), eq(bscPayoutRecipients.id, r.id)))
    .returning();
  return { ok: true, recipient: recipientView(row) };
}

export async function removeBscRecipient(deps: Pick<BscPayoutDeps, 'db' | 'orgId' | 'now'>, recipientId: string): Promise<{ ok: true } | Refusal> {
  const r = await recipientRow(deps, recipientId);
  if (!r || r.status !== 'active') return refuse(404, 'not_found', 'No such supplier.');
  await deps.db.update(bscPayoutRecipients).set({ status: 'removed', updatedAt: deps.now() }).where(and(eq(bscPayoutRecipients.orgId, deps.orgId), eq(bscPayoutRecipients.id, r.id)));
  return { ok: true };
}

// ─── Caps ───────────────────────────────────────────────────────────────────

/**
 * The app's caps (lib/limits/rules.ts): per payment, and the day's and the
 * month's payouts on this lane together (UTC). The chain enforces its own
 * ceilings on the same payment when the owners' transaction is simulated and
 * run (business_account, E_CAP_EXCEEDED), so a payout over cap is refused in
 * both places.
 */
export async function capRefusal(deps: Pick<BscPayoutDeps, 'db' | 'orgId' | 'now' | 'limits'>, amountMinor: bigint, exceptId: string | null = null): Promise<Refusal | null> {
  const limits = await deps.limits();
  const usdc = (m: bigint) => `${(m / 1_000_000n).toLocaleString('en-US')} USDC`;
  if (amountMinor > limits.per_payment) return refuse(409, 'over_limit', `One payment can be at most ${usdc(limits.per_payment)}. Nothing was sent.`, { limit: 'per_payment' });
  const now = deps.now();
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const since = async (from: Date) => {
    const [r] = await deps.db
      .select({ total: sql<string>`coalesce(sum(${bscPayouts.amountMinor}), 0)` })
      .from(bscPayouts)
      .where(and(eq(bscPayouts.orgId, deps.orgId), inArray(bscPayouts.status, COUNTED), gte(bscPayouts.createdAt, from), exceptId ? sql`${bscPayouts.id} <> ${exceptId}` : sql`true`));
    return BigInt(r?.total ?? '0');
  };
  if ((await since(day)) + amountMinor > limits.daily) return refuse(409, 'over_limit', `This would take today's payouts above ${usdc(limits.daily)}. Nothing was sent.`, { limit: 'daily' });
  if ((await since(month)) + amountMinor > limits.monthly) return refuse(409, 'over_limit', `This would take this month's payouts above ${usdc(limits.monthly)}. Nothing was sent.`, { limit: 'monthly' });
  return null;
}

// ─── The quote ──────────────────────────────────────────────────────────────

export type BscQuoteWire = {
  chain: typeof BNB_CHAIN;
  token: BscToken;
  supplier: string;
  /** USDC leaving the wallet to the route, minor units. */
  amountInMinor: string;
  /** On BNB Chain, the token's smallest unit (18 decimals). */
  amountOutUnits: string;
  minAmountOutUnits: string;
  rateMicro: string;
  splashFee: { kind: number; minor: string; feesOn: boolean };
  maxFeeMinor: string;
  totalDebitMinor: string;
  /** Splash's own deadline: nothing is sent after it. */
  expiresAt: string;
  /** What the route itself estimates, in seconds, if it gives one. */
  timeEstimateSeconds: number | null;
  route: 'NEAR Intents';
};

function quoteWire(q: PayoutQuote, supplier: string, fee: { feeMinor: bigint; feesOn: boolean }, expiresAt: Date): BscQuoteWire {
  return {
    chain: BNB_CHAIN,
    token: q.token,
    supplier: checksumAddress(supplier),
    amountInMinor: q.amountMinor.toString(),
    amountOutUnits: q.amountOutUnits.toString(),
    minAmountOutUnits: q.minAmountOutUnits.toString(),
    rateMicro: q.rateMicro.toString(),
    splashFee: { kind: LEAVES_SUI_KIND, minor: fee.feeMinor.toString(), feesOn: fee.feesOn },
    maxFeeMinor: fee.feeMinor.toString(),
    totalDebitMinor: (q.amountMinor + fee.feeMinor).toString(),
    expiresAt: expiresAt.toISOString(),
    timeEstimateSeconds: q.timeEstimateSeconds,
    route: 'NEAR Intents',
  };
}

async function feeFor(deps: BscPayoutDeps, amountMinor: bigint, to: { supplier: string; token: BscToken }, registry?: RegistryClass): Promise<{ feeMinor: bigint; feesOn: boolean } | Refusal> {
  try {
    // The kind is the destination's (decision A): LEAVES_SUI_KIND, from the one FeeConfig.
    destinationKind({ type: 'near_intents_bsc', address: to.supplier, token: to.token }, registry);
  } catch (error) {
    if (error instanceof FeeKindMismatchError) return refuse(409, 'wrong_destination', "NEAR Intents' deposit address is held by Splashz's registry as a business wallet or a partner address, so it is not paid. Nothing was sent.");
    throw error;
  }
  return deps.payoutFee(amountMinor);
}

function parseAmount(v: unknown): bigint | null {
  const s = typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : '';
  if (!/^\d{1,15}$/.test(s)) return null;
  const n = BigInt(s);
  return n > 0n ? n : null;
}

type Ready = { partner: NearBscPayoutPartner; recipient: BscRecipientRow; token: BscToken; amountMinor: bigint; wallet: { address: string; members: unknown } };

async function ready(deps: BscPayoutDeps, userId: string, input: { recipientId: unknown; token: unknown; amountMinor: unknown }): Promise<Ready | Refusal> {
  const l = await lane(deps);
  if ('ok' in l) return l;
  const token = input.token;
  if (!isBscToken(token)) return refuse(400, 'bad_token', `A supplier on ${BNB_CHAIN} is paid USDT or USDC.`);
  const amountMinor = parseAmount(input.amountMinor);
  if (amountMinor === null) return refuse(400, 'bad_amount', 'The amount is a whole number of USDC minor units, above zero.');
  const recipient = typeof input.recipientId === 'string' ? await recipientRow(deps, input.recipientId) : null;
  if (!recipient || recipient.status !== 'active') return refuse(404, 'not_found', 'No such supplier.');
  const whyNot = notPayableBecause(recipient);
  if (whyNot) return refuse(409, 'recipient_not_payable', whyNot);
  const screened = await screenSupplier(deps, recipient.address, userId);
  if (screened) return screened;
  const wallet = await deps.walletMembers();
  if (!wallet.ok) return refuse(wallet.status, wallet.code, wallet.error);
  if (amountMinor > SECOND_OWNER_ABOVE_MINOR && wallet.singleSigner) {
    return refuse(409, 'second_owner_required', `A payment to ${BNB_CHAIN} above 1,000 USDC needs a second owner to sign, and one owner signs this wallet alone. Add an owner, or send 1,000 USDC or less. Nothing was sent.`);
  }
  return { partner: l.partner, recipient, token, amountMinor, wallet: { address: normalizeSuiAddress(wallet.address), members: wallet.members } };
}

/** A price only, for the preview. Nothing is made at the route and nothing is stored. */
export async function previewBscPayout(deps: BscPayoutDeps, userId: string, input: { recipientId: unknown; token: unknown; amountMinor: unknown }): Promise<{ ok: true; quote: BscQuoteWire } | Refusal> {
  const r = await ready(deps, userId, input);
  if ('ok' in r) return r;
  const cap = await capRefusal(deps, r.amountMinor);
  if (cap) return cap;
  const fee = await feeFor(deps, r.amountMinor, { supplier: r.recipient.address, token: r.token });
  if ('ok' in fee) return fee;
  const now = deps.now();
  const deadline = new Date(now.getTime() + quoteWindowMs(deps.env));
  let q: PayoutQuote;
  try {
    q = await r.partner.quote({ token: r.token, amountMinor: r.amountMinor, supplier: r.recipient.address, refundTo: r.wallet.address, deadline, now });
  } catch (error) {
    const u = unavailable(error);
    if (u) return u;
    throw error;
  }
  return { ok: true, quote: quoteWire(q, r.recipient.address, fee, deadline) };
}

// ─── The payout ─────────────────────────────────────────────────────────────

export type BscPayoutView = {
  id: string;
  chain: typeof BNB_CHAIN;
  status: BscPayoutStatus;
  state: string;
  tone: string;
  note: string;
  supplier: { id: string; label: string; address: string };
  token: BscToken;
  amountMinor: string;
  maxFeeMinor: string;
  amountOutUnits: string;
  minAmountOutUnits: string;
  deliveredUnits: string | null;
  quoteDeadline: string;
  quoteCount: number;
  priceExpired: boolean;
  suiDigest: string | null;
  deliveryTxHash: string | null;
  refundDigest: string | null;
  intentId: string;
  signingRequestId: string | null;
  createdAt: string;
};

export function payoutView(row: BscPayoutRow, recipient: Pick<BscRecipientRow, 'id' | 'label' | 'address'> | null, now: Date): BscPayoutView {
  const line = bscPayoutLine({ status: row.status as BscPayoutStatus, quoteCount: row.quoteCount, quoteDeadline: row.quoteDeadline, reviewReason: row.reviewReason }, now);
  return {
    id: row.id,
    chain: BNB_CHAIN,
    status: row.status as BscPayoutStatus,
    state: line.state,
    tone: line.tone,
    note: line.note,
    supplier: { id: row.recipientId, label: recipient?.label ?? 'Supplier', address: checksumAddress(row.supplierAddress) },
    token: row.token as BscToken,
    amountMinor: row.amountMinor.toString(),
    maxFeeMinor: row.maxFeeMinor.toString(),
    amountOutUnits: row.amountOutUnits,
    minAmountOutUnits: row.minAmountOutUnits,
    deliveredUnits: row.deliveredUnits,
    quoteDeadline: row.quoteDeadline.toISOString(),
    quoteCount: row.quoteCount,
    priceExpired: row.status === 'awaiting_signatures' && now.getTime() >= row.quoteDeadline.getTime(),
    suiDigest: row.suiDigest,
    deliveryTxHash: row.deliveryTxHash,
    refundDigest: row.refundDigest,
    intentId: row.intentId,
    signingRequestId: row.signingRequestId,
    createdAt: row.createdAt.toISOString(),
  };
}

async function viewOf(deps: Pick<BscPayoutDeps, 'db' | 'orgId' | 'now'>, row: BscPayoutRow): Promise<BscPayoutView> {
  return payoutView(row, await recipientRow(deps, row.recipientId), deps.now());
}

export async function listBscPayouts(deps: Pick<BscPayoutDeps, 'db' | 'orgId' | 'now'>, limit = 20): Promise<BscPayoutView[]> {
  const rows = await deps.db.select().from(bscPayouts).where(eq(bscPayouts.orgId, deps.orgId)).orderBy(desc(bscPayouts.createdAt)).limit(limit);
  const recipients = rows.length ? await deps.db.select().from(bscPayoutRecipients).where(and(eq(bscPayoutRecipients.orgId, deps.orgId), inArray(bscPayoutRecipients.id, [...new Set(rows.map((r) => r.recipientId))]))) : [];
  const now = deps.now();
  return rows.map((r) => payoutView(r, recipients.find((x) => x.id === r.recipientId) ?? null, now));
}

export function bscPayoutRequestHash(input: { recipientId: string; token: string; amountMinor: bigint; acceptedMinOutUnits: bigint; maxFeeMinor: bigint }): string {
  return createHash('sha256').update(`near_bsc|${input.recipientId}|${input.token}|${input.amountMinor}|${input.acceptedMinOutUnits}|${input.maxFeeMinor}`).digest('hex');
}

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const sha = (text: string) => createHash('sha256').update(text).digest();

function summaryFor(row: { amountMinor: bigint; maxFeeMinor: bigint; token: string; amountOutUnits: string; minAmountOutUnits: string; quoteDeadline: Date; depositAddress: string }, recipient: BscRecipientRow): SigningSummaryText {
  const usdc = (m: bigint) => `${m / 1_000_000n}.${(m % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '').padEnd(2, '0')} USDC`;
  const units = (u: string) => {
    const n = BigInt(u);
    const one = 10n ** 18n;
    const frac = (n % one).toString().padStart(18, '0').slice(0, 6).replace(/0+$/, '');
    return `${n / one}${frac ? `.${frac}` : ''}`;
  };
  return {
    headline: `Pay ${recipient.label} ${units(row.amountOutUnits)} ${row.token} on ${BNB_CHAIN}, about, for ${usdc(row.amountMinor)}`,
    lines: [
      `Supplier: ${recipient.holderName}, ${checksumAddress(recipient.address)} on ${BNB_CHAIN} (chain id 56).`,
      `The wallet pays ${usdc(row.amountMinor)} to NEAR Intents' deposit address ${row.depositAddress} on Sui; Splashz's fee is at most ${usdc(row.maxFeeMinor)}.`,
      `The supplier receives about ${units(row.amountOutUnits)} ${row.token}, and at least ${units(row.minAmountOutUnits)} ${row.token}, or the USDC comes back to the business's own Sui wallet.`,
      `Sign by ${row.quoteDeadline.toISOString().slice(0, 16).replace('T', ' ')} UTC. After that this price cannot be sent; it is priced again and signed again.`,
    ],
  };
}

async function originatorRecord(deps: BscPayoutDeps, wallet: string): Promise<OriginatorRecord> {
  const o = await deps.originator();
  return { ...o, accountReference: `Sui ${wallet}` };
}

/**
 * Prepare a payout: a fresh screening, the caps, Splash's fee (WALLET), a
 * real quote to Splash's deadline, the Travel Rule record, the sealed receipt,
 * then the owners' signing request. The Idempotency-Key finds the same
 * payout again; the intent id is unique, so one payout is one payment.
 */
export async function createBscPayout(
  deps: BscPayoutDeps,
  userId: string,
  input: { clientKey: string; recipientId: unknown; token: unknown; amountMinor: unknown; acceptedMinOutUnits: unknown; maxFeeMinor: unknown },
): Promise<{ ok: true; created: boolean; payout: BscPayoutView; request: RequestView | null } | Refusal> {
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(input.clientKey)) return refuse(400, 'idempotency_key_required', 'An Idempotency-Key header (8 to 100 letters, digits, - or _) is required.');
  const amountMinor = parseAmount(input.amountMinor);
  const accepted = typeof input.acceptedMinOutUnits === 'string' && /^\d{1,40}$/.test(input.acceptedMinOutUnits) ? BigInt(input.acceptedMinOutUnits) : null;
  const shownFee = typeof input.maxFeeMinor === 'string' && /^\d{1,15}$/.test(input.maxFeeMinor) ? BigInt(input.maxFeeMinor) : null;
  if (amountMinor === null || accepted === null || shownFee === null || typeof input.recipientId !== 'string' || !isBscToken(input.token)) {
    return refuse(400, 'bad_request', 'Say which supplier, the token, the amount, and the least amount and the fee you were shown.');
  }
  const requestHash = bscPayoutRequestHash({ recipientId: input.recipientId, token: input.token, amountMinor, acceptedMinOutUnits: accepted, maxFeeMinor: shownFee });
  const [prior] = await deps.db.select().from(bscPayouts).where(and(eq(bscPayouts.orgId, deps.orgId), eq(bscPayouts.clientKey, input.clientKey))).limit(1);
  if (prior) {
    if (prior.requestHash !== requestHash) return refuse(409, 'idempotency_key_reused', 'That key was used for a different payout.');
    return { ok: true, created: false, payout: await viewOf(deps, prior), request: null };
  }

  const r = await ready(deps, userId, { recipientId: input.recipientId, token: input.token, amountMinor: amountMinor.toString() });
  if ('ok' in r) return r;
  const cap = await capRefusal(deps, amountMinor);
  if (cap) return cap;
  const fee = await feeFor(deps, amountMinor, { supplier: r.recipient.address, token: r.token });
  if ('ok' in fee) return fee;
  if (fee.feeMinor > shownFee) return refuse(409, 'fee_above_shown', "Splashz's fee is now above the one you were shown. Nothing was sent.", { feeMinor: fee.feeMinor.toString() });

  const now = deps.now();
  const quoteDeadline = new Date(now.getTime() + quoteWindowMs(deps.env));
  let q: PayoutQuote & { depositAddress: string; routeDeadline: Date };
  try {
    q = await r.partner.createPayout({ token: r.token, amountMinor, supplier: r.recipient.address, refundTo: r.wallet.address, deadline: quoteDeadline, now });
  } catch (error) {
    const u = unavailable(error);
    if (u) return u;
    throw error;
  }
  if (q.minAmountOutUnits < accepted) return refuse(409, 'quote_changed', 'The price moved below the one you accepted. Nothing was sent; look at the new price.', { quote: quoteWire(q, r.recipient.address, fee, quoteDeadline) });
  // The deposit address the Sui payment pays must be a plain address in Splash's registry.
  const registered = await feeFor(deps, amountMinor, { supplier: r.recipient.address, token: r.token }, await deps.registry(q.depositAddress));
  if ('ok' in registered) return registered;

  const paymentRef = randomBytes(32);
  const intentId = deps.intentIdOf(paymentRef);
  const id = `bsp_${randomUUID()}`;
  const travelRule = {
    ...travelRuleSnapshot({
      destinationCountry: r.recipient.country ?? 'ZZ',
      beneficiary: { legalName: r.recipient.holderName, beneficiaryType: 'BUSINESS', addressCountry: r.recipient.country, bankAccountNumber: checksumAddress(r.recipient.address), bankAccountName: r.recipient.holderName, bankName: `${BNB_CHAIN} (chain id 56), ${r.token}` },
      originator: await originatorRecord(deps, r.wallet.address),
      payment: { purposeCode: 'SUPP', purposeDescription: `Payment to a supplier on ${BNB_CHAIN} through NEAR Intents` },
    }),
    chain: { from: 'Sui', to: `${BNB_CHAIN} (chain id 56)`, token: r.token, tokenContract: BSC_TOKEN_ASSET[r.token].contract, route: 'NEAR Intents 1Click', depositAddress: q.depositAddress, intentId },
  };
  const quoteRecord = { request: q.request, signature: q.signature, timestamp: q.timestamp, correlationId: q.correlationId, rateMicro: q.rateMicro.toString(), timeEstimateSeconds: q.timeEstimateSeconds, feesOn: fee.feesOn, splashFeeMinor: fee.feeMinor.toString() };
  const [inserted] = await deps.db
    .insert(bscPayouts)
    .values({
      id,
      orgId: deps.orgId,
      clientKey: input.clientKey,
      requestHash,
      recipientId: r.recipient.id,
      supplierAddress: r.recipient.address,
      token: r.token,
      walletAddress: r.wallet.address,
      paymentRef: hex(paymentRef),
      intentId,
      amountMinor,
      maxFeeMinor: shownFee,
      feeKind: LEAVES_SUI_KIND,
      depositAddress: q.depositAddress,
      amountOutUnits: q.amountOutUnits.toString(),
      minAmountOutUnits: q.minAmountOutUnits.toString(),
      quoteDeadline,
      routeDeadline: q.routeDeadline,
      quote: quoteRecord,
      status: 'preparing',
      travelRule,
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning();
  if (!inserted) {
    const [winner] = await deps.db.select().from(bscPayouts).where(and(eq(bscPayouts.orgId, deps.orgId), eq(bscPayouts.clientKey, input.clientKey))).limit(1);
    if (!winner || winner.requestHash !== requestHash) return refuse(409, 'idempotency_key_reused', 'That key was used for a different payout.');
    return { ok: true, created: false, payout: await viewOf(deps, winner), request: null };
  }
  await event(deps.db, { orgId: deps.orgId, payoutId: id, actor: userId, action: 'quoted', detail: { depositAddress: q.depositAddress, amountMinor: amountMinor.toString(), minAmountOutUnits: q.minAmountOutUnits.toString(), quoteDeadline: quoteDeadline.toISOString(), routeDeadline: q.routeDeadline.toISOString(), correlationId: q.correlationId }, at: now });
  return openForSigning(deps, userId, inserted, r.recipient, r.wallet, paymentRef, true);
}

async function openForSigning(
  deps: BscPayoutDeps,
  userId: string,
  row: BscPayoutRow,
  recipient: BscRecipientRow,
  wallet: { address: string; members: unknown },
  paymentRef: Uint8Array,
  created: boolean,
): Promise<{ ok: true; created: boolean; payout: BscPayoutView; request: RequestView } | Refusal> {
  const cancel = async (code: string) => {
    await deps.db.update(bscPayouts).set({ status: 'cancelled', reviewReason: code, updatedAt: deps.now() }).where(and(eq(bscPayouts.orgId, deps.orgId), eq(bscPayouts.id, row.id)));
    await event(deps.db, { orgId: deps.orgId, payoutId: row.id, actor: 'system', action: 'cancelled', detail: { code }, at: deps.now() });
  };
  const record = await deps.paymentRecord({ orgId: deps.orgId, transferId: row.id, payer: (await deps.originator()).legalName ?? deps.orgId, payee: `${recipient.holderName}, ${checksumAddress(recipient.address)} on ${BNB_CHAIN}`, amountMinor: row.amountMinor.toString(), maxFeeMinor: row.maxFeeMinor.toString(), reference: `${row.token} on ${BNB_CHAIN} through NEAR Intents, intent ${row.intentId}` });
  if (!record.ok) {
    await cancel(record.code);
    return refuse(record.status, record.code, record.error);
  }
  const settleByMs = BigInt(row.quoteDeadline.getTime());
  const opened = await deps.openPayment({
    requestedBy: userId,
    members: wallet.members,
    depositAddress: row.depositAddress,
    summaryText: summaryFor(row, recipient),
    payment: {
      paymentRef,
      recipient: row.depositAddress,
      beneficiaryRef: new Uint8Array(),
      amountMinor: row.amountMinor,
      targetCurrency: 'USDC',
      fxRateUsdLocal: 1_000_000n,
      commitment: new Uint8Array(sha(`splash-near-bsc|${deps.orgId}|${row.id}|${row.depositAddress}|${row.supplierAddress}|${row.token}|${row.amountMinor}|${row.minAmountOutUnits}`)),
      kind: row.feeKind,
      railCommitment: new Uint8Array(sha(`splash-near-bsc-rail|${row.depositAddress}|${(row.quote as { correlationId?: string }).correlationId ?? ''}`)),
      // Splash's deadline is the chain's too: pay_intent refuses after settle_by.
      expiresAtMs: settleByMs,
      maxFeeMinor: row.maxFeeMinor,
      settleByMs,
      contentHash: record.contentHash,
      walrusBlobId: record.walrusBlobId,
    },
  });
  if (!opened.ok) {
    await cancel(opened.code);
    return refuse(opened.status, opened.code, opened.error);
  }
  const [moved] = await deps.db
    .update(bscPayouts)
    .set({ status: 'awaiting_signatures', signingRequestId: opened.request.id, recordHash: hex(record.contentHash), recordBlobId: hex(record.walrusBlobId), updatedAt: deps.now() })
    .where(and(eq(bscPayouts.orgId, deps.orgId), eq(bscPayouts.id, row.id), inArray(bscPayouts.status, ['preparing', 'awaiting_signatures'])))
    .returning();
  if (!moved) {
    await deps.closeRequest(opened.request.id);
    return refuse(409, 'payout_changed', 'This payout changed while it was being prepared. Nothing was sent.');
  }
  await event(deps.db, { orgId: deps.orgId, payoutId: row.id, actor: userId, action: 'awaiting_signatures', detail: { signingRequestId: opened.request.id, quoteCount: moved.quoteCount }, at: deps.now() });
  return { ok: true, created, payout: await viewOf(deps, moved), request: opened.request };
}

/**
 * The price passed before the payout was sent: price it again, to a new
 * deposit address, for the same payout and the same intent id, and the
 * owners sign again from the start. An expired quote is never reused.
 */
export async function requoteBscPayout(deps: BscPayoutDeps, userId: string, payoutId: string): Promise<{ ok: true; created: boolean; payout: BscPayoutView; request: RequestView } | Refusal> {
  const [row] = await deps.db.select().from(bscPayouts).where(and(eq(bscPayouts.orgId, deps.orgId), eq(bscPayouts.id, payoutId))).limit(1);
  if (!row) return refuse(404, 'not_found', 'No such payout.');
  const now = deps.now();
  if (row.status !== 'awaiting_signatures') return refuse(409, 'not_waiting', 'Only a payout waiting for approval is priced again.');
  if (now.getTime() < row.quoteDeadline.getTime()) return refuse(409, 'price_still_stands', 'This price still stands until its deadline.');
  const r = await ready(deps, userId, { recipientId: row.recipientId, token: row.token, amountMinor: row.amountMinor.toString() });
  if ('ok' in r) return r;
  const cap = await capRefusal(deps, row.amountMinor, row.id);
  if (cap) return cap;
  const fee = await feeFor(deps, row.amountMinor, { supplier: row.supplierAddress, token: r.token });
  if ('ok' in fee) return fee;
  const quoteDeadline = new Date(now.getTime() + quoteWindowMs(deps.env));
  let q: PayoutQuote & { depositAddress: string; routeDeadline: Date };
  try {
    q = await r.partner.createPayout({ token: r.token, amountMinor: row.amountMinor, supplier: row.supplierAddress, refundTo: r.wallet.address, deadline: quoteDeadline, now });
  } catch (error) {
    const u = unavailable(error);
    if (u) return u;
    throw error;
  }
  if (q.depositAddress === row.depositAddress) return refuse(502, 'route_reused_address', 'NEAR Intents gave the same deposit address again. Nothing was sent; try again.');
  const registered = await feeFor(deps, row.amountMinor, { supplier: row.supplierAddress, token: r.token }, await deps.registry(q.depositAddress));
  if ('ok' in registered) return registered;
  // The old request is closed first: nobody signs the old price.
  if (row.signingRequestId) await deps.closeRequest(row.signingRequestId);
  const quoteRecord = { request: q.request, signature: q.signature, timestamp: q.timestamp, correlationId: q.correlationId, rateMicro: q.rateMicro.toString(), timeEstimateSeconds: q.timeEstimateSeconds, feesOn: fee.feesOn, splashFeeMinor: fee.feeMinor.toString(), previous: row.quote };
  const [updated] = await deps.db
    .update(bscPayouts)
    .set({
      depositAddress: q.depositAddress,
      amountOutUnits: q.amountOutUnits.toString(),
      minAmountOutUnits: q.minAmountOutUnits.toString(),
      maxFeeMinor: fee.feeMinor > row.maxFeeMinor ? fee.feeMinor : row.maxFeeMinor,
      feeKind: LEAVES_SUI_KIND,
      quoteDeadline,
      routeDeadline: q.routeDeadline,
      quote: quoteRecord,
      quoteCount: row.quoteCount + 1,
      signingRequestId: null,
      travelRule: { ...(row.travelRule as Record<string, unknown>), chain: { ...((row.travelRule as { chain?: Record<string, unknown> }).chain ?? {}), depositAddress: q.depositAddress } },
      updatedAt: now,
    })
    .where(and(eq(bscPayouts.orgId, deps.orgId), eq(bscPayouts.id, row.id), eq(bscPayouts.status, 'awaiting_signatures'), eq(bscPayouts.depositAddress, row.depositAddress)))
    .returning();
  if (!updated) return refuse(409, 'payout_changed', 'This payout changed meanwhile. Nothing was sent.');
  await event(deps.db, { orgId: deps.orgId, payoutId: row.id, actor: userId, action: 'price_refreshed', detail: { depositAddress: q.depositAddress, previousDepositAddress: row.depositAddress, quoteDeadline: quoteDeadline.toISOString(), correlationId: q.correlationId }, at: now });
  return openForSigning(deps, userId, updated, r.recipient, r.wallet, new Uint8Array(Buffer.from(row.paymentRef, 'hex')), false);
}

// ─── The signing hooks ──────────────────────────────────────────────────────

export type BscSigningHookDeps = Pick<BscPayoutDeps, 'db' | 'now' | 'kyt' | 'maxAgeMs' | 'env'> & { alert?: (a: BscPayoutAlert) => Promise<void> };

async function rowBySigningRequest(db: DrizzleDb, orgId: string, requestId: string): Promise<BscPayoutRow | null> {
  const [row] = await db.select().from(bscPayouts).where(and(eq(bscPayouts.orgId, orgId), eq(bscPayouts.signingRequestId, requestId))).limit(1);
  return row ?? null;
}

/**
 * Before each signature of a payout on BNB Chain, and so immediately before
 * the one that sends it: the payout still waits for signatures, its price
 * has not passed Splash's deadline, the bytes pay its deposit address, and
 * the supplier is screened again now. A refusal is signed by nobody.
 */
export async function bscPayoutBeforeSign(deps: BscSigningHookDeps, request: StoredRequest): Promise<{ code: string; error: string } | null> {
  if (request.purpose !== 'near_bsc_payout') return null;
  const row = await rowBySigningRequest(deps.db, request.orgId, request.id);
  if (!row || row.status !== 'awaiting_signatures') return { code: 'payout_changed', error: 'This payout is no longer waiting for signatures. Nothing was signed.' };
  const now = deps.now();
  if (now.getTime() >= row.quoteDeadline.getTime()) return { code: 'price_expired', error: 'This price has passed and cannot be sent. Get a new price; the owners approve it again. Nothing was signed.' };
  const description = (request.summary as { description?: { actions?: Array<{ type: string; recipient?: string; amountMinor?: string; kind?: number }> } } | null)?.description;
  const open = description?.actions?.find((a) => a.type === 'open_intent');
  if (!open || !open.recipient || normalizeSuiAddress(open.recipient) !== normalizeSuiAddress(row.depositAddress) || BigInt(open.amountMinor ?? '-1') !== row.amountMinor || open.kind !== row.feeKind) {
    return { code: 'payout_changed', error: "The transaction does not pay this payout's deposit address. Nothing was signed." };
  }
  const screened = await screenSupplier({ ...deps, orgId: request.orgId }, row.supplierAddress, request.requestedBy);
  if (screened) {
    const blocked = screened.code === 'recipient_blocked';
    await deps.db.update(bscPayouts).set({ status: blocked ? 'cancelled' : 'held', reviewReason: blocked ? 'sanctioned' : 'screening_unclear', updatedAt: now }).where(and(eq(bscPayouts.orgId, request.orgId), eq(bscPayouts.id, row.id), eq(bscPayouts.status, 'awaiting_signatures')));
    await event(deps.db, { orgId: request.orgId, payoutId: row.id, actor: 'system', action: blocked ? 'refused_screening' : 'held_screening', detail: { code: screened.code }, at: now });
    if (!blocked && deps.alert) await deps.alert({ kind: 'bsc_payout_review', severity: 'warning', orgId: request.orgId, payoutId: row.id, intentId: row.intentId, reason: 'screening_hold', detail: 'The supplier screening before sending was not a clear answer; the payout is held.', suiDigest: null, deliveryTxHash: null });
    return { code: screened.code, error: screened.error };
  }
  return null;
}

/** The owners' transaction ran: the Sui digest is the record that the USDC left for the route. */
export async function bscPayoutExecuted(deps: Pick<BscPayoutDeps, 'db' | 'now'>, request: StoredRequest): Promise<void> {
  if (request.purpose !== 'near_bsc_payout' || !request.executedDigest) return;
  const row = await rowBySigningRequest(deps.db, request.orgId, request.id);
  if (!row) return;
  const now = deps.now();
  const [moved] = await deps.db
    .update(bscPayouts)
    .set({ status: 'sent', suiDigest: request.executedDigest, sentAt: now, updatedAt: now })
    .where(and(eq(bscPayouts.orgId, request.orgId), eq(bscPayouts.id, row.id), eq(bscPayouts.status, 'awaiting_signatures')))
    .returning();
  if (moved) await event(deps.db, { orgId: request.orgId, payoutId: row.id, actor: 'system', action: 'sent', detail: { suiDigest: request.executedDigest }, at: now });
}

// ─── The poll: the route's word, then Splash's own read ─────────────────────

export type BscPollDeps = {
  db: DrizzleDb;
  env: Record<string, string | undefined>;
  now: () => Date;
  partner: () => NearBscPayoutPartner;
  reader: BscReader;
  /** A Sui transaction by digest, or null when the chain has not seen it. */
  readSuiTransaction: (digest: string) => Promise<SuiTxReading | null>;
  usdcType: string;
  alert: (alert: BscPayoutAlert) => Promise<void>;
  /** Asked by an open page, seconds after the route's answer: a refund Sui does not show yet is only early. The cron alerts if it stays unseen. */
  watching?: boolean;
};

async function sendAlert(deps: BscPollDeps, row: BscPayoutRow, reason: BscPayoutAlert['reason'], detail: string, deliveryTxHash: string | null = null): Promise<void> {
  await deps.alert({ kind: 'bsc_payout_review', severity: reason === 'delivery_mismatch' ? 'critical' : 'warning', orgId: row.orgId, payoutId: row.id, intentId: row.intentId, reason, detail, suiDigest: row.suiDigest, deliveryTxHash }).catch((error: unknown) => {
    console.error('[bsc-payouts] alert delivery failed:', error instanceof Error ? error.message : error);
  });
}

/**
 * For what every poll finds again: each thing is said once per payout, and
 * never silences a different one ("late" does not silence "the swap failed").
 * What was said is kept in the payout's events; its row is locked while that
 * is read, so the cron and an open page cannot both say it.
 */
async function alertOnce(deps: BscPollDeps, row: BscPayoutRow, reason: BscPayoutAlert['reason'], detail: string): Promise<void> {
  const now = deps.now();
  const first = await deps.db.transaction(async (tx) => {
    await tx.select({ id: bscPayouts.id }).from(bscPayouts).where(eq(bscPayouts.id, row.id)).for('update');
    const [said] = await tx
      .select({ id: bscPayoutEvents.id })
      .from(bscPayoutEvents)
      .where(and(eq(bscPayoutEvents.orgId, row.orgId), eq(bscPayoutEvents.payoutId, row.id), eq(bscPayoutEvents.action, 'alerted'), sql`${bscPayoutEvents.detail}->>'reason' = ${reason}`, sql`${bscPayoutEvents.detail}->>'detail' = ${detail}`))
      .limit(1);
    if (said) return false;
    await event(tx, { orgId: row.orgId, payoutId: row.id, actor: 'system', action: 'alerted', detail: { reason, detail }, at: now });
    await tx.update(bscPayouts).set({ alertedAt: now }).where(eq(bscPayouts.id, row.id));
    return true;
  });
  if (first) await sendAlert(deps, row, reason, detail);
}

async function move(deps: BscPollDeps, row: BscPayoutRow, to: BscPayoutStatus, set: Partial<typeof bscPayouts.$inferInsert>, action: string, detail: Record<string, unknown>): Promise<BscPayoutRow | null> {
  const now = deps.now();
  const [moved] = await deps.db
    .update(bscPayouts)
    .set({ ...set, status: to, updatedAt: now })
    .where(and(eq(bscPayouts.id, row.id), eq(bscPayouts.status, row.status)))
    .returning();
  if (moved) await event(deps.db, { orgId: row.orgId, payoutId: row.id, actor: 'system', action, detail, at: now });
  return moved ?? null;
}

/**
 * A refund counts only once the business's own Sui wallet shows it: a
 * successful transaction, not sent by the wallet itself, that credits the
 * wallet with USDC. Anything else is not this refund.
 */
export async function confirmBscRefund(deps: BscPollDeps, row: BscPayoutRow, digest: string): Promise<{ ok: true; refundedMinor: bigint } | { ok: false; reason: string }> {
  if (row.suiDigest && digest === row.suiDigest) return { ok: false, reason: 'That is the payment itself, not a refund.' };
  const tx = await deps.readSuiTransaction(digest).catch(() => null);
  if (!tx) return { ok: false, reason: 'Sui has no such transaction yet.' };
  if (!tx.success) return { ok: false, reason: 'That transaction failed on Sui.' };
  const wallet = normalizeSuiAddress(row.walletAddress);
  if (tx.sender && normalizeSuiAddress(tx.sender) === wallet) return { ok: false, reason: 'The business wallet sent that transaction itself.' };
  const usdc = normalizeStructTag(deps.usdcType);
  const credited = tx.balanceChanges
    .filter((c) => normalizeSuiAddress(c.address) === wallet && (() => { try { return normalizeStructTag(c.coinType) === usdc; } catch { return false; } })())
    .reduce((sum, c) => sum + BigInt(c.amount), 0n);
  if (credited <= 0n) return { ok: false, reason: "That transaction did not credit the business's Sui wallet with USDC." };
  const now = deps.now();
  const [moved] = await deps.db
    .update(bscPayouts)
    .set({ status: 'refunded', refundDigest: digest, refundedMinor: credited, refundedAt: now, updatedAt: now })
    .where(and(eq(bscPayouts.id, row.id), inArray(bscPayouts.status, POLLED)))
    .returning();
  if (!moved) return { ok: false, reason: 'This payout is not waiting for a refund.' };
  await event(deps.db, { orgId: row.orgId, payoutId: row.id, actor: 'system', action: 'refunded', detail: { refundDigest: digest, refundedMinor: credited.toString() }, at: now });
  return { ok: true, refundedMinor: credited };
}

function delivered(reading: DeliveryReading): reading is Extract<DeliveryReading, { state: 'confirmed' }> {
  return reading.state === 'confirmed';
}

/** One payout after its Sui payment: what the route says, then what BNB Chain and Sui show. */
export async function pollBscPayout(deps: BscPollDeps, row: BscPayoutRow): Promise<BscPayoutStatus> {
  const now = deps.now();
  let partner: NearBscPayoutPartner;
  try {
    partner = deps.partner();
  } catch {
    return row.status as BscPayoutStatus;
  }
  const late = now.getTime() >= row.quoteDeadline.getTime();
  let claim;
  try {
    claim = await partner.status({ depositAddress: row.depositAddress });
  } catch {
    // The route did not answer: nothing is decided on its silence, except that a payout past Splash's deadline is delayed.
    claim = null;
  }
  await deps.db.update(bscPayouts).set({ routeStatus: claim ? claim.execution.status : row.routeStatus, routeCheckedAt: now }).where(eq(bscPayouts.id, row.id));

  if (claim?.claim === 'delivered') {
    if (!claim.deliveryTxHashes.length) {
      // SUCCESS with no transaction on BNB Chain to read is a claim, not a delivery.
      if (row.status !== 'confirming') await move(deps, row, 'confirming', {}, 'route_claims_delivery', { hashes: 0 });
      return 'confirming';
    }
    for (const txHash of claim.deliveryTxHashes) {
      const reading = await deps.reader.delivery({ txHash, token: row.token as BscToken, supplier: row.supplierAddress, minUnits: BigInt(row.minAmountOutUnits) });
      if (delivered(reading)) {
        const paid = await move(deps, row, 'paid', { deliveryTxHash: reading.txHash, deliveredUnits: reading.deliveredUnits.toString(), paidAt: now }, 'paid', { deliveryTxHash: reading.txHash, deliveredUnits: reading.deliveredUnits.toString(), confirmations: reading.confirmations });
        return paid ? 'paid' : (row.status as BscPayoutStatus);
      }
      if (reading.state === 'mismatch') {
        const held = await move(deps, row, 'under_review', { deliveryTxHash: reading.txHash, reviewReason: reading.reason, alertedAt: now }, 'delivery_mismatch', { deliveryTxHash: reading.txHash, reason: reading.reason });
        // Only one poll can make that move, and no poll reads the payout after it: always sent, whatever was alerted before.
        if (held) await sendAlert(deps, held, 'delivery_mismatch', reading.reason, reading.txHash);
        return held ? 'under_review' : (row.status as BscPayoutStatus);
      }
    }
    // Pending, or the node did not answer: confirming, read again next time. Never paid on the route's word.
    if (row.status !== 'confirming') await move(deps, row, 'confirming', {}, 'confirming', { hashes: claim.deliveryTxHashes.length });
    return 'confirming';
  }

  if (claim?.claim === 'refunded') {
    // The route names no refund digest on Sui that Splash relies on; each hash it gives is tried, and only the wallet's own credit counts.
    for (const digest of [...claim.execution.originTxIds, ...claim.execution.destinationTxIds]) {
      const done = await confirmBscRefund(deps, row, digest);
      if (done.ok) return 'refunded';
    }
    if (row.status !== 'delayed') await move(deps, row, 'delayed', {}, 'refund_unseen', { routeStatus: 'REFUNDED' });
    if (!deps.watching) await alertOnce(deps, { ...row, status: 'delayed' }, 'refund_unseen', "NEAR Intents reports a refund, and the business's Sui wallet does not show it yet.");
    return 'delayed';
  }

  if (claim?.claim === 'failed' || late) {
    if (row.status !== 'delayed') await move(deps, row, 'delayed', {}, 'delayed', { routeStatus: claim?.execution.status ?? null, late });
    await alertOnce(deps, { ...row, status: 'delayed' }, 'delayed', claim?.claim === 'failed' ? 'NEAR Intents reports the swap failed; waiting for its refund to the business wallet.' : `NEAR Intents has not delivered on ${BNB_CHAIN} by Splashz's deadline.`);
    return 'delayed';
  }
  return row.status as BscPayoutStatus;
}

/** One never asked about comes first: Postgres puts an empty date last unless it is told. */
const LONGEST_UNASKED = sql`${bscPayouts.routeCheckedAt} asc nulls first`;

/** Every payout after its Sui payment, oldest first. For the cron. */
export async function pollBscPayouts(deps: BscPollDeps, limit = 50): Promise<{ checked: number; paid: number; review: number; delayed: number; refunded: number }> {
  const rows = await deps.db.select().from(bscPayouts).where(inArray(bscPayouts.status, POLLED)).orderBy(LONGEST_UNASKED, asc(bscPayouts.createdAt)).limit(limit);
  const out = { checked: 0, paid: 0, review: 0, delayed: 0, refunded: 0 };
  for (const row of rows) {
    out.checked += 1;
    try {
      const s = await pollBscPayout(deps, row);
      if (s === 'paid') out.paid += 1;
      if (s === 'under_review') out.review += 1;
      if (s === 'delayed') out.delayed += 1;
      if (s === 'refunded') out.refunded += 1;
    } catch (error) {
      console.error(`[bsc-payouts] ${row.id} was not checked: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return out;
}

/** An open page asks every few seconds; one payout is asked of the route no more often than this, however many pages are open. */
const FOLLOW_GAP_MS = 5_000;
const FOLLOW_AT_ONCE = 5;

/**
 * The poll for ONE business, for a page that is open on its payouts. Each
 * payout is taken first, in one update on when it was last asked, so two pages
 * (or a page and the cron) do not ask twice in the same moment.
 */
export async function followBscPayouts(deps: BscPollDeps, orgId: string): Promise<{ checked: number }> {
  const now = deps.now();
  const due = or(isNull(bscPayouts.routeCheckedAt), lte(bscPayouts.routeCheckedAt, new Date(now.getTime() - FOLLOW_GAP_MS)));
  const mine = and(eq(bscPayouts.orgId, orgId), inArray(bscPayouts.status, POLLED), due);
  const waiting = await deps.db.select({ id: bscPayouts.id }).from(bscPayouts).where(mine).orderBy(LONGEST_UNASKED, desc(bscPayouts.createdAt)).limit(FOLLOW_AT_ONCE);
  const checked = await Promise.all(waiting.map(async ({ id }) => {
    const [row] = await deps.db.update(bscPayouts).set({ routeCheckedAt: now }).where(and(eq(bscPayouts.id, id), mine)).returning();
    if (!row) return 0;
    try {
      await pollBscPayout({ ...deps, watching: true }, row);
    } catch (error) {
      // The page still gets the list as it stands; the cron reads this one again.
      console.error(`[bsc-payouts] ${row.id} was not checked: ${error instanceof Error ? error.message : String(error)}`);
    }
    return 1;
  }));
  return { checked: checked.reduce<number>((sum, n) => sum + n, 0) };
}
