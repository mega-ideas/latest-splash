/**
 * Opening the business's account on Sui (v2 §4.1, step zero).
 *
 * A business wallet hangs off the business's BusinessAccount, and the account
 * did not exist until something called `business_account::submit_application`.
 * Move makes the transaction's SENDER the account's `owner`, the founder, and
 * the business wallet's flows (lib/server/business-wallet.ts) accept only that
 * owner's passkey to nominate the wallet. So the account is opened by a
 * transaction the founder's own passkey signs, never by Splash's operator or
 * a CLI key: Splash only sponsors the gas.
 *
 *   open     An owner (role admin) who is the business's founder, the first
 *            owner (below), with an active passkey on this site, once Splash's
 *            staff approved the business check (KYB_ADMIN_APPROVED or
 *            ACTIVE: openable, below), asks to open the
 *            account. The server builds `submit_application(ssm_number,
 *            kyb_cid, clock)` with the founder's passkey address as sender
 *            and the sponsor as gas owner, and opens a signing request for
 *            it (purpose `open_business_account`, dedupe key `account:open`,
 *            so one is open at a time). The bytes are checked to carry
 *            exactly the two references made here.
 *   execute  The founder signs on their device (the ordinary signing
 *            routes); the server submits. Its follow-up
 *            (`finishAccountOpening`) reads the new account's id from the
 *            transaction's own `ApplicationReceived` event, sent by that
 *            founder, and records it once (a compare-and-set: a second
 *            account never replaces the first).
 *   verify   Then Splash's AdminCap marks it verified (`verify_business`,
 *            lib/server/sui-settlement.ts verifyBusinessOnSui) with the risk
 *            score the KYB case's tier gives (riskScoreForTier, the same as
 *            the admin approval). If that fails, the account id is kept, the
 *            owners are told so in plain words, and `verifyOpenedAccount` is
 *            the retry: it reads `is_verified` first and does nothing twice.
 *            No business wallet is offered until the chain says the account
 *            is verified.
 *
 * Why KYB_ADMIN_APPROVED is enough to open. The staff approval
 * (app/api/admin/kyb/[id]/route.ts, approveOrgKybOnChain) verifies the
 * account and only then moves the business to ACTIVE; a business that had no
 * account yet is left at KYB_ADMIN_APPROVED ("activation is being
 * finalised"). Opening the account is how it gets one, so it must be allowed
 * there, or the business could never become ACTIVE. Once the chain says the
 * account is verified, this module finishes that same step: KYB_ADMIN_APPROVED
 * → ACTIVE, once (a compare-and-set; ACTIVE is never set again, and from no
 * other state). Money opens only then, after is_verified.
 *
 * What goes on chain. The account shows the business's wallet address to
 * anyone, so nothing beside it may name the company. `ssm_number` carries a
 * salted commitment to the org's registration number (or, if the org row has
 * none, the one on its approved KYB case) and its KYB record; `kyb_cid`
 * carries a random reference. An org id can hold the company's e-mail domain
 * (lib/auth/signup-org.ts), so it is not written either. The number, the
 * record and the salt stay in `business_account_references`, where Splash can
 * prove which company an account belongs to. Move only asks that neither field
 * is empty, so this is the app's choice. An account opened before this keeps
 * what it was opened with: no Move function changes either field.
 *
 * Founder before there is an account. With no account on chain there is no
 * on-chain `owner` to read yet, so the founder is the business's first owner:
 * the admin whose membership nobody granted, earliest first, then by id.
 */
import { randomBytes } from 'node:crypto';

import { and, desc, eq, isNull } from 'drizzle-orm';
import { normalizeSuiAddress } from '@mysten/sui/utils';

import { kybGateReason, type KybLifecycleState } from '@/lib/compliance/kyb-state';
import { claimOrgBusinessAccountId, riskScoreForTier } from '@/lib/compliance/org-kyb';
import { businessAccountReferences, kybCases, memberships, organizations, passkeyCredentials, users } from '@/lib/db/schema';
import { newSalt, registrationCommitment, toHex } from '@/lib/evidence/commitment';
import { passkeySuiKey } from '@/lib/server/business-wallet';
import { submitApplicationTx, V2BuildError } from '@/lib/server/sui-v2-builders';
import { openSigningRequest, readRequestForSigner, settleInFlightRequest, type RequestView, type SigningDeps, type SigningFailure } from '@/lib/server/wallet-signing';
import { closeSigningRequest, listSigningRequests, type DrizzleDb, type StoredRequest } from '@/lib/server/wallet-signing-store';

/** The account the signing deps name before there is one: no object has this id, so no command that takes the account can ever decode. */
export const NO_ACCOUNT_ID = '0x0000000000000000000000000000000000000000000000000000000000000000';

export const OPEN_ACCOUNT_DEDUPE_KEY = 'account:open';

/** What the owners are told while the account is open and not yet verified. */
export const VERIFY_PENDING = 'Your account is open on Sui. Splashz still has to mark it verified; try again shortly.';

export type OpeningDeps = {
  db: DrizzleDb;
  /** The signing layer, with `expect.accountId` NO_ACCOUNT_ID when the org has none yet. */
  signing: SigningDeps;
  corePackageId: string;
  /** splash_core's original (defining) package id: the type `ApplicationReceived` is emitted under. */
  corePackageOriginalId: string;
  /** The WebAuthn relying party a passkey must be bound to, to sign here. */
  rpId: string;
  /** The business check's state (KYB): the account is opened and verified only once staff approved it (openable). */
  kybState(orgId: string): Promise<KybLifecycleState>;
  /** KYB_ADMIN_APPROVED → ACTIVE, after the account is verified on chain (the step approveOrgKybOnChain finishes). Throws when the state moved meanwhile. */
  activateKyb(orgId: string): Promise<void>;
  /** An executed transaction's events, or null when the chain has not seen it. */
  readEvents(digest: string): Promise<Array<{ eventType: string; json: unknown }> | null>;
  /** The BusinessAccount as the chain has it, or null when there is no such object. */
  readAccount(objectId: string): Promise<{ owner: string; verified?: boolean } | null>;
  /** `verify_business` with Splash's AdminCap. Throws when it did not happen. */
  verifyOnChain(input: { businessAccountId: string; riskScore: number }): Promise<{ digest: string }>;
  /** The operator's log (never a customer's screen). */
  log?: (line: string) => void;
};

export type OpeningStage = 'none' | 'opening' | 'pending_verify' | 'ready' | 'unavailable';

export type OpeningView = {
  stage: OpeningStage;
  /** The person who opens it, by name; `you` when it is the viewer. Null when the business has no owner. */
  founder: { name: string; you: boolean; hasPasskey: boolean } | null;
  you: { owner: boolean };
  /** Whether Splash has a registration number to open it with. */
  hasRegistrationNumber: boolean;
  /** The business check's words when it is not complete; null when it is. */
  locked: string | null;
  /** The open signing request, if one is waiting for the founder. */
  requestId: string | null;
};

export type OpeningFailure = SigningFailure & { stage?: OpeningStage };
export type OpenResult = { ok: true; stage: 'opening'; request: RequestView } | { ok: true; stage: 'pending_verify' | 'ready'; accountId: string } | OpeningFailure;
export type VerifyResult = { ok: true; stage: 'ready'; accountId: string; digest: string | null } | OpeningFailure;

const refuse = (status: number, code: string, error: string, stage?: OpeningStage): OpeningFailure => ({ ok: false, status, code, error, ...(stage ? { stage } : {}) });

const SUI_ID = /^0x[0-9a-fA-F]{64}$/;

/** Staff approved the business check: the account may be opened and verified. */
export function openable(state: KybLifecycleState): boolean {
  return state === 'ACTIVE' || state === 'KYB_ADMIN_APPROVED';
}

// ─── What the database says ─────────────────────────────────────────────────

type OrgFacts = { accountId: string | null; registrationNumber: string | null };

async function orgFacts(db: DrizzleDb, orgId: string): Promise<OrgFacts | null> {
  const [row] = await db
    .select({ accountId: organizations.suiBusinessAccountId, registrationNumber: organizations.registrationNumber })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!row) return null;
  const accountId = (row.accountId ?? '').trim();
  return { accountId: SUI_ID.test(accountId) ? normalizeSuiAddress(accountId) : null, registrationNumber: (row.registrationNumber ?? '').trim() || null };
}

/** The business's newest approved KYB case: its id, registration number and risk tier. */
async function approvedCase(db: DrizzleDb, orgId: string): Promise<{ id: string; registrationNumber: string; riskTier: string } | null> {
  const [row] = await db
    .select({ id: kybCases.id, registrationNumber: kybCases.registrationNumber, riskTier: kybCases.riskTier })
    .from(kybCases)
    .where(and(eq(kybCases.orgId, orgId), eq(kybCases.state, 'APPROVED')))
    .orderBy(desc(kybCases.updatedAt))
    .limit(1);
  return row ?? null;
}

export type FounderFacts = { userId: string; name: string; passkey: { publicKey: string } | null };

/**
 * The business's first owner, who opens its account: among the owners (role
 * admin), the one whose membership nobody granted, then the earliest, then by
 * id. Their active passkey on this site, the newest, or null.
 */
export async function firstOwner(db: DrizzleDb, orgId: string, rpId: string): Promise<FounderFacts | null> {
  const owners = await db
    .select({ userId: memberships.userId, grantedBy: memberships.grantedBy, createdAt: memberships.createdAt, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.orgId, orgId), eq(memberships.role, 'admin')));
  if (owners.length === 0) return null;
  const [first] = [...owners].sort((a, b) => {
    const granted = Number(a.grantedBy !== null) - Number(b.grantedBy !== null);
    if (granted !== 0) return granted;
    const at = (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0);
    return at !== 0 ? at : a.userId.localeCompare(b.userId);
  });
  const [key] = await db
    .select({ publicKey: passkeyCredentials.publicKey })
    .from(passkeyCredentials)
    .where(and(eq(passkeyCredentials.userId, first.userId), eq(passkeyCredentials.rpId, rpId), isNull(passkeyCredentials.revokedAt)))
    .orderBy(desc(passkeyCredentials.createdAt))
    .limit(1);
  return { userId: first.userId, name: first.name, passkey: key ? { publicKey: key.publicKey } : null };
}

/**
 * The two references this business's account carries, made once and kept. The
 * same company gets the same pair on every retry; a corrected number or a new
 * KYB case (before the account exists) gets a fresh pair with a fresh salt.
 */
async function accountReferences(db: DrizzleDb, facts: { orgId: string; registrationNumber: string; kybRecord: string }): Promise<{ registrationRef: string; kybRef: string }> {
  const salt = newSalt();
  const fresh = {
    registrationNumber: facts.registrationNumber,
    kybRecord: facts.kybRecord,
    salt: toHex(salt),
    registrationRef: `splash-registration:${toHex(registrationCommitment(facts, salt))}`,
    kybRef: `splash-ref:${randomBytes(16).toString('hex')}`,
  };
  await db.insert(businessAccountReferences).values({ orgId: facts.orgId, ...fresh }).onConflictDoNothing({ target: businessAccountReferences.orgId });
  const read = async () => (await db.select().from(businessAccountReferences).where(eq(businessAccountReferences.orgId, facts.orgId)).limit(1))[0];
  const same = (row: Awaited<ReturnType<typeof read>>) => row?.registrationNumber === facts.registrationNumber && row.kybRecord === facts.kybRecord;
  let row = await read();
  if (row && !same(row)) {
    // Only from the pair just read, so two calls at once end on one pair.
    await db
      .update(businessAccountReferences)
      .set({ ...fresh, updatedAt: new Date() })
      .where(and(eq(businessAccountReferences.orgId, facts.orgId), eq(businessAccountReferences.kybRef, row.kybRef)));
    row = await read();
  }
  if (!row || !same(row)) throw new Error('the business account references could not be kept');
  return { registrationRef: row.registrationRef, kybRef: row.kybRef };
}

async function openingRequests(db: DrizzleDb, orgId: string) {
  return (await listSigningRequests(db, orgId)).filter((r) => r.purpose === 'open_business_account');
}

// ─── The state the Wallet page shows ────────────────────────────────────────

/** Where opening the account stands, for this viewer. Reads; changes nothing. */
export async function accountOpeningView(deps: OpeningDeps, input: { orgId: string; userId: string; role: string }): Promise<OpeningView> {
  const kyb = await deps.kybState(input.orgId);
  const facts = await orgFacts(deps.db, input.orgId);
  const founder = await firstOwner(deps.db, input.orgId, deps.rpId);
  const requests = await openingRequests(deps.db, input.orgId);
  const collecting = requests.find((r) => r.status === 'collecting' && r.expiresAt.getTime() > ((deps.signing.now ?? (() => new Date()))()).getTime());
  const inFlight = requests.some((r) => r.status === 'submitting' || r.status === 'unknown');
  let stage: OpeningStage = collecting || inFlight ? 'opening' : 'none';
  if (facts?.accountId) {
    try {
      const account = await deps.readAccount(facts.accountId);
      stage = account ? (account.verified === false ? 'pending_verify' : 'ready') : 'unavailable';
    } catch {
      stage = 'unavailable';
    }
  }
  const caseRow = facts?.registrationNumber ? null : await approvedCase(deps.db, input.orgId);
  return {
    stage,
    founder: founder ? { name: founder.name, you: founder.userId === input.userId, hasPasskey: Boolean(founder.passkey) } : null,
    you: { owner: input.role === 'OWNER' },
    hasRegistrationNumber: Boolean(facts?.registrationNumber || caseRow?.registrationNumber?.trim()),
    locked: openable(kyb) ? null : kybGateReason(kyb),
    requestId: collecting && collecting.signers.some((s) => s.userId === input.userId) ? collecting.id : null,
  };
}

// ─── Open ───────────────────────────────────────────────────────────────────

/**
 * The founder asks to open the business's account on Sui. Idempotent: an
 * account already recorded is answered as it stands; a request already
 * waiting is returned, not opened again; an executed one whose account was
 * never recorded is finished, never opened a second time (Move would happily
 * share a second account).
 */
export async function openBusinessAccount(deps: OpeningDeps, input: { orgId: string; userId: string; role: string }): Promise<OpenResult> {
  if (input.role !== 'OWNER') return refuse(403, 'not_owner', 'Only an owner can open the business account.');
  const kyb = await deps.kybState(input.orgId);
  if (!openable(kyb)) return refuse(403, 'kyb_not_active', `Your business account opens after your business check. ${kybGateReason(kyb)}`.trim());
  const facts = await orgFacts(deps.db, input.orgId);
  if (!facts) return refuse(404, 'not_found', 'This business could not be found.');
  if (facts.accountId) return accountStage(deps, input.orgId, facts.accountId);

  // One the network never took (refused, or past its validity window) is closed first, so the founder can open it again.
  for (const stuck of (await openingRequests(deps.db, input.orgId)).filter((r) => r.status === 'submitting' || r.status === 'unknown')) {
    await settleInFlightRequest(deps.signing, stuck);
  }
  const requests = await openingRequests(deps.db, input.orgId);
  const executed = requests.find((r) => r.status === 'executed');
  if (executed) {
    const finished = await finishAccountOpening(deps, executed);
    return finished.ok ? { ok: true, stage: finished.stage, accountId: finished.accountId } : finished;
  }
  if (requests.some((r) => r.status === 'submitting' || r.status === 'unknown')) {
    return refuse(409, 'opening_in_flight', 'Your account is being opened on Sui. Check again in a minute; nothing else is needed from you.', 'opening');
  }

  const founder = await firstOwner(deps.db, input.orgId, deps.rpId);
  if (!founder) return refuse(409, 'no_owner', 'This business has no owner to open its account.');
  if (founder.userId !== input.userId) {
    return refuse(403, 'not_the_founder', `Only ${founder.name}, who started this business on Splashz, opens its account on Sui. Their passkey becomes its owner.`);
  }
  const now = (deps.signing.now ?? (() => new Date()))();
  for (const waiting of requests.filter((r) => r.status === 'collecting')) {
    if (waiting.expiresAt.getTime() <= now.getTime()) {
      // Its time ran out before the sweep closed it: close it, so a fresh one can be opened.
      await closeSigningRequest(deps.db, { orgId: input.orgId, id: waiting.id, status: 'expired', from: ['collecting'], now });
      continue;
    }
    const view = await readRequestForSigner(deps.signing, { orgId: input.orgId, userId: input.userId, id: waiting.id });
    if (view.ok) return { ok: true, stage: 'opening', request: view.request };
  }
  if (!founder.passkey) return refuse(409, 'no_founder_passkey', 'Add a passkey in Settings first. It becomes the owner of your business account on Sui.');

  const caseRow = await approvedCase(deps.db, input.orgId);
  const registrationNumber = facts.registrationNumber ?? caseRow?.registrationNumber?.trim() ?? '';
  if (!registrationNumber) return refuse(409, 'no_registration_number', 'Splashz has no registration number for your business yet. Add it to your business details, then open the account.');
  const kybRecord = caseRow ? `kyb-case:${caseRow.id}` : `org:${input.orgId}`;

  if (!deps.signing.sponsor) return refuse(503, 'no_sponsor', 'Opening the business account needs Splashz to pay the network fee, and that is not switched on here yet. Nothing was changed.');
  const key = passkeySuiKey(founder.passkey.publicKey);
  const application = await accountReferences(deps.db, { orgId: input.orgId, registrationNumber, kybRecord });
  let bytes: Uint8Array;
  try {
    bytes = await submitApplicationTx({ corePackageId: deps.corePackageId }, { founder: key.address, ...application, gas: await deps.signing.sponsor.gasFor() });
  } catch (error) {
    if (error instanceof V2BuildError) return refuse(400, error.code, `The business account could not be prepared: ${error.message}.`);
    throw error;
  }
  const opened = await openSigningRequest(deps.signing, {
    orgId: input.orgId,
    requestedBy: input.userId,
    purpose: 'open_business_account',
    dedupeKey: OPEN_ACCOUNT_DEDUPE_KEY,
    transactionBytes: bytes,
    signer: { kind: 'single', userId: founder.userId, publicKey: key.suiKey },
    gasMode: 'sponsored',
    application,
  });
  if (!opened.ok) {
    if (opened.code === 'request_open') {
      // Two clicks at once: the other one's request is the one to sign.
      const again = (await openingRequests(deps.db, input.orgId)).find((r) => r.status === 'collecting');
      const view = again ? await readRequestForSigner(deps.signing, { orgId: input.orgId, userId: input.userId, id: again.id }) : null;
      if (view?.ok) return { ok: true, stage: 'opening', request: view.request };
    }
    return opened;
  }
  return { ok: true, stage: 'opening', request: opened.request };
}

async function accountStage(deps: OpeningDeps, orgId: string, accountId: string): Promise<OpenResult> {
  try {
    const account = await deps.readAccount(accountId);
    if (!account) return refuse(502, 'account_unreadable', 'Your business account could not be read from Sui just now. Nothing was changed. Try again shortly.', 'unavailable');
    return { ok: true, stage: account.verified === false ? 'pending_verify' : 'ready', accountId };
  } catch {
    deps.log?.(`[account-opening] org ${orgId}: the account could not be read`);
    return refuse(502, 'account_unreadable', 'Your business account could not be read from Sui just now. Nothing was changed. Try again shortly.', 'unavailable');
  }
}

// ─── After it executes ──────────────────────────────────────────────────────

/** The account id an executed `submit_application` created, from its own ApplicationReceived event, sent by this founder. */
export function openedAccountId(events: ReadonlyArray<{ eventType: string; json: unknown }>, corePackageOriginalId: string, founder: string): string | null {
  const type = `${normalizeSuiAddress(corePackageOriginalId)}::business_account::ApplicationReceived`;
  const ids: string[] = [];
  for (const e of events) {
    let t: string;
    try {
      const [addr, ...rest] = e.eventType.split('::');
      t = [normalizeSuiAddress(addr), ...rest].join('::');
    } catch {
      continue;
    }
    if (t !== type) continue;
    const json = (e.json ?? {}) as { business_account_id?: unknown; owner?: unknown };
    if (typeof json.business_account_id !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(json.business_account_id)) continue;
    if (typeof json.owner !== 'string' || normalizeSuiAddress(json.owner) !== normalizeSuiAddress(founder)) continue;
    ids.push(normalizeSuiAddress(json.business_account_id));
  }
  // One transaction, one account. Anything else is not the transaction this request built.
  return ids.length === 1 ? ids[0] : null;
}

/**
 * The follow-up of an executed `open_business_account` request: record the
 * account it created, once, then ask the chain to mark it verified. Safe to
 * run again (the cron's reconcile and the founder's retry both may).
 */
export async function finishAccountOpening(
  deps: OpeningDeps,
  executed: StoredRequest,
): Promise<{ ok: true; stage: 'pending_verify' | 'ready'; accountId: string } | OpeningFailure> {
  if (executed.purpose !== 'open_business_account' || executed.status !== 'executed') return refuse(409, 'not_executed', 'This request has not opened an account.');
  const digest = executed.executedDigest ?? executed.txDigest;
  let events: Awaited<ReturnType<OpeningDeps['readEvents']>>;
  try {
    events = await deps.readEvents(digest);
  } catch {
    events = null;
  }
  if (!events) return refuse(502, 'not_seen', 'Your account is being opened on Sui. Check again in a minute; nothing else is needed from you.', 'opening');
  const accountId = openedAccountId(events, deps.corePackageOriginalId, executed.senderAddress);
  if (!accountId) {
    deps.log?.(`[account-opening] org ${executed.orgId}: transaction ${digest} names no one account opened by its founder`);
    return refuse(502, 'no_account_event', 'Splashz could not find the account this transaction opened. Nothing else was changed; Splashz support has the details.', 'unavailable');
  }
  const claimed = await claimOrgBusinessAccountId(deps.db, executed.orgId, accountId);
  if (claimed === 'other') {
    deps.log?.(`[account-opening] org ${executed.orgId}: already names another account; ${accountId} was not recorded`);
    return refuse(409, 'account_conflict', 'This business already has an account on Sui. Nothing was changed.', 'unavailable');
  }
  const verified = await verifyOpenedAccount(deps, { orgId: executed.orgId });
  if (verified.ok) return { ok: true, stage: 'ready', accountId };
  // The account id stays recorded either way: the retry finishes the verification.
  return { ok: true, stage: 'pending_verify', accountId };
}

// ─── Verify ─────────────────────────────────────────────────────────────────

const verifying = new Map<string, Promise<VerifyResult>>();

/**
 * Splash marks the business's open account verified (`verify_business`,
 * AdminCap). Idempotent: an account the chain says is verified is answered
 * as such and nothing is sent, and two calls at once share one attempt. Only
 * once staff approved the business check; a business left at
 * KYB_ADMIN_APPROVED is then finished to ACTIVE, once.
 */
export async function verifyOpenedAccount(deps: OpeningDeps, input: { orgId: string }): Promise<VerifyResult> {
  const running = verifying.get(input.orgId);
  if (running) return running;
  const attempt = verifyOnce(deps, input.orgId).finally(() => verifying.delete(input.orgId));
  verifying.set(input.orgId, attempt);
  return attempt;
}

async function verifyOnce(deps: OpeningDeps, orgId: string): Promise<VerifyResult> {
  const kyb = await deps.kybState(orgId);
  if (!openable(kyb)) return refuse(403, 'kyb_not_active', `Splashz marks your account verified once your business check is complete. ${kybGateReason(kyb)}`.trim(), 'pending_verify');
  const facts = await orgFacts(deps.db, orgId);
  if (!facts?.accountId) return refuse(409, 'no_account', 'This business has not opened its account on Sui yet.', 'none');
  const accountId = facts.accountId;
  const isVerified = async (): Promise<boolean | null> => {
    try {
      const account = await deps.readAccount(accountId);
      return account ? account.verified !== false : null;
    } catch {
      return null;
    }
  };
  const before = await isVerified();
  if (before === null) return refuse(502, 'account_unreadable', VERIFY_PENDING, 'pending_verify');
  if (before) return activated(deps, orgId, kyb, { ok: true, stage: 'ready', accountId, digest: null });
  const caseRow = await approvedCase(deps.db, orgId);
  const riskScore = riskScoreForTier(caseRow?.riskTier);
  try {
    const done = await deps.verifyOnChain({ businessAccountId: accountId, riskScore });
    return activated(deps, orgId, kyb, { ok: true, stage: 'ready', accountId, digest: done.digest });
  } catch (error) {
    // The reason is the operator's (no AdminCap here, no gas); the owners get the sentence.
    deps.log?.(`[account-opening] org ${orgId}: verify_business did not complete: ${error instanceof Error ? error.message.replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, '[address]') : 'failed'}`);
    // Someone else's attempt may have landed meanwhile.
    if ((await isVerified()) === true) return activated(deps, orgId, kyb, { ok: true, stage: 'ready', accountId, digest: null });
    return refuse(502, 'verify_pending', VERIFY_PENDING, 'pending_verify');
  }
}

/**
 * The account is verified on chain. A business staff approved but could not
 * activate for want of an account (KYB_ADMIN_APPROVED) is activated now, once;
 * one already ACTIVE is left alone.
 */
async function activated(deps: OpeningDeps, orgId: string, kyb: KybLifecycleState, result: Extract<VerifyResult, { ok: true }>): Promise<VerifyResult> {
  if (kyb !== 'KYB_ADMIN_APPROVED') return result;
  try {
    await deps.activateKyb(orgId);
  } catch {
    // Someone else moved it meanwhile (the staff approval itself, or another retry): what it is now decides.
    if ((await deps.kybState(orgId)) !== 'ACTIVE') {
      deps.log?.(`[account-opening] org ${orgId}: the account is verified, and the business could not be activated`);
      return refuse(502, 'activation_pending', 'Your account is open and verified on Sui. Splashz is finishing your business check; try again shortly.', 'pending_verify');
    }
  }
  return result;
}
