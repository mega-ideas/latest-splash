/**
 * Spending rules (sub-accounts), the backend Settings → Team & rules calls
 * (v2 §4.2, decision D2).
 *
 * A rule is an app-bound allowance from the business wallet to one staff
 * member's address, bound to splash_spend and named for the business's
 * current SpendPolicy, plus that person's place on the policy with their own
 * per-payment maximum. Inside the rule they pay alone (splash_spend::pay_intent,
 * from their own device); outside it, the payment goes to the owners (an
 * approval ask, lib/server/payment-approval-asks.ts). The policy is
 * business-wide: verified recipients (tagged WALLET or EXCHANGE), bank
 * beneficiaries bound to partner deposit addresses, the per-payment maximum,
 * the second-approval threshold (default 10,000 USDC) and the running-total
 * window.
 *
 *   policy     The wallet creates the policy for its current generation
 *              (`spend_policy`). One per generation; a rotation needs a new
 *              one, and the rules are reissued under it.
 *   issue      add_spender (STAFF, their per-payment maximum) and
 *              propose_for_app + accept: the cap per day (24 hours from the
 *              first payment) or per month (a month from the first payment,
 *              renewing on that day at 00:00 UTC; the index shows the next
 *              renewal), an expiry, optionally a start and a lifetime cap
 *              (`spend_rule`).
 *   change     revoke the rule's allowance and issue a new one in the same
 *              transaction; a new per-payment maximum also removes and
 *              re-adds the spender, which retires outstanding approvals.
 *   revoke     revoke the allowance and remove the spender.
 *   recipients verify or remove recipients and beneficiaries. The WALLET tag
 *              only for an address with a verified ownership proof (A1 §2.3;
 *              lib/server/ownership-proofs.ts); otherwise refused before
 *              anything is built.
 *   limits     set_limits, set_running_window.
 *   approve    one owner's second approval (`spend_approval`) of a payment
 *              within a staff member's rule but above the threshold.
 *   reissue    after a rotation: the new wallet's policy, then the earlier
 *              generation's spenders, recipients, beneficiaries, limits and
 *              unexpired rules copied under it; the old allowances can be
 *              revoked by the old wallet's quorum.
 *
 * Every change is signed by the wallet's quorum through the §4.1 signing
 * flow (lib/server/wallet-signing.ts): the bytes are built here
 * (lib/server/spend-rules-builders.ts), decoded and shape-checked, sponsored,
 * simulated, and only then put to the signers. Every function takes the
 * caller's org and its own account; a policy, allowance or cap of another
 * business is refused by the decoder.
 */
import { fromBase64, normalizeSuiAddress, toBase64 } from '@mysten/sui/utils';
import { PasskeyPublicKey } from '@mysten/sui/keypairs/passkey';

import { liveRateLimit } from '../wallet/allowance-window.ts';
import { allowanceNameFor, policyIdFor, splashSpendAppName, type AllowanceState, type RuleSpendEvent } from '../wallet/spend-rules-bcs.ts';
import { fundsOnHold, payoutRouteOnly, recipientPayable, recordedWalletMembers, usdcStillInCoins, walletRegistration, type AccountState, type IntentState, type WalletContext, type WalletMembers } from './business-wallet.ts';
import type { OwnershipGate } from './ownership-proofs.ts';
import { approvePayoutTx, createSpendPolicyTx, RECIPIENT_TAG, SPEND_ROLE, spendRuleTx, staffRulePaymentTx, type OwnedRef, type RuleCap, type RuleOp, type SpendChain, type StaffPayment } from './spend-rules-builders.ts';
import { staffFactsFrom } from '../transfer/context.ts';
import type { PolicyFacts, StaffRuleFacts } from '../transfer/plan.ts';
import { buildSpendView, boundTo, DAY_MS, type HeldAllowance, type PolicyState, type SpendView } from './spend-rules-index.ts';
import { V2_KIND } from './sui-v2-builders.ts';
import { openSigningRequest, type RequestView, type SigningFailure, type SigningSummaryText } from './wallet-signing.ts';
import { listSigningRequests, type DrizzleDb, type StoredRequest } from './wallet-signing-store.ts';
import { resolveOffboardedSpenders, type StandingOf } from './spend-standing.ts';
import { recordAuthorityEvent } from './wallet-authority.ts';

/** What the chain says, read for one business. */
export interface SpendReader {
  readPolicy(id: string): Promise<PolicyState | null>;
  /** `AllowanceCap<Balance<USDC>>` objects `owner` holds. */
  listAllowanceCaps(owner: string): Promise<Array<OwnedRef & { allowance: string }>>;
  readAllowances(ids: string[]): Promise<Array<AllowanceState & { initialSharedVersion: string }>>;
  /** RuleSpend events for this policy, newest first, at most `limit`. */
  listRuleSpends(policyId: string, limit: number): Promise<RuleSpendEvent[]>;
}

export type SpendContext = {
  wallet: WalletContext;
  chain: SpendChain;
  read: SpendReader;
  ownership: OwnershipGate;
  db: DrizzleDb;
  /** Who each spender address is to this business now (lib/server/spend-standing.ts). */
  standing?: () => Promise<StandingOf>;
  /** The org this context is for, where the caller knows it: Postgres reads (the reissue record) take it. */
  orgId?: string;
};

const reissueKey = (epoch: bigint) => `spend:reissue:${epoch}`;

/** Has this wallet generation's reissue executed? It runs once. */
async function reissuedFor(sc: SpendContext, orgId: string | undefined, epoch: bigint): Promise<boolean> {
  if (!orgId) return false;
  const done = await listSigningRequests(sc.db, orgId, ['executed']);
  return done.some((r) => r.purpose === 'spend_rule' && r.dedupeKey === reissueKey(epoch));
}

type Result = { ok: true; request: RequestView } | SigningFailure;
export type SpendFailure = SigningFailure & { details?: Record<string, unknown> };
const refuse = (status: number, code: string, error: string, details?: Record<string, unknown>): SpendFailure => ({ ok: false, status, code, error, ...(details ? { details } : {}) });
const isFailure = (x: unknown): x is SpendFailure => typeof x === 'object' && x !== null && (x as { ok?: unknown }).ok === false;

/** A year: no rule outlives it without the owners reissuing it. */
export const MAX_RULE_LIFETIME_MS = 366n * DAY_MS;
/** splash_spend's own fee ceiling, 1% (FEE_CEILING_BPS = 100). */
const FEE_CEILING_BPS = 100n;
const BPS = 10_000n;
const MIN_WINDOW_MS = 3_600_000n;
const MAX_WINDOW_MS = 2_592_000_000n;
/** How many earlier wallet generations are looked at for rules to reissue. */
const EARLIER_GENERATIONS = 4n;
const RECENT_SPENDS = 50;

export type RuleInput = {
  /** The staff member's own passkey address in this business. */
  spender: string;
  perPaymentMaxMinor: bigint;
  cap: RuleCap;
  expiresAtMs: bigint;
  startsAtMs?: bigint | null;
  lifetimeCapMinor?: bigint | null;
};

export type RecipientChange = {
  add?: Array<{ address: string; tag: 'wallet' | 'exchange' }>;
  remove?: string[];
  addBeneficiaries?: Array<{ commitment: string; partnerDeposit: string }>;
  removeBeneficiaries?: string[];
};

function nowOf(sc: SpendContext): bigint {
  return BigInt((sc.wallet.signing.now ?? (() => new Date()))().getTime());
}

async function gas(sc: SpendContext) {
  return sc.wallet.signing.sponsor ? sc.wallet.signing.sponsor.gasFor() : null;
}

type Loaded = {
  account: AccountState;
  wallet: string;
  walletEpoch: bigint;
  policyId: string;
  policy: PolicyState | null;
  earlier: PolicyState[];
  held: HeldAllowance[];
  now: bigint;
  appName: string;
};

/** Everything a rule decision needs, read fresh from the chain. */
async function load(sc: SpendContext, opts: { wallet?: WalletMembers } = {}): Promise<Loaded | SpendFailure> {
  // The moment of the read is taken before the chain is read, so a payment that lands while it is read is in the figures
  // or in what the caller counts as on its way, possibly both, never neither.
  const readAt = nowOf(sc);
  let account: AccountState;
  try {
    account = await sc.wallet.readAccount();
  } catch {
    return refuse(502, 'account_unreadable', 'the business account could not be read from the chain');
  }
  if (!account.wallet) return refuse(409, 'no_wallet', 'register the business wallet first');
  if (account.walletEpoch === undefined) return refuse(502, 'account_unreadable', "the business account's wallet generation could not be read");
  const wallet = normalizeSuiAddress(account.wallet);
  if (opts.wallet && walletRegistration(opts.wallet).address !== wallet) {
    return refuse(409, 'wallet_changed', 'the business wallet changed; reload and try again');
  }
  const policyId = policyIdFor({
    policyRegistryId: sc.chain.policyRegistry.objectId,
    spendPackageId: sc.chain.spendPackageId,
    accountId: sc.wallet.account.objectId,
    walletEpoch: account.walletEpoch,
  });
  const earlierIds: string[] = [];
  for (let e = account.walletEpoch - 1n; e >= 1n && e >= account.walletEpoch - EARLIER_GENERATIONS; e--) {
    earlierIds.push(policyIdFor({ policyRegistryId: sc.chain.policyRegistry.objectId, spendPackageId: sc.chain.spendPackageId, accountId: sc.wallet.account.objectId, walletEpoch: e }));
  }
  try {
    const [policy, ...earlierRead] = await Promise.all([sc.read.readPolicy(policyId), ...earlierIds.map((id) => sc.read.readPolicy(id))]);
    const accountId = normalizeSuiAddress(sc.wallet.account.objectId);
    // A policy is this business's only if it says so (the id is derived from the account too).
    const mine = (p: PolicyState | null): p is PolicyState => p !== null && normalizeSuiAddress(p.account) === accountId;
    const earlier = earlierRead.filter(mine);
    const holders = [...new Set([wallet, ...earlier.map((p) => p.wallet)])];
    const caps = (await Promise.all(holders.map((h) => sc.read.listAllowanceCaps(h)))).flat();
    const allowances = await sc.read.readAllowances(caps.map((c) => c.allowance));
    const byId = new Map(allowances.map((a) => [normalizeSuiAddress(a.id), a]));
    const held: HeldAllowance[] = [];
    for (const c of caps) {
      const a = byId.get(normalizeSuiAddress(c.allowance));
      if (a) held.push({ ...a, cap: { objectId: normalizeSuiAddress(c.objectId), version: String(c.version), digest: c.digest } });
    }
    return {
      account,
      wallet,
      walletEpoch: account.walletEpoch,
      policyId,
      policy: mine(policy) ? policy : null,
      earlier,
      held,
      now: readAt,
      appName: splashSpendAppName(sc.chain.spendPackageId),
    };
  } catch {
    return refuse(502, 'chain_unreadable', 'the spending rules could not be read from the chain');
  }
}

/** Settings → Team & rules: every rule, its live spend, window, running totals and expiry. */
export async function readSpendingRules(sc: SpendContext): Promise<{ ok: true; view: SpendView } | SpendFailure> {
  const l = await load(sc);
  if (isFailure(l)) return l;
  let spends: RuleSpendEvent[] = [];
  if (l.policy) {
    try {
      spends = await sc.read.listRuleSpends(l.policy.id, RECENT_SPENDS);
    } catch {
      spends = [];
    }
  }
  const standing = sc.standing ? await sc.standing() : undefined;
  const reissued = await reissuedFor(sc, sc.orgId, l.walletEpoch);
  return {
    ok: true,
    view: buildSpendView({ now: l.now, wallet: l.wallet, walletEpoch: l.walletEpoch, policy: l.policy, earlierPolicies: l.earlier, allowances: l.held, spends, appName: l.appName, standing, reissued }),
  };
}

/**
 * The current wallet generation's policy, or null when there is none (or it
 * cannot be read). For an approval ask: what it shows the owners about the
 * payee and the asker's own per-payment maximum.
 */
export async function readCurrentPolicy(sc: SpendContext): Promise<PolicyState | null> {
  const l = await load(sc);
  if (isFailure(l) || !l.policy) return null;
  const p = currentPolicy(l);
  return isFailure(p) ? null : p;
}

function currentPolicy(l: Loaded): PolicyState | SpendFailure {
  if (!l.policy) return refuse(409, 'no_policy', 'set up spending rules for this wallet first (its spending policy)');
  if (l.policy.wallet !== l.wallet || l.policy.walletEpoch !== l.walletEpoch) return refuse(409, 'stale_policy', 'the spending policy belongs to an earlier wallet; reissue the rules');
  return l.policy;
}

/** The decoder's allow-list for a request: this business's policies, allowances and caps. */
function spendScope(l: Loaded) {
  return {
    policyIds: [l.policyId, ...l.earlier.map((p) => p.id)],
    allowanceIds: l.held.map((a) => a.id),
    capIds: l.held.map((a) => a.cap.objectId),
  };
}

function sharedRef(p: { id: string; initialSharedVersion: string }) {
  return { objectId: p.id, initialSharedVersion: p.initialSharedVersion };
}

async function openRule(
  sc: SpendContext,
  l: Loaded,
  input: { orgId: string; requestedBy: string; wallet: WalletMembers; policy: PolicyState; ops: RuleOp[]; dedupeKey: string; walletTagAllowed: string[]; nextStep?: unknown; summaryText?: SigningSummaryText },
): Promise<Result> {
  const g = await gas(sc);
  if (!g) return refuse(503, 'no_sponsor', 'business wallet transactions need a gas sponsor, and none is configured');
  let bytes: Uint8Array;
  try {
    bytes = await spendRuleTx(sc.chain, { wallet: l.wallet, account: sc.wallet.account, policy: sharedRef(input.policy), ops: input.ops, gas: g });
  } catch (error) {
    const e = error as { code?: string; message?: string };
    return refuse(400, e.code ?? 'bad_rule', e.message ?? 'the change could not be built');
  }
  return openSigningRequest(sc.wallet.signing, {
    orgId: input.orgId,
    requestedBy: input.requestedBy,
    purpose: 'spend_rule',
    dedupeKey: input.dedupeKey,
    transactionBytes: bytes,
    signer: { kind: 'multisig', ...input.wallet },
    gasMode: 'sponsored',
    spend: spendScope(l),
    walletTagAllowed: input.walletTagAllowed,
    nextStep: input.nextStep,
    ...(input.summaryText ? { summaryText: input.summaryText } : {}),
  });
}

// ─── The policy ─────────────────────────────────────────────────────────────

/** The wallet creates its spending policy for the current wallet generation. */
export async function startSpendPolicy(
  sc: SpendContext,
  input: { orgId: string; requestedBy: string; wallet: WalletMembers; perPaymentMaxMinor: bigint; nextStep?: unknown },
): Promise<Result> {
  const l = await load(sc, { wallet: input.wallet });
  if (isFailure(l)) return l;
  if (l.policy) return refuse(409, 'policy_exists', 'this wallet already has its spending policy');
  if (input.perPaymentMaxMinor <= 0n) return refuse(400, 'bad_limit', 'the per-payment maximum must be above zero');
  const g = await gas(sc);
  if (!g) return refuse(503, 'no_sponsor', 'business wallet transactions need a gas sponsor, and none is configured');
  const reg = walletRegistration(input.wallet);
  const bytes = await createSpendPolicyTx(sc.chain, {
    wallet: l.wallet,
    account: sc.wallet.account,
    keys: reg.keys,
    weights: reg.weights,
    threshold: reg.threshold,
    perPaymentMaxMinor: input.perPaymentMaxMinor,
    gas: g,
  });
  return openSigningRequest(sc.wallet.signing, {
    orgId: input.orgId,
    requestedBy: input.requestedBy,
    purpose: 'spend_policy',
    dedupeKey: `spend:policy:${l.walletEpoch}`,
    transactionBytes: bytes,
    signer: { kind: 'multisig', ...input.wallet },
    gasMode: 'sponsored',
    nextStep: input.nextStep,
  });
}

function checkRule(rule: RuleInput, policy: PolicyState, wallet: string, now: bigint): SpendFailure | null {
  if (normalizeSuiAddress(rule.spender) === wallet) return refuse(400, 'bad_spender', 'the wallet pays through its own path, not under a rule');
  if (rule.perPaymentMaxMinor <= 0n) return refuse(400, 'bad_limit', 'the per-payment maximum must be above zero');
  if (rule.perPaymentMaxMinor > policy.perPaymentMax) return refuse(400, 'above_policy_max', "a rule's per-payment maximum cannot be above the business's");
  if (rule.cap.limitMinor <= 0n) return refuse(400, 'bad_limit', "the rule's daily or monthly cap must be above zero");
  if (rule.cap.period !== 'day' && rule.cap.period !== 'month') return refuse(400, 'bad_period', 'a rule caps spending per day or per month');
  if (rule.expiresAtMs <= now) return refuse(400, 'bad_expiry', 'the rule must expire in the future');
  if (rule.expiresAtMs > now + MAX_RULE_LIFETIME_MS) return refuse(400, 'bad_expiry', 'a rule lasts at most a year; reissue it then');
  if (rule.startsAtMs != null && rule.startsAtMs >= rule.expiresAtMs) return refuse(400, 'bad_expiry', 'a rule must start before it expires');
  if (rule.lifetimeCapMinor != null && rule.lifetimeCapMinor <= 0n) return refuse(400, 'bad_limit', 'a lifetime cap must be above zero');
  return null;
}

function issueOp(rule: RuleInput, policyId: string): RuleOp {
  return {
    op: 'issue_allowance',
    spender: normalizeSuiAddress(rule.spender),
    name: allowanceNameFor(policyId),
    cap: rule.cap,
    lifetimeCapMinor: rule.lifetimeCapMinor ?? null,
    startsAtMs: rule.startsAtMs ?? null,
    expiresAtMs: rule.expiresAtMs,
  };
}

/** What a reissued rule carries from the allowances it replaces. */
export type Carried = { lifetimeSpentMinor: string; windowSpentMinor: string; windowEndsAtMs: string | null };

/**
 * The allowances that replace `existing` under `rule`, keeping what was
 * spent. A fresh allowance starts at zero, so:
 *
 *   lifetime  the new lifetime cap is the one asked for less everything
 *             charged so far (`current_spend`); at or below zero it is
 *             refused.
 *   window    if the current day or month has spending in it, the new rule
 *             starts when that window renews; until then a bridge allowance
 *             gives what is honestly left: the smaller of what the old rule
 *             had left and (same period) the new cap less the spent amount,
 *             as its own lifetime cap, expiring at the renewal. The new
 *             rule's lifetime is reduced by the bridge, so the two together
 *             never exceed it.
 */
function carriedIssue(existing: AllowanceState[], rule: RuleInput, policyId: string, now: bigint): { ops: RuleOp[]; carried: Carried } | SpendFailure {
  const lifetimeSpent = existing.reduce((n, a) => n + a.currentSpend, 0n);
  let lifetime: bigint | null = null;
  if (rule.lifetimeCapMinor != null) {
    lifetime = rule.lifetimeCapMinor - lifetimeSpent;
    if (lifetime <= 0n) return refuse(409, 'lifetime_used', 'that lifetime cap is already used up by what this person has spent under the rule', { lifetimeSpentMinor: lifetimeSpent.toString() });
  }
  let windowSpent = 0n;
  let windowRoom = 0n;
  let windowEnd: bigint | null = null;
  let samePeriod = true;
  for (const a of existing) {
    const live = a.rateLimit ? liveRateLimit(a.rateLimit, now) : null;
    const active = (a.startMs === null || a.startMs <= now) && (a.expiresAtMs === null || now < a.expiresAtMs);
    if (!live || !active || live.spentMinor === 0n || live.endsAtMs === null) continue;
    windowSpent += live.spentMinor;
    windowRoom += live.remainingMinor;
    windowEnd = windowEnd === null || live.endsAtMs > windowEnd ? live.endsAtMs : windowEnd;
    if (capOf(a)?.period !== rule.cap.period) samePeriod = false;
  }
  const carried: Carried = { lifetimeSpentMinor: lifetimeSpent.toString(), windowSpentMinor: windowSpent.toString(), windowEndsAtMs: windowEnd === null ? null : windowEnd.toString() };
  const start = rule.startsAtMs ?? null;
  if (windowEnd === null || (start !== null && start >= windowEnd)) {
    return { ops: [issueOp({ ...rule, lifetimeCapMinor: lifetime }, policyId)], carried };
  }
  const ops: RuleOp[] = [];
  const newRoom = samePeriod ? (rule.cap.limitMinor > windowSpent ? rule.cap.limitMinor - windowSpent : 0n) : rule.cap.limitMinor;
  let bridge = windowRoom < newRoom ? windowRoom : newRoom;
  if (lifetime !== null && bridge > lifetime) bridge = lifetime;
  if (bridge > 0n) {
    ops.push(issueOp({ ...rule, cap: { period: rule.cap.period, limitMinor: bridge }, lifetimeCapMinor: bridge, expiresAtMs: windowEnd < rule.expiresAtMs ? windowEnd : rule.expiresAtMs }, policyId));
  }
  const rest = lifetime === null ? null : lifetime - bridge;
  if (rule.expiresAtMs > windowEnd && (rest === null || rest > 0n)) {
    ops.push(issueOp({ ...rule, startsAtMs: windowEnd, lifetimeCapMinor: rest }, policyId));
  }
  if (ops.length === 0) return refuse(409, 'nothing_left', 'what this person has spent leaves nothing to issue before the rule ends', carried);
  return { ops, carried };
}

/** The ops and the gate for a recipient change, or why it is refused. */
async function recipientOps(sc: SpendContext, orgId: string, policy: PolicyState, change: RecipientChange): Promise<{ ops: RuleOp[]; proven: string[] } | SpendFailure> {
  const ops: RuleOp[] = [];
  const onPolicy = new Map(policy.recipients.map((r) => [r.address, r.kind]));
  const bound = new Map(policy.beneficiaries.map((b) => [b.commitment, b.partnerDeposit]));
  const add = (change.add ?? []).map((r) => ({ address: normalizeSuiAddress(r.address), tag: r.tag }));
  const walletTagged = add.filter((r) => r.tag === 'wallet').map((r) => r.address);
  const proven = walletTagged.length ? await sc.ownership.provenAddresses(orgId, walletTagged) : [];
  const missing = walletTagged.filter((a) => !proven.includes(a));
  if (missing.length) {
    return refuse(409, 'ownership_not_proven', 'a recipient is tagged as a wallet only after its owner signs the ownership proof', { addresses: missing });
  }
  // An exchange tag only for this business's saved exchange account (v2
  // §4.7): the Travel Rule and the sender declaration are built from it.
  const exchangeTagged = add.filter((r) => r.tag === 'exchange').map((r) => r.address);
  const exchanges = exchangeTagged.length ? await sc.ownership.savedExchanges(orgId, exchangeTagged) : [];
  const unsaved = exchangeTagged.filter((a) => !exchanges.includes(a));
  if (unsaved.length) {
    return refuse(409, 'exchange_not_saved', 'a recipient is tagged as an exchange only once it is saved as an exchange account', { addresses: unsaved });
  }
  for (const r of change.remove ?? []) {
    const address = normalizeSuiAddress(r);
    if (!onPolicy.has(address)) return refuse(404, 'not_a_recipient', 'that address is not a verified recipient', { address });
    ops.push({ op: 'remove_recipient', address });
  }
  for (const c of change.removeBeneficiaries ?? []) {
    const commitment = c.toLowerCase();
    if (!bound.has(commitment)) return refuse(404, 'not_a_beneficiary', 'that beneficiary is not verified', { commitment });
    ops.push({ op: 'remove_beneficiary', commitment: new Uint8Array(Buffer.from(commitment, 'hex')) });
  }
  for (const r of add) {
    if (r.tag !== 'wallet' && r.tag !== 'exchange') return refuse(400, 'bad_tag', 'a recipient is tagged as a wallet or an exchange');
    if (onPolicy.has(r.address) && !(change.remove ?? []).map((x) => normalizeSuiAddress(x)).includes(r.address)) {
      return refuse(409, 'already_verified', 'that address is already a verified recipient; remove it first to change its tag', { address: r.address });
    }
    ops.push({ op: 'verify_recipient', address: r.address, kind: r.tag === 'wallet' ? RECIPIENT_TAG.WALLET : RECIPIENT_TAG.EXCHANGE });
  }
  // Sky (24 Oct 2026): a partner deposit address is verified once, by a test
  // deposit the partner confirmed (v2 §4.4), before the wallet binds any
  // beneficiary to it.
  if ((change.addBeneficiaries ?? []).length > 0) {
    const { listDestinations, verifiedDepositAddresses, verifiedDepositAddressesByPartner } = await import('./withdrawals-store.ts');
    const verified = new Set((await verifiedDepositAddresses(sc.db, orgId)).map((a) => normalizeSuiAddress(a)));
    const unverified = [...new Set((change.addBeneficiaries ?? []).map((b) => normalizeSuiAddress(b.partnerDeposit)))].filter((a) => !verified.has(a));
    if (unverified.length) {
      return refuse(409, 'partner_address_unverified', 'a beneficiary is bound only to a partner deposit address this business verified with a test deposit', { addresses: unverified });
    }
    // p2-4.5 review: the commitment is one of THIS business's verified bank
    // accounts (its own, or a supplier's), and it is bound to the deposit
    // address of that account's own partner, so the partner the money lands
    // with is the one that can pay that account.
    const byPartner = await verifiedDepositAddressesByPartner(sc.db, orgId);
    const accounts = new Map((await listDestinations(sc.db, orgId)).filter((d) => d.status === 'verified').map((d) => [d.beneficiaryRef.toLowerCase(), d.partner]));
    for (const b of change.addBeneficiaries ?? []) {
      const commitment = b.commitment.toLowerCase();
      const partner = accounts.get(commitment);
      if (!partner) return refuse(409, 'beneficiary_not_a_destination', "a beneficiary is one of this business's verified bank accounts, named by its commitment", { commitment });
      const deposit = byPartner.get(partner);
      if (!deposit || normalizeSuiAddress(deposit) !== normalizeSuiAddress(b.partnerDeposit)) {
        return refuse(409, 'beneficiary_partner_mismatch', "a bank account is bound only to the deposit address of the partner that pays it", { commitment, partner });
      }
    }
  }
  for (const b of change.addBeneficiaries ?? []) {
    const commitment = b.commitment.toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(commitment)) return refuse(400, 'bad_commitment', 'a beneficiary is named by its 32-byte commitment');
    ops.push({ op: 'verify_beneficiary', commitment: new Uint8Array(Buffer.from(commitment, 'hex')), partnerDeposit: normalizeSuiAddress(b.partnerDeposit) });
  }
  return { ops, proven };
}

// ─── Rules ──────────────────────────────────────────────────────────────────

/** Give a staff member a rule. Optionally verify recipients in the same transaction. */
export async function issueSpendingRule(
  sc: SpendContext,
  input: { orgId: string; requestedBy: string; wallet: WalletMembers; rule: RuleInput; recipients?: RecipientChange; summaryText?: SigningSummaryText },
): Promise<Result> {
  const l = await load(sc, { wallet: input.wallet });
  if (isFailure(l)) return l;
  const policy = currentPolicy(l);
  if (isFailure(policy)) return policy;
  const bad = checkRule(input.rule, policy, l.wallet, l.now);
  if (bad) return bad;
  const spender = normalizeSuiAddress(input.rule.spender);
  const existing = l.held.filter((a) => a.spender === spender && boundTo(a, policy, l.appName));
  if (existing.length > 0) return refuse(409, 'rule_exists', 'this person already has a rule; change it instead');
  const recipients = await recipientOps(sc, input.orgId, policy, input.recipients ?? {});
  if (isFailure(recipients)) return recipients;
  const ops: RuleOp[] = [...recipients.ops];
  const listed = policy.spenders.find((x) => x.spender === spender);
  if (listed && listed.perPaymentMax !== input.rule.perPaymentMaxMinor) ops.push({ op: 'remove_spender', spender });
  if (!listed || listed.perPaymentMax !== input.rule.perPaymentMaxMinor) ops.push({ op: 'add_spender', spender, role: SPEND_ROLE.STAFF, perPaymentMaxMinor: input.rule.perPaymentMaxMinor });
  ops.push(issueOp(input.rule, policy.id));
  return openRule(sc, l, { ...input, policy, ops, dedupeKey: `spend:rule:${spender}`, walletTagAllowed: recipients.proven });
}

/**
 * Change a rule: revoke its allowance and issue the new one in the same
 * transaction, keeping what was spent (carriedIssue: the lifetime cap less
 * current_spend; a window with spending in it is honoured until it renews).
 * A changed per-payment maximum removes and re-adds the spender (the only
 * way the policy changes it), which retires every outstanding approval;
 * their running totals stay, since a total is the address's.
 */
export async function changeSpendingRule(
  sc: SpendContext,
  input: { orgId: string; requestedBy: string; wallet: WalletMembers; rule: RuleInput; summaryText?: SigningSummaryText },
): Promise<(Result & { carried?: Carried }) | SpendFailure> {
  const l = await load(sc, { wallet: input.wallet });
  if (isFailure(l)) return l;
  const policy = currentPolicy(l);
  if (isFailure(policy)) return policy;
  const bad = checkRule(input.rule, policy, l.wallet, l.now);
  if (bad) return bad;
  const spender = normalizeSuiAddress(input.rule.spender);
  const listed = policy.spenders.find((x) => x.spender === spender);
  const existing = l.held.filter((a) => a.spender === spender && boundTo(a, policy, l.appName));
  if (!listed && existing.length === 0) return refuse(404, 'no_rule', 'this person has no rule to change');
  const issued = carriedIssue(existing, input.rule, policy.id, l.now);
  if (isFailure(issued)) return issued;
  const ops: RuleOp[] = existing.map((a) => ({ op: 'revoke_allowance', cap: a.cap, allowance: { objectId: a.id, initialSharedVersion: a.initialSharedVersion } }));
  if (listed && listed.perPaymentMax !== input.rule.perPaymentMaxMinor) ops.push({ op: 'remove_spender', spender });
  if (!listed || listed.perPaymentMax !== input.rule.perPaymentMaxMinor) ops.push({ op: 'add_spender', spender, role: SPEND_ROLE.STAFF, perPaymentMaxMinor: input.rule.perPaymentMaxMinor });
  ops.push(...issued.ops);
  const opened = await openRule(sc, l, { ...input, policy, ops, dedupeKey: `spend:rule:${spender}`, walletTagAllowed: [] });
  return opened.ok ? { ...opened, carried: issued.carried } : opened;
}

/** Take a rule back: revoke every allowance the wallet gave this person, and remove them from the policy. */
export async function revokeSpendingRule(
  sc: SpendContext,
  input: { orgId: string; requestedBy: string; wallet: WalletMembers; spender: string },
): Promise<Result> {
  const l = await load(sc, { wallet: input.wallet });
  if (isFailure(l)) return l;
  const policy = currentPolicy(l);
  if (isFailure(policy)) return policy;
  const spender = normalizeSuiAddress(input.spender);
  // Every allowance the CURRENT wallet funds for this person (bound or not):
  // the wallet holds their caps, so its quorum can revoke them.
  const theirs = l.held.filter((a) => a.spender === spender && a.funder === l.wallet && a.app === l.appName);
  const listed = policy.spenders.some((x) => x.spender === spender);
  if (!listed && theirs.length === 0) return refuse(404, 'no_rule', 'this person has no rule');
  const ops: RuleOp[] = theirs.map((a) => ({ op: 'revoke_allowance', cap: a.cap, allowance: { objectId: a.id, initialSharedVersion: a.initialSharedVersion } }));
  if (listed) ops.push({ op: 'remove_spender', spender });
  return openRule(sc, l, { ...input, policy, ops, dedupeKey: `spend:rule:${spender}`, walletTagAllowed: [] });
}

/**
 * Take back, in one transaction, every staff rule whose holder may no longer
 * pay under one: a member who was removed, a viewer, or an address nobody
 * here holds (lib/server/spend-standing.ts). Each spender's allowances from
 * the current wallet are revoked and the spender is removed from the policy,
 * which stops them at once. The wallet's quorum signs it.
 */
export async function revokeOrphanedRules(
  sc: SpendContext,
  input: { orgId: string; requestedBy: string; wallet: WalletMembers },
): Promise<Result> {
  if (!sc.standing) return refuse(503, 'no_standing', 'who holds each rule cannot be read, so nothing was built');
  const l = await load(sc, { wallet: input.wallet });
  if (isFailure(l)) return l;
  const policy = currentPolicy(l);
  if (isFailure(policy)) return policy;
  const standing = await sc.standing();
  const orphaned = policy.spenders.filter((x) => x.role === SPEND_ROLE.STAFF && standing(x.spender) !== 'member').map((x) => x.spender);
  if (orphaned.length === 0) return refuse(404, 'nothing_orphaned', 'every rule belongs to a current member');
  const ops: RuleOp[] = [];
  for (const spender of orphaned) {
    for (const a of l.held.filter((h) => h.spender === spender && h.funder === l.wallet && h.app === l.appName)) {
      ops.push({ op: 'revoke_allowance', cap: a.cap, allowance: { objectId: a.id, initialSharedVersion: a.initialSharedVersion } });
    }
    ops.push({ op: 'remove_spender', spender });
  }
  const opened = await openRule(sc, l, { ...input, policy, ops, dedupeKey: 'spend:offboard', walletTagAllowed: [] });
  if (opened.ok) {
    await recordAuthorityEvent(sc.db, {
      orgId: input.orgId,
      actorUserId: input.requestedBy,
      action: 'spending_rules_revoke_opened',
      ref: opened.request.id,
      detail: { spenders: orphaned.map((a) => ({ address: a, standing: standing(a) })) },
      now: () => new Date(Number(l.now)),
    });
  }
  return opened;
}

/** Verify or remove recipients and beneficiaries. */
export async function changeRecipients(
  sc: SpendContext,
  input: { orgId: string; requestedBy: string; wallet: WalletMembers; change: RecipientChange },
): Promise<Result> {
  const l = await load(sc, { wallet: input.wallet });
  if (isFailure(l)) return l;
  const policy = currentPolicy(l);
  if (isFailure(policy)) return policy;
  const r = await recipientOps(sc, input.orgId, policy, input.change);
  if (isFailure(r)) return r;
  if (r.ops.length === 0) return refuse(400, 'empty', 'nothing to change');
  return openRule(sc, l, { ...input, policy, ops: r.ops, dedupeKey: 'spend:recipients', walletTagAllowed: r.proven });
}

/** The business-wide limits: per-payment maximum, second-approval threshold, running-total window. */
export async function changePolicyLimits(
  sc: SpendContext,
  input: { orgId: string; requestedBy: string; wallet: WalletMembers; perPaymentMaxMinor?: bigint; secondApprovalThresholdMinor?: bigint; runningWindowMs?: bigint },
): Promise<Result> {
  const l = await load(sc, { wallet: input.wallet });
  if (isFailure(l)) return l;
  const policy = currentPolicy(l);
  if (isFailure(policy)) return policy;
  const ops: RuleOp[] = [];
  const max = input.perPaymentMaxMinor ?? policy.perPaymentMax;
  const threshold = input.secondApprovalThresholdMinor ?? policy.secondApprovalThreshold;
  if (max <= 0n) return refuse(400, 'bad_limit', 'the per-payment maximum must be above zero');
  if (max !== policy.perPaymentMax || threshold !== policy.secondApprovalThreshold) ops.push({ op: 'set_limits', perPaymentMaxMinor: max, secondApprovalThresholdMinor: threshold });
  if (input.runningWindowMs !== undefined && input.runningWindowMs !== policy.runningWindowMs) {
    if (input.runningWindowMs < MIN_WINDOW_MS || input.runningWindowMs > MAX_WINDOW_MS) return refuse(400, 'bad_window', 'the running-total window is an hour to thirty days');
    ops.push({ op: 'set_running_window', windowMs: input.runningWindowMs });
  }
  if (ops.length === 0) return refuse(400, 'empty', 'nothing to change');
  return openRule(sc, l, { ...input, policy, ops, dedupeKey: 'spend:limits', walletTagAllowed: [] });
}

// ─── A second approval ──────────────────────────────────────────────────────

const feeCeiling = (principal: bigint) => (principal * FEE_CEILING_BPS) / BPS;

/**
 * One owner approves one payment within a staff member's rule but above the
 * threshold: `approve_payout`, signed by that owner's own passkey, naming the
 * staff member as payer, the principal plus the fee shown (`max_total`) and
 * the quote's deadline. The owner may not be the maker or the payer.
 */
export async function openSecondApproval(
  sc: SpendContext,
  input: { orgId: string; ownerUserId: string; ownerPasskeyPublicKey: string; intentId: string; payer: string; maxFeeMinor: bigint; settleByMs: bigint },
): Promise<Result> {
  const l = await load(sc);
  if (isFailure(l)) return l;
  const policy = currentPolicy(l);
  if (isFailure(policy)) return policy;
  const ownerKey = new PasskeyPublicKey(fromBase64(input.ownerPasskeyPublicKey));
  const owner = normalizeSuiAddress(ownerKey.toSuiAddress());
  if (!policy.owners.includes(owner)) return refuse(403, 'not_a_wallet_member', 'only a member of the business wallet gives a second approval');
  if (!sc.wallet.readIntent) return refuse(503, 'no_chain', 'the payment cannot be read from the chain');
  let intent: IntentState | null;
  try {
    intent = await sc.wallet.readIntent(normalizeSuiAddress(input.intentId));
  } catch {
    return refuse(502, 'intent_unreadable', 'the payment could not be read from the chain');
  }
  if (!intent || !intent.account || normalizeSuiAddress(intent.account) !== normalizeSuiAddress(sc.wallet.account.objectId)) return refuse(404, 'not_found', 'no such payment');
  if (intent.status !== 0) return refuse(409, 'intent_not_open', 'this payment is no longer waiting to be paid');
  if (intent.expiresAtMs <= l.now) return refuse(409, 'intent_expired', 'this payment has expired');
  if (intent.kind === V2_KIND.CROSS_CHAIN) return refuse(400, 'wrong_pay_path', 'a cross-chain payment is paid from the wallet, not under a rule');
  // The partner is told before the money moves (v2 §4.5): a bank payout, or a payment to a partner deposit address, is never approved here.
  const routed = await payoutRouteOnly(sc.db, input.orgId, { kind: intent.kind, recipient: intent.recipient });
  if (routed) return routed;
  const payer = normalizeSuiAddress(input.payer);
  if (owner === payer || (intent.maker && owner === normalizeSuiAddress(intent.maker))) {
    return refuse(409, 'self_approval', 'a second approval comes from an owner who neither opened nor pays this payment');
  }
  if (!policy.spenders.some((x) => x.spender === payer)) return refuse(409, 'payer_not_a_spender', 'the person paying has no spending rule');
  if (input.maxFeeMinor < 0n || input.maxFeeMinor > feeCeiling(intent.amountMinor)) return refuse(400, 'bad_fee', "the fee shown is above Splashz's 1% ceiling");
  if (input.settleByMs <= l.now || input.settleByMs > intent.expiresAtMs) return refuse(400, 'bad_deadline', "the quote's deadline must be in the future and no later than the payment's expiry");
  // The approval lets the staff member's rule pay this from the wallet: not over funds on hold (v2 §4.3).
  const onHold = await fundsOnHold(sc.wallet, l.wallet, intent.amountMinor + input.maxFeeMinor);
  if (onHold) return onHold;
  // The approval releases the payment to its recipient: only to a fresh CLEAR here (v2 §4.6).
  const screened = await recipientPayable(sc.wallet, input.orgId, intent.recipient, intent.kind, input.ownerUserId);
  if (screened) return screened;
  const g = await gas(sc);
  if (!g) return refuse(503, 'no_sponsor', 'business wallet transactions need a gas sponsor, and none is configured');
  const bytes = await approvePayoutTx(sc.chain, {
    owner,
    account: sc.wallet.account,
    policy: sharedRef(policy),
    intent: { objectId: intent.id, initialSharedVersion: intent.initialSharedVersion },
    payer,
    maxTotalMinor: intent.amountMinor + input.maxFeeMinor,
    settleByMs: input.settleByMs,
    gas: g,
  });
  return openSigningRequest(sc.wallet.signing, {
    orgId: input.orgId,
    requestedBy: input.ownerUserId,
    purpose: 'spend_approval',
    dedupeKey: `spend:approve:${normalizeSuiAddress(intent.id)}`,
    transactionBytes: bytes,
    signer: { kind: 'single', userId: input.ownerUserId, publicKey: toBase64(ownerKey.toSuiBytes()) },
    gasMode: 'sponsored',
    spend: spendScope(l),
    payer,
    openIntent: {
      intentId: normalizeSuiAddress(intent.id),
      recipient: normalizeSuiAddress(intent.recipient),
      amountMinor: intent.amountMinor.toString(),
      kind: intent.kind,
      targetCurrency: intent.targetCurrency,
      fxRateUsdLocal: intent.fxRateUsdLocal.toString(),
      expiresAtMs: intent.expiresAtMs.toString(),
      asset: intent.asset,
    },
  });
}

// ─── A payment under a staff member's rule ──────────────────────────────────

/**
 * One staff member's rule as the chain has it now, for Transfer: the facts the
 * plan (lib/transfer/plan.ts) judges a payment by, and the objects a payment
 * under it names. Read fresh from the chain, never from the page.
 */
export type StaffRuleRead = {
  facts: { rule: StaffRuleFacts | null; policy: PolicyFacts | null; runningTotals: Record<string, string> };
  /** The business wallet that funds the rule. */
  wallet: string;
  /** The staff member's own address on the allowance a payment would draw on; null when they have no rule that can pay. */
  spender: string | null;
  allowance: { objectId: string; initialSharedVersion: string; funder: string } | null;
  policy: { objectId: string; initialSharedVersion: string } | null;
  /** When it was read (ms): requests that executed after this are not in it yet. */
  readAtMs: bigint;
};

/**
 * The rule held by any of `addresses` (the person's own passkey addresses in
 * this business), judged by what the chain says now. A person with no rule
 * gets `rule: null`; a business with no current policy gets `policy: null`.
 * A chain that cannot be read is a failure, never an empty rule.
 */
export async function readStaffRule(sc: SpendContext, input: { addresses: string[] }): Promise<{ ok: true; read: StaffRuleRead } | SpendFailure> {
  const l = await load(sc);
  if (isFailure(l)) return l;
  const view = buildSpendView({ now: l.now, wallet: l.wallet, walletEpoch: l.walletEpoch, policy: l.policy, earlierPolicies: l.earlier, allowances: l.held, spends: [], appName: l.appName });
  const facts = staffFactsFrom(view as unknown as Parameters<typeof staffFactsFrom>[0], input.addresses);
  const mine = new Set(input.addresses.map((a) => normalizeSuiAddress(a)));
  const rule = view.rules.find((r) => r.role === 'staff' && mine.has(normalizeSuiAddress(r.spender)));
  // The allowance a payment draws on is the one the facts were judged by: current, active, with the most room.
  let best: (typeof view.rules)[number]['allowances'][number] | null = null;
  for (const a of rule?.allowances ?? []) {
    if (!a.current || a.state !== 'active') continue;
    if (best === null || BigInt(a.spendableNowMinor) > BigInt(best.spendableNowMinor)) best = a;
  }
  const held = best ? l.held.find((h) => normalizeSuiAddress(h.id) === normalizeSuiAddress(best.allowanceId)) : undefined;
  const current = l.policy && l.policy.wallet === l.wallet && l.policy.walletEpoch === l.walletEpoch ? l.policy : null;
  return {
    ok: true,
    read: {
      facts,
      wallet: l.wallet,
      spender: rule && held ? normalizeSuiAddress(rule.spender) : null,
      allowance: held ? { objectId: normalizeSuiAddress(held.id), initialSharedVersion: held.initialSharedVersion, funder: normalizeSuiAddress(held.funder) } : null,
      policy: current ? { objectId: normalizeSuiAddress(current.id), initialSharedVersion: current.initialSharedVersion } : null,
      readAtMs: l.now,
    },
  };
}

/**
 * Open a staff member's payment under their own rule: the transaction built
 * (create_intent, pay_intent with no second approval, anchor, delete), checked
 * against exactly what is stored for it, sponsored, simulated, and put to its
 * one signer, the staff member's own passkey (purpose `staff_rule_payment`).
 * The rule is the one `read` found; the sender must be that rule's spender.
 * Held funds are never drawn.
 */
export async function openStaffRulePayment(
  sc: SpendContext,
  input: {
    orgId: string;
    userId: string;
    /** The person's active passkey: its compressed public key (base64) and Sui address. */
    signer: { publicKey: string; address: string };
    read: StaffRuleRead;
    payment: Omit<StaffPayment, 'spender' | 'account' | 'policy' | 'allowance' | 'funder' | 'gas'>;
  },
): Promise<Result> {
  const { read } = input;
  if (!read.allowance || !read.policy || !read.spender) return refuse(409, 'no_rule', 'you have no spending rule that can pay this');
  let key: PasskeyPublicKey;
  try {
    key = new PasskeyPublicKey(fromBase64(input.signer.publicKey));
  } catch {
    return refuse(400, 'bad_signer', 'your passkey could not be read');
  }
  const signerAddress = normalizeSuiAddress(key.toSuiAddress());
  if (signerAddress !== normalizeSuiAddress(input.signer.address) || signerAddress !== read.spender) {
    return refuse(409, 'no_passkey_for_rule', 'your spending rule belongs to a passkey you cannot sign with on this site');
  }
  const g = await gas(sc);
  if (!g) return refuse(503, 'no_sponsor', 'business wallet transactions need a gas sponsor, and none is configured');
  // A rule draws on the wallet's address balance only: USDC still in coins is said in one sentence, not as the network's error.
  const drawn = input.payment.amountMinor + input.payment.maxFeeMinor;
  const onHold = (await fundsOnHold(sc.wallet, read.wallet, drawn)) ?? (await usdcStillInCoins(sc.wallet, read.wallet, drawn));
  if (onHold) return onHold;
  let bytes: Uint8Array;
  try {
    bytes = await staffRulePaymentTx(sc.chain, {
      ...input.payment,
      spender: signerAddress,
      account: sc.wallet.account,
      policy: read.policy,
      allowance: { objectId: read.allowance.objectId, initialSharedVersion: read.allowance.initialSharedVersion },
      funder: read.allowance.funder,
      gas: g,
    });
  } catch (error) {
    const e = error as { code?: string; message?: string };
    return refuse(400, e.code ?? 'bad_payment', e.message ?? 'the payment could not be built');
  }
  const staffPay = { policyId: read.policy.objectId, allowanceId: read.allowance.objectId, funder: read.allowance.funder };
  return openSigningRequest(sc.wallet.signing, {
    orgId: input.orgId,
    requestedBy: input.userId,
    purpose: 'staff_rule_payment',
    // The payment reference is the idempotency key on chain too: one intent per reference, ever.
    dedupeKey: `pay:${Buffer.from(input.payment.paymentRef).toString('hex')}`,
    transactionBytes: bytes,
    signer: { kind: 'single', userId: input.userId, publicKey: toBase64(key.toSuiBytes()) },
    gasMode: 'sponsored',
    staffPay,
    staffPayment: { spender: signerAddress, recipient: input.payment.recipient, amountMinor: input.payment.amountMinor, maxFeeMinor: input.payment.maxFeeMinor, policyId: staffPay.policyId, allowanceId: staffPay.allowanceId, kind: input.payment.kind ?? 1 },
  });
}

// ─── After a rotation ───────────────────────────────────────────────────────

type ReissueStep = { purpose: 'spend_reissue' };

function capOf(a: AllowanceState): RuleCap | null {
  const rl = a.rateLimit;
  if (!rl) return null;
  if (rl.window.kind === 'periodic' && rl.window.periodMs === DAY_MS) return { period: 'day', limitMinor: rl.limit };
  if (rl.window.kind === 'calendar' && rl.window.months === 1) return { period: 'month', limitMinor: rl.limit };
  return null;
}

/**
 * After a rotation the earlier generation's policy and rules cannot pay. This
 * reissues them under the new wallet: first its policy (`spend_policy`, with
 * a follow-up step), then, once that lands, one `spend_rule` with the earlier
 * policy's limits, window, recipients (a WALLET tag only while its ownership
 * proof still holds), beneficiaries, spenders, and each unexpired rule's
 * allowance with the same cap and expiry (a lifetime cap carries what is left
 * of it). What could not be carried is listed in `skipped`. Only the rules
 * of current members who may pay are carried (a removed member's, a
 * viewer's, an address nobody here holds are skipped), and the copy runs
 * once per wallet generation: after it executes, `reissueNeeded` is false
 * and a second call is refused, so a rule the owners took back since does
 * not come back.
 */
export async function reissueAfterRotation(
  sc: SpendContext,
  input: { orgId: string; requestedBy: string; wallet: WalletMembers },
): Promise<(Result & { skipped?: string[] }) | SpendFailure> {
  if (!sc.standing) return refuse(503, 'no_standing', 'who holds each rule cannot be read, so nothing was built');
  const l = await load(sc, { wallet: input.wallet });
  if (isFailure(l)) return l;
  const source = l.earlier.find((p) => p.spenders.length > 0 || p.recipients.length > 0 || p.beneficiaries.length > 0);
  if (!source) return refuse(404, 'nothing_to_reissue', 'no earlier spending rules to carry over');
  // Once per wallet generation: afterwards the owners change rules one by
  // one, and a rule they took back must not be copied over again.
  if (await reissuedFor(sc, input.orgId, l.walletEpoch)) return refuse(409, 'nothing_to_reissue', 'the rules were already carried over to this wallet');
  const standing = await sc.standing();
  if (!l.policy) {
    const step: ReissueStep = { purpose: 'spend_reissue' };
    return startSpendPolicy(sc, { orgId: input.orgId, requestedBy: input.requestedBy, wallet: input.wallet, perPaymentMaxMinor: source.perPaymentMax, nextStep: step });
  }
  const policy = currentPolicy(l);
  if (isFailure(policy)) return policy;

  const skipped: string[] = [];
  const ops: RuleOp[] = [];
  if (policy.perPaymentMax !== source.perPaymentMax || policy.secondApprovalThreshold !== source.secondApprovalThreshold) {
    ops.push({ op: 'set_limits', perPaymentMaxMinor: source.perPaymentMax, secondApprovalThresholdMinor: source.secondApprovalThreshold });
  }
  if (policy.runningWindowMs !== source.runningWindowMs) ops.push({ op: 'set_running_window', windowMs: source.runningWindowMs });
  const have = new Set(policy.recipients.map((r) => r.address));
  const walletTagged = source.recipients.filter((r) => r.kind === RECIPIENT_TAG.WALLET && !have.has(r.address)).map((r) => r.address);
  const proven = walletTagged.length ? await sc.ownership.provenAddresses(input.orgId, walletTagged) : [];
  for (const r of source.recipients) {
    if (have.has(r.address)) continue;
    if (r.kind === RECIPIENT_TAG.WALLET && !proven.includes(r.address)) {
      skipped.push(`recipient ${r.address}: its ownership proof no longer holds`);
      continue;
    }
    ops.push({ op: 'verify_recipient', address: r.address, kind: r.kind });
  }
  const haveBeneficiaries = new Set(policy.beneficiaries.map((b) => b.commitment));
  for (const b of source.beneficiaries) {
    if (!haveBeneficiaries.has(b.commitment)) ops.push({ op: 'verify_beneficiary', commitment: new Uint8Array(Buffer.from(b.commitment, 'hex')), partnerDeposit: b.partnerDeposit });
  }
  const spenders = new Set(policy.spenders.map((x) => x.spender));
  for (const sp of source.spenders) {
    if (spenders.has(sp.spender)) continue;
    if (sp.role !== SPEND_ROLE.STAFF) {
      skipped.push(`spender ${sp.spender}: the operator's rule is set up again by Splashz`);
      continue;
    }
    const who = standing(sp.spender);
    if (who !== 'member') {
      skipped.push(`spender ${sp.spender}: not a current member who may pay (${who.replace(/_/g, ' ')})`);
      continue;
    }
    ops.push({ op: 'add_spender', spender: sp.spender, role: sp.role, perPaymentMaxMinor: sp.perPaymentMax });
    spenders.add(sp.spender);
    const old = l.held.filter((a) => a.spender === sp.spender && boundTo(a, source, l.appName));
    const alreadyIssued = l.held.some((a) => a.spender === sp.spender && boundTo(a, policy, l.appName));
    for (const a of alreadyIssued ? [] : old) {
      const cap = capOf(a);
      if (a.expiresAtMs === null || a.expiresAtMs <= l.now) {
        skipped.push(`rule of ${sp.spender}: expired`);
        continue;
      }
      if (!cap) {
        skipped.push(`rule of ${sp.spender}: its cap is not per day or per month`);
        continue;
      }
      // The same rule under the new wallet, carrying what was spent: the
      // lifetime that is left, and a day or month with spending in it
      // honoured until it renews (no fresh window in mid-window).
      const issued = carriedIssue(
        [a],
        { spender: sp.spender, perPaymentMaxMinor: sp.perPaymentMax, cap, expiresAtMs: a.expiresAtMs, startsAtMs: a.startMs !== null && a.startMs > l.now ? a.startMs : null, lifetimeCapMinor: a.lifetimeCap },
        policy.id,
        l.now,
      );
      if (isFailure(issued)) {
        skipped.push(`rule of ${sp.spender}: ${issued.code === 'lifetime_used' ? 'its lifetime cap is used up' : 'nothing is left of it before it ends'}`);
        continue;
      }
      ops.push(...issued.ops);
    }
  }
  if (ops.length === 0) return refuse(409, 'nothing_to_reissue', 'the rules are already carried over', { skipped });
  const opened = await openRule(sc, l, { ...input, policy, ops, dedupeKey: reissueKey(l.walletEpoch), walletTagAllowed: proven });
  return opened.ok ? { ...opened, skipped } : opened;
}

/**
 * The old wallet's quorum revokes the allowances it funded that can no longer
 * pay (stale after a rotation). Storage is refunded to it; nothing else moves.
 */
export async function revokeStaleAllowances(
  sc: SpendContext,
  input: { orgId: string; requestedBy: string; oldWallet: string },
): Promise<Result> {
  const l = await load(sc);
  if (isFailure(l)) return l;
  const old = normalizeSuiAddress(input.oldWallet);
  if (old === l.wallet) return refuse(400, 'not_stale', 'that is the current wallet; take rules back one by one');
  const members = await recordedWalletMembers(sc.db, input.orgId, old);
  if (!members) return refuse(404, 'wallet_unknown', 'Splashz has no record of setting up that wallet for this business');
  const source = l.earlier.find((p) => p.wallet === old);
  const theirs = l.held.filter((a) => a.funder === old && a.app === l.appName);
  if (theirs.length === 0 || !source) return refuse(404, 'nothing_to_revoke', 'that wallet holds no spending rules');
  const ops: RuleOp[] = theirs.map((a) => ({ op: 'revoke_allowance', cap: a.cap, allowance: { objectId: a.id, initialSharedVersion: a.initialSharedVersion } }));
  const g = await gas(sc);
  if (!g) return refuse(503, 'no_sponsor', 'business wallet transactions need a gas sponsor, and none is configured');
  let bytes: Uint8Array;
  try {
    bytes = await spendRuleTx(sc.chain, { wallet: old, account: sc.wallet.account, policy: sharedRef(source), ops, gas: g });
  } catch (error) {
    const e = error as { code?: string; message?: string };
    return refuse(400, e.code ?? 'bad_rule', e.message ?? 'the change could not be built');
  }
  return openSigningRequest(sc.wallet.signing, {
    orgId: input.orgId,
    requestedBy: input.requestedBy,
    purpose: 'spend_rule',
    dedupeKey: `spend:revoke-stale:${old}`,
    transactionBytes: bytes,
    signer: { kind: 'multisig', ...members },
    gasMode: 'sponsored',
    spend: spendScope(l),
    walletTagAllowed: [],
  });
}

/** After a spending-rule request executes: the step that follows it (the reissue after a new policy). */
export async function continueSpendSteps(sc: SpendContext, executed: StoredRequest): Promise<Result | SpendFailure | null> {
  await resolveOffboardedSpenders(sc.db, executed);
  const next = executed.nextStep as ReissueStep | null;
  if (!next || next.purpose !== 'spend_reissue' || executed.purpose !== 'spend_policy') return null;
  const wallet = await recordedWalletMembers(sc.db, executed.orgId, executed.senderAddress);
  if (!wallet) return null;
  return reissueAfterRotation(sc, { orgId: executed.orgId, requestedBy: executed.requestedBy, wallet });
}
