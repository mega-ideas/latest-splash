/**
 * An owner lost their key (Sky, 28 Dec 2026). Splashz has no copy of it, so the
 * only way back is a new key in its place, signed in by the keys that are left.
 *
 *   checking   the owner said what happened. Splashz staff make sure who is
 *              asking (outside this screen) and write down how
 *   approving  another owner, or the person who keeps the backup key, says yes
 *              with their own key. Staff cannot say it for them
 *   ready      30 minutes to make the new key. Over, and somebody says yes again
 *   changing   the new key is made. The keys that are left sign it into the
 *              wallet, the new wallet confirms, the money moves over
 *              (business-wallet.ts startKeyReplacement)
 *   done       the wallet the business account names has the new key in it
 *
 * What each gate is for. Staff open a door and move nothing: no key of theirs is
 * in any wallet, and a request they approved still needs a yes and the owners'
 * signatures. Somebody holding the owner's e-mail but not their keys gets as far
 * as the first gate, and every owner has been told by then. The lost key signs
 * nothing here while the request is open (key-reported-lost.ts), and it comes
 * off the business account when the new wallet takes over.
 */
import { randomUUID } from 'node:crypto';

import { and, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { fromBase64, toBase64 } from '@mysten/sui/utils';

import { PasskeyError, enrolPasskey, findCredential, revokePasskey, suiAddressForPasskey } from '../auth/passkey.ts';
import { lostKeyRequests, organizations, passkeyCredentials, users, walletBackupKeys, type LostKeyStatus } from '../db/schema.ts';
import { DECLINE_REASON_MIN, cleanReason, reasonProblems } from '../limits/rules.ts';
import type { PasskeyBackup } from '../security/status.ts';
import { holderRoleWords } from '../wallet/backup-words.ts';
import { canReplace, isBackupSigner, isOwnerSigner } from '../wallet/key-plan.ts';
import { LOST_NOTE_MAX, NEW_KEY_WINDOW_MS, isCheckMethod, isLostReason, lostReasonLabel } from '../wallet/lost-key-words.ts';
import { backupKeysById } from './backup-keys.ts';
import { LIMIT_DECIDER_ROLES } from './business-limits.ts';
import { continueWalletSteps, currentWalletMembers, startKeyReplacement, walletRegistration, type WalletContext, type WalletMembers } from './business-wallet.ts';
import { proveKey } from './key-proof.ts';
import { listOrgOwners } from './near-threshold-store.ts';
import type { OwnersMessage } from './owners-notifier.ts';
import { confirmWithPasskey, type PasskeyAnswer, type PasskeyRefusal } from './passkey-confirm.ts';
import type { PasskeyVerifier } from './step-up.ts';
import { inTransaction } from './team-admin.ts';
import { recordAuthorityEvent } from './wallet-authority.ts';
import type { RequestView, SigningFailure } from './wallet-signing.ts';
import { listSigningRequests, type DrizzleDb, type SigningStatus, type StoredRequest } from './wallet-signing-store.ts';

export type LostKeyRow = typeof lostKeyRequests.$inferSelect;
type Failure = SigningFailure | PasskeyRefusal;
const refuse = (status: number, code: string, error: string): PasskeyRefusal => ({ ok: false, status, code, error });

export type LostKeyDeps = {
  db: DrizzleDb;
  ctx: WalletContext;
  rpId: string;
  now: () => Date;
  /** The enrolled passkey of a person, refused while they say it is lost; and the same for taking that back. */
  verifyPasskey: PasskeyVerifier;
  verifyFoundPasskey: PasskeyVerifier;
  tellOwners: (message: OwnersMessage) => Promise<unknown>;
  tellStaff: (message: { subject: string; text: string }) => Promise<unknown>;
};

export const LOST_KEY_PATH = '/dashboard/settings/security/lost-key';
const OPEN: LostKeyStatus[] = ['checking', 'approving', 'ready', 'changing'];
const mail = (subject: string, text: string): OwnersMessage => ({ subject, text, path: LOST_KEY_PATH, emailLead: 'See the request:', whatsappTail: 'Open Splashz, Settings, Security, Lost or changed key.' });

/** What the request is at now. A yes is good for 30 minutes; after that somebody has to say it again. */
export function lostKeyStatusNow(row: Pick<LostKeyRow, 'status' | 'readyUntil'>, now: Date): LostKeyStatus {
  return row.status === 'ready' && (row.readyUntil?.getTime() ?? 0) <= now.getTime() ? 'approving' : row.status;
}

const readRow = async (db: DrizzleDb, orgId: string, id: string): Promise<LostKeyRow | null> => {
  const [row] = await db.select().from(lostKeyRequests).where(and(eq(lostKeyRequests.orgId, orgId), eq(lostKeyRequests.id, id))).limit(1);
  return row ?? null;
};
const nameOf = async (db: DrizzleDb, userId: string): Promise<string> => {
  const [u] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.name?.trim() || u?.email || 'An owner';
};
/** The 33-byte key in base64, from the flagged key a wallet stores. */
const rawKey = (stored: string): string => toBase64(fromBase64(stored).slice(1));

// ─── Reading ────────────────────────────────────────────────────────────────

/** The requests of this business that are open, and the reader's own last one that closed in the last day. */
export async function lostKeysOf(db: DrizzleDb, orgId: string): Promise<LostKeyRow[]> {
  return db.select().from(lostKeyRequests).where(and(eq(lostKeyRequests.orgId, orgId), inArray(lostKeyRequests.status, OPEN))).orderBy(desc(lostKeyRequests.createdAt));
}

export type LostKeyWire = {
  id: string;
  who: string;
  mine: boolean;
  status: LostKeyStatus;
  why: string;
  createdAt: string;
  readyUntil: string | null;
  approvedBy: string | null;
  /** Keep the reader's own approval in reach: another owner whose key is in the wallet. */
  youCanApprove: boolean;
  /** The reader may take it back with the key they reported: not one that was stolen, and not once a new key is made. */
  takeBack: boolean;
};

export type LostKeyPage = {
  /** Where the reader stands: their key in the wallet, and whether the rest could put a new one in its place. */
  you: 'no_wallet' | 'not_a_signer' | 'replaceable' | 'not_replaceable';
  requests: LostKeyWire[];
  /** Who else could say yes to the reader's own request. */
  owners: string[];
  holder: { id: string; name: string; role: string } | null;
  /** The signing request the reader's key change is at, and which step it is. */
  change: { id: string; purpose: 'rotate_wallet' | 'confirm_wallet_rotation' | 'rotation_transfer' } | null;
  /** The site a new key is made for. */
  rpId: string;
  /** The reader's own email: a new key is named with it. */
  email: string;
  /** The reader's last request, when it ended. */
  last: { status: 'done' | 'refused' | 'cancelled'; at: string } | null;
};

const CHANGE_STEPS = ['rotate_wallet', 'confirm_wallet_rotation', 'rotation_transfer'] as const;
const WAITING: SigningStatus[] = ['collecting', 'submitting', 'unknown'];

export async function lostKeyPage(deps: Pick<LostKeyDeps, 'db' | 'ctx' | 'now' | 'rpId'>, input: { orgId: string; userId: string }): Promise<LostKeyPage | Failure> {
  const { db } = deps;
  const now = deps.now();
  const current = await currentWalletMembers(deps.ctx, db, input.orgId);
  if (!current.ok && current.code !== 'no_wallet') return current;
  const members = current.ok ? current.members.members : [];
  const rows = await lostKeysOf(db, input.orgId);
  const signer = members.some((m) => m.userId === input.userId);
  const lostIds = new Set(rows.map((r) => r.userId));
  const step = (await listSigningRequests(db, input.orgId, WAITING, CHANGE_STEPS))[0] ?? null;
  const others = members.filter((m) => isOwnerSigner(m.userId) && m.userId !== input.userId && !lostIds.has(m.userId));
  const holderId = members.find((m) => isBackupSigner(m.userId));
  const keys = await backupKeysById(db, input.orgId, members.filter((m) => isBackupSigner(m.userId)).map((m) => m.userId));
  const holder = holderId ? [...keys.values()].find((k) => k.kind === 'holder') ?? null : null;
  const names = new Map<string, string>();
  for (const id of new Set([...rows.map((r) => r.userId), ...others.map((o) => o.userId), ...rows.flatMap((r) => (r.approvedBy && !isBackupSigner(r.approvedBy) ? [r.approvedBy] : []))])) names.set(id, await nameOf(db, id));
  const [reader] = await db.select({ email: users.email }).from(users).where(eq(users.id, input.userId)).limit(1);
  const [ended] = await db
    .select()
    .from(lostKeyRequests)
    .where(and(eq(lostKeyRequests.orgId, input.orgId), eq(lostKeyRequests.userId, input.userId), inArray(lostKeyRequests.status, ['done', 'refused', 'cancelled'])))
    .orderBy(desc(lostKeyRequests.updatedAt))
    .limit(1);
  return {
    you: !current.ok ? 'no_wallet' : !signer ? 'not_a_signer' : canReplace(members, walletRegistration(current.members).threshold, input.userId) ? 'replaceable' : 'not_replaceable',
    requests: rows.map((r) => ({
      id: r.id,
      who: names.get(r.userId) ?? 'An owner',
      mine: r.userId === input.userId,
      status: lostKeyStatusNow(r, now),
      why: lostReasonLabel(r.reason),
      createdAt: r.createdAt.toISOString(),
      readyUntil: lostKeyStatusNow(r, now) === 'ready' ? (r.readyUntil?.toISOString() ?? null) : null,
      approvedBy: r.approvedBy ? (isBackupSigner(r.approvedBy) ? (holder?.holderName ?? 'The backup key') : (names.get(r.approvedBy) ?? 'An owner')) : null,
      youCanApprove: signer && r.userId !== input.userId && !lostIds.has(input.userId),
      takeBack: r.userId === input.userId && r.reason !== 'stolen' && r.status !== 'changing',
    })),
    owners: others.map((o) => names.get(o.userId) ?? 'An owner'),
    holder: holder ? { id: holder.id, name: holder.holderName ?? 'the person who keeps it', role: holderRoleWords(holder.holderRole) } : null,
    change: step && (rows.some((r) => r.status === 'changing') || step.purpose === 'rotation_transfer') ? { id: step.id, purpose: step.purpose as (typeof CHANGE_STEPS)[number] } : null,
    rpId: deps.rpId,
    email: reader?.email ?? '',
    last: ended ? { status: ended.status as 'done' | 'refused' | 'cancelled', at: ended.updatedAt.toISOString() } : null,
  };
}

// ─── 1. The owner says what happened ────────────────────────────────────────

export async function reportLostKey(deps: LostKeyDeps, input: { orgId: string; userId: string; reason: unknown; note: unknown }): Promise<{ ok: true; id: string } | Failure> {
  if (!isLostReason(input.reason)) return refuse(400, 'reason', 'Choose what happened.');
  const note = cleanReason(input.note).slice(0, LOST_NOTE_MAX) || null;
  const current = await currentWalletMembers(deps.ctx, deps.db, input.orgId);
  if (!current.ok) return current.code === 'no_wallet' ? refuse(409, 'no_wallet', 'Your business has no wallet yet, so nothing is locked. Set up a new passkey in Settings, Security.') : current;
  const mine = current.members.members.find((m) => m.userId === input.userId);
  if (!mine) return refuse(409, 'not_a_signer', 'Your key is not in the business wallet, so there is nothing to replace. Set up a new passkey in Settings, Security.');
  if (!canReplace(current.members.members, walletRegistration(current.members).threshold, input.userId)) {
    return refuse(409, 'cannot_replace', 'The keys that are left are not enough to put a new one in. Look for this passkey in the account you saved it to, then write to Support.');
  }
  const now = deps.now();
  const id = `lkr_${randomUUID()}`;
  const made = await inTransaction(deps.db, async (tx) => {
    const rows = await tx
      .insert(lostKeyRequests)
      .values({ id, orgId: input.orgId, userId: input.userId, reason: input.reason as string, note, status: 'checking', oldPublicKey: mine.publicKey, createdAt: now, updatedAt: now })
      .onConflictDoNothing()
      .returning({ id: lostKeyRequests.id });
    if (rows.length === 1) await recordAuthorityEvent(tx, { orgId: input.orgId, actorUserId: input.userId, action: 'lost_key_reported', subjectUserId: input.userId, ref: id, detail: { reason: input.reason }, now: deps.now });
    return rows.length === 1;
  });
  if (!made) return refuse(409, 'already_open', 'You already told us. The request is open below.');
  const [who, [org]] = [await nameOf(deps.db, input.userId), await deps.db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, input.orgId)).limit(1)];
  await deps.tellOwners(
    mail(
      `${who} says their key is lost`,
      `${who} told Splashz that the key they sign with is lost. From now on that key signs nothing on Splashz.\n\nWe check who is asking first. Then another owner, or the person who keeps your backup key, has to say yes. No money moves in this.\n\nIf you do not believe this came from ${who}, call them, then open the request and stop it.`,
    ),
  );
  await deps.tellStaff({ subject: 'An owner lost their key', text: `${who} at ${org?.name ?? 'a business'} says their key is lost. Check who they are, then decide in the console, Lost keys.` });
  return { ok: true, id };
}

// ─── 2. Splashz staff make sure who is asking ───────────────────────────────

export type LostKeyStaff = { email: string; role: string };
export const canCheckLostKeys = (role: string): boolean => (LIMIT_DECIDER_ROLES as readonly string[]).includes(role);
const NOT_STAFF = () => refuse(403, 'role_not_allowed', 'Lost keys are for compliance and operations staff.');

export type LostKeyStaffWire = {
  id: string;
  org: { id: string; name: string };
  who: { name: string; email: string };
  why: string;
  note: string | null;
  status: LostKeyStatus;
  createdAt: string;
  /** Who else is asked, so staff can tell a story that does not fit. */
  otherOwners: Array<{ name: string; email: string }>;
  holder: { name: string; role: string } | null;
  checked: { by: string; how: string; at: string } | null;
};

export async function listLostKeysForStaff(db: DrizzleDb, staff: LostKeyStaff, now: Date = new Date()): Promise<{ ok: true; open: LostKeyStaffWire[]; closed: LostKeyStaffWire[] } | PasskeyRefusal> {
  if (!canCheckLostKeys(staff.role)) return NOT_STAFF();
  const rows = await db
    .select({ r: lostKeyRequests, org: organizations.name, name: users.name, email: users.email })
    .from(lostKeyRequests)
    .innerJoin(organizations, eq(organizations.id, lostKeyRequests.orgId))
    .innerJoin(users, eq(users.id, lostKeyRequests.userId))
    .orderBy(desc(lostKeyRequests.createdAt))
    .limit(200);
  const wires: LostKeyStaffWire[] = [];
  for (const { r, org, name, email } of rows) {
    const owners = await listOrgOwners(db, r.orgId);
    const [holder] = await db.select({ name: walletBackupKeys.holderName, role: walletBackupKeys.holderRole }).from(walletBackupKeys).where(and(eq(walletBackupKeys.orgId, r.orgId), eq(walletBackupKeys.kind, 'holder'), isNull(walletBackupKeys.retiredAt))).limit(1);
    wires.push({
      id: r.id,
      org: { id: r.orgId, name: org },
      who: { name: name || email, email },
      why: lostReasonLabel(r.reason),
      note: r.note,
      status: lostKeyStatusNow(r, now),
      createdAt: r.createdAt.toISOString(),
      otherOwners: owners.filter((o) => o.userId !== r.userId).map((o) => ({ name: o.name, email: o.email })),
      holder: holder ? { name: holder.name ?? 'Not named', role: holderRoleWords(holder.role) } : null,
      checked: r.checkedBy && r.checkedAt ? { by: r.checkedBy.replace(/^operator:/, ''), how: r.checkedHow ?? '', at: r.checkedAt.toISOString() } : null,
    });
  }
  // The longest wait first: a business may be unable to pay.
  const live = (w: LostKeyStaffWire) => ['checking', 'approving', 'ready'].includes(w.status);
  return { ok: true, open: wires.filter(live).sort((a, b) => Number(b.status === 'checking') - Number(a.status === 'checking') || a.createdAt.localeCompare(b.createdAt)), closed: wires.filter((w) => !live(w)).slice(0, 50) };
}

export async function decideLostKeyForStaff(
  deps: { db: DrizzleDb; now: () => Date; tellOwners: (orgId: string, message: OwnersMessage) => Promise<unknown> },
  input: { id: string; staff: LostKeyStaff; action: unknown; method: unknown; reason: unknown },
): Promise<{ ok: true; status: 'approving' | 'refused'; orgId: string; userId: string } | PasskeyRefusal> {
  if (!canCheckLostKeys(input.staff.role)) return NOT_STAFF();
  if (input.action !== 'approve' && input.action !== 'refuse') return refuse(400, 'bad_action', 'Choose yes or no.');
  if (input.action === 'approve' && !isCheckMethod(input.method)) return refuse(400, 'method', 'Choose how you made sure who it is.');
  const problems = reasonProblems(input.reason, DECLINE_REASON_MIN);
  if (problems.length > 0) return refuse(400, 'bad_reason', `Write down what you saw, for the record. ${problems.join(' ')}`);
  const how = `${isCheckMethod(input.method) ? `${input.method}: ` : ''}${cleanReason(input.reason)}`;
  const by = `operator:${input.staff.email.trim().toLowerCase()}`;
  const now = deps.now();
  // Yes only opens the first gate. No closes the request at any point before the new key is made.
  const from: LostKeyStatus[] = input.action === 'approve' ? ['checking'] : ['checking', 'approving', 'ready'];
  const status = input.action === 'approve' ? ('approving' as const) : ('refused' as const);
  const row = await inTransaction(deps.db, async (tx) => {
    const [out] = await tx
      .update(lostKeyRequests)
      .set({ status, checkedBy: by, checkedHow: how, checkedAt: now, updatedAt: now, ...(status === 'refused' ? { closedBy: by, closedAt: now } : {}) })
      .where(and(eq(lostKeyRequests.id, input.id), inArray(lostKeyRequests.status, from)))
      .returning();
    if (out) await recordAuthorityEvent(tx, { orgId: out.orgId, actorUserId: by, action: status === 'approving' ? 'lost_key_checked' : 'lost_key_refused', subjectUserId: out.userId, ref: out.id, detail: { how, role: input.staff.role }, now: deps.now });
    return out ?? null;
  });
  if (!row) return refuse(409, 'already_decided', 'Somebody already decided this one, or it was taken back.');
  const who = await nameOf(deps.db, row.userId);
  await deps.tellOwners(
    row.orgId,
    status === 'approving'
      ? mail(`Say yes to a new key for ${who}?`, `Splashz checked who is asking, and it is ${who}. Now another owner, or the person who keeps your backup key, has to say yes with their own key. Then ${who} has 30 minutes to make a new one.\n\nIf you do not agree, open the request and stop it.`)
      : mail(`The lost key request of ${who} was closed`, `Splashz could not make sure who was asking, so the request is closed. Nothing changed: the old key is in the wallet as before. Write to Support if this was real.`),
  );
  return { ok: true, status, orgId: row.orgId, userId: row.userId };
}

// ─── 3. Another owner, or the backup key, says yes ──────────────────────────

export async function approveLostKey(
  deps: LostKeyDeps,
  input: { orgId: string; userId: string; id: string; answer: PasskeyAnswer; /** The backup key says it, on this computer. */ backupKeyId?: string | null },
): Promise<{ ok: true; readyUntil: string } | Failure> {
  const { db } = deps;
  const now = deps.now();
  const row = await readRow(db, input.orgId, input.id);
  if (!row) return refuse(404, 'not_found', 'That request was not found.');
  if (lostKeyStatusNow(row, now) !== 'approving') return refuse(409, 'not_waiting', row.status === 'checking' ? 'Splashz is still checking who is asking.' : 'This request is not waiting for a yes any more.');
  const current = await currentWalletMembers(deps.ctx, db, input.orgId);
  if (!current.ok) return current;
  const members = current.members.members;
  const who = await nameOf(db, row.userId);
  const summary = `Let ${who} make a new key for the business wallet.`;
  // A yes counts for one 30 minutes only: the time of the last one is part of what is signed.
  const subject = { action: 'approve_lost_key', id: row.id, lostUserId: row.userId, after: row.readyUntil?.getTime() ?? 0 };
  let by: string;
  if (input.backupKeyId) {
    const key = members.some((m) => m.userId === input.backupKeyId) ? (await backupKeysById(db, input.orgId, [input.backupKeyId])).get(input.backupKeyId) : undefined;
    if (!key || key.kind !== 'holder') return refuse(409, 'not_the_backup', 'That is not the backup key of this wallet.');
    const proof = await proveKey({ orgId: input.orgId, purpose: 'approve_lost_key', subject, summary, publicKey: key.publicKey, answer: input.answer, now });
    if (!proof.ok) return proof;
    by = key.id;
  } else {
    if (input.userId === row.userId) return refuse(403, 'not_yourself', 'Somebody else has to say yes to your new key.');
    if (!members.some((m) => m.userId === input.userId)) return refuse(403, 'not_a_signer', 'Only an owner whose key is in the wallet can say yes.');
    const confirmed = await confirmWithPasskey({ db, now: deps.now, verifyPasskey: deps.verifyPasskey }, { orgId: input.orgId, userId: input.userId, subjectId: row.id, subject, summary, answer: input.answer, purpose: 'LOST_KEY' });
    if (!confirmed.ok) return confirmed;
    by = input.userId;
  }
  const readyUntil = new Date(now.getTime() + NEW_KEY_WINDOW_MS);
  const done = await inTransaction(db, async (tx) => {
    const out = await tx
      .update(lostKeyRequests)
      .set({ status: 'ready', approvedBy: by, approvedAt: now, readyUntil, updatedAt: now })
      .where(and(eq(lostKeyRequests.id, row.id), eq(lostKeyRequests.status, row.status), row.readyUntil ? eq(lostKeyRequests.readyUntil, row.readyUntil) : isNull(lostKeyRequests.readyUntil)))
      .returning({ id: lostKeyRequests.id });
    if (out.length === 1) await recordAuthorityEvent(tx, { orgId: input.orgId, actorUserId: input.userId, action: 'lost_key_approved', subjectUserId: row.userId, ref: row.id, detail: { by }, now: deps.now });
    return out.length === 1;
  });
  if (!done) return refuse(409, 'changed', 'This request changed while you were looking at it. Look again.');
  await deps.tellOwners(mail(`${who} can make a new key now`, `Somebody said yes to a new key for ${who}. ${who} has 30 minutes to make it, on the device they use now.\n\nIf this is wrong, open the request and stop it now.`));
  return { ok: true, readyUntil: readyUntil.toISOString() };
}

// ─── 4. The new key ─────────────────────────────────────────────────────────

/** The new key is saved as this person's passkey, and the change of the wallet is opened for the keys that are left. */
export async function saveNewKey(
  deps: LostKeyDeps,
  input: { orgId: string; userId: string; id: string; publicKey: unknown; browserId?: string | null; backup: PasskeyBackup | null; answer: PasskeyAnswer },
): Promise<{ ok: true; request: RequestView | null; problem: string | null } | Failure> {
  const { db, rpId } = deps;
  const now = deps.now();
  const row = await readRow(db, input.orgId, input.id);
  if (!row || row.userId !== input.userId) return refuse(404, 'not_found', 'That request was not found.');
  if (lostKeyStatusNow(row, now) !== 'ready') return refuse(409, 'not_ready', row.status === 'ready' ? 'The 30 minutes are over. Somebody has to say yes again.' : 'This request is not ready for a new key.');
  const publicKey = String(input.publicKey ?? '');
  let suiAddress: string;
  try {
    suiAddress = await suiAddressForPasskey(publicKey);
  } catch {
    return refuse(400, 'bad_key', 'That key could not be read. Make it again.');
  }
  const current = await currentWalletMembers(deps.ctx, db, input.orgId);
  if (!current.ok) return current;
  if (publicKey === rawKey(row.oldPublicKey)) return refuse(409, 'same_key', 'That is the key you told us you lost. If you found it, take this request back instead.');
  const inWallet = current.members.members.some((m) => rawKey(m.publicKey) === publicKey);
  const [other] = await db.select({ id: walletBackupKeys.id }).from(walletBackupKeys).where(eq(walletBackupKeys.publicKey, publicKey)).limit(1);
  const [theirs] = await db.select({ id: passkeyCredentials.id }).from(passkeyCredentials).where(and(eq(passkeyCredentials.publicKey, publicKey), ne(passkeyCredentials.userId, input.userId))).limit(1);
  if (inWallet || other || theirs) return refuse(409, 'key_in_use', 'That key is already in use on Splashz. Make a new one.');

  const proof = await proveKey({ orgId: input.orgId, purpose: 'new_key', subject: { id: row.id, publicKey }, summary: 'Make this my new key.', publicKey, answer: input.answer, now });
  if (!proof.ok) return proof;

  let saved = false;
  try {
    saved = await inTransaction(db, async (tx) => {
      const out = await tx
        .update(lostKeyRequests)
        .set({ status: 'changing', newPublicKey: publicKey, updatedAt: now })
        .where(and(eq(lostKeyRequests.id, row.id), eq(lostKeyRequests.status, 'ready'), eq(lostKeyRequests.readyUntil, row.readyUntil as Date)))
        .returning({ id: lostKeyRequests.id });
      if (out.length !== 1) return false;
      const old = await findCredential(tx, { userId: input.userId, rpId });
      if (old?.publicKey !== publicKey) {
        if (old) await revokePasskey(tx, old.id);
        // The stored name of a passkey is its Sui address (passkey_credentials.credential_id).
        await enrolPasskey(tx, { userId: input.userId, credentialId: suiAddress, publicKey, rpId, browserId: input.browserId, backup: input.backup });
      }
      await recordAuthorityEvent(tx, { orgId: input.orgId, actorUserId: input.userId, action: 'lost_key_new_key', subjectUserId: input.userId, ref: row.id, detail: { address: suiAddress }, now: deps.now });
      return true;
    });
  } catch (error) {
    if (error instanceof PasskeyError) return refuse(409, error.code, error.message);
    throw error;
  }
  if (!saved) return refuse(409, 'changed', 'This request changed while you were making the key. Look again.');
  const opened = await openKeyChange(deps, { orgId: input.orgId, userId: input.userId, id: row.id });
  // The key is saved either way. What stopped the change is said, and the page offers it again.
  return opened.ok ? { ok: true, request: opened.request, problem: null } : { ok: true, request: null, problem: opened.error };
}

// ─── 5. The keys that are left sign it in ───────────────────────────────────

/** Open the change of the wallet, or the step it stopped at. Every step is signed by keys, so asking twice is safe. */
export async function openKeyChange(deps: Pick<LostKeyDeps, 'db' | 'ctx' | 'now'>, input: { orgId: string; userId: string; id: string }): Promise<{ ok: true; request: RequestView | null } | Failure> {
  const row = await readRow(deps.db, input.orgId, input.id);
  if (!row || row.userId !== input.userId) return refuse(404, 'not_found', 'That request was not found.');
  if (row.status !== 'changing' || !row.newPublicKey) return refuse(409, 'not_changing', 'There is no key change to go on with.');
  const current = await currentWalletMembers(deps.ctx, deps.db, input.orgId);
  if (!current.ok) return current;
  if (current.members.members.some((m) => rawKey(m.publicKey) === row.newPublicKey)) {
    await closeReplaced(deps, row);
    return { ok: true, request: null };
  }
  const requests = await listSigningRequests(deps.db, input.orgId, undefined, CHANGE_STEPS);
  // Already waiting for signatures: the page shows it by its id.
  if (requests.some((r) => WAITING.includes(r.status))) return { ok: true, request: null };
  if (current.account.pendingWallet) {
    // The new wallet is proposed and its confirmation was never signed in time: open that one again.
    const proposed = requests.find((r) => {
      const next = r.nextStep as (WalletMembers & { purpose?: string }) | null;
      return r.purpose === 'rotate_wallet' && r.status === 'executed' && next?.purpose === 'confirm_wallet_rotation' && next.members.some((m) => rawKey(m.publicKey) === row.newPublicKey) && walletRegistration(next).address === current.account.pendingWallet;
    });
    const next = proposed ? await continueWalletSteps(deps.ctx, proposed) : null;
    return next ?? refuse(409, 'change_waiting', 'Another change of keys is waiting. Finish it or withdraw it on the Wallet page first.');
  }
  return startKeyReplacement(deps.ctx, { orgId: input.orgId, requestedBy: input.userId, current: current.members, lostUserId: input.userId, newPublicKey: row.newPublicKey });
}

async function closeReplaced(deps: { db: DrizzleDb; now: () => Date }, row: LostKeyRow): Promise<boolean> {
  const now = deps.now();
  return inTransaction(deps.db, async (tx) => {
    const out = await tx.update(lostKeyRequests).set({ status: 'done', closedAt: now, closedBy: row.userId, updatedAt: now }).where(and(eq(lostKeyRequests.id, row.id), eq(lostKeyRequests.status, 'changing'))).returning({ id: lostKeyRequests.id });
    if (out.length === 1) await recordAuthorityEvent(tx, { orgId: row.orgId, actorUserId: row.userId, action: 'lost_key_replaced', subjectUserId: row.userId, ref: row.id, now: deps.now });
    return out.length === 1;
  });
}

/** A new wallet took over (`confirm_wallet_rotation` executed): the requests whose new key is in it are finished. */
export async function lostKeysReplaced(deps: { db: DrizzleDb; now: () => Date; tellOwners: (message: OwnersMessage) => Promise<unknown> }, executed: Pick<StoredRequest, 'orgId' | 'purpose' | 'signers'>): Promise<void> {
  if (executed.purpose !== 'confirm_wallet_rotation') return;
  const keys = new Set(executed.signers.map((s) => rawKey(s.publicKey)));
  const rows = await deps.db.select().from(lostKeyRequests).where(and(eq(lostKeyRequests.orgId, executed.orgId), eq(lostKeyRequests.status, 'changing')));
  for (const row of rows) {
    if (!row.newPublicKey || !keys.has(row.newPublicKey) || !(await closeReplaced(deps, row))) continue;
    const who = await nameOf(deps.db, row.userId);
    await deps.tellOwners(mail(`${who} has a new key`, `The new key of ${who} is in your business wallet, and the lost one is out of it. Your wallet has a new address now. The last step moves the money over: the old wallet's keys sign it, so open Splashz and look if it still waits for you.\n\nTell anyone who pays you straight to your wallet about the new address.`));
  }
}

// ─── Taking it back ─────────────────────────────────────────────────────────

const STOPPABLE: LostKeyStatus[] = ['checking', 'approving', 'ready', 'changing'];

/** A key change that was stopped after the new key was made: the passkey saved here is the one in the wallet again. */
async function putOldKeyBack(db: DrizzleDb, input: { userId: string; rpId: string; oldPublicKey: string; newPublicKey: string }): Promise<void> {
  const saved = await findCredential(db, input);
  if (saved && saved.publicKey !== input.newPublicKey) return;
  if (saved) await revokePasskey(db, saved.id);
  await enrolPasskey(db, { userId: input.userId, credentialId: await suiAddressForPasskey(input.oldPublicKey), publicKey: input.oldPublicKey, rpId: input.rpId });
}

/** The owner found the key, or another owner does not believe it. Signed with a passkey either way; the lost one counts here, because using it shows it is not lost. */
export async function cancelLostKey(deps: LostKeyDeps, input: { orgId: string; userId: string; id: string; answer: PasskeyAnswer }): Promise<{ ok: true } | Failure> {
  const row = await readRow(deps.db, input.orgId, input.id);
  if (!row) return refuse(404, 'not_found', 'That request was not found.');
  if (!STOPPABLE.includes(row.status)) return refuse(409, 'closed', 'This request is closed already.');
  const mine = row.userId === input.userId;
  if (row.status === 'changing' && mine) return refuse(409, 'changing', 'Your new key is made already. Go on with the change, or ask another owner to stop it.');
  // Whoever has a stolen phone can unlock it too, perhaps. Then using the key shows nothing.
  if (mine && row.reason === 'stolen') return refuse(409, 'stolen', 'You told us it was stolen, so that key cannot take the request back. Another owner can, or write to Support.');
  if (!mine) {
    const current = await currentWalletMembers(deps.ctx, deps.db, input.orgId);
    if (!current.ok) return current;
    if (!current.members.members.some((m) => m.userId === input.userId)) return refuse(403, 'not_a_signer', 'Only an owner whose key is in the wallet can stop this.');
    if (row.status === 'changing' && (current.account.pendingWallet || (await listSigningRequests(deps.db, input.orgId, WAITING, CHANGE_STEPS)).length > 0)) {
      return refuse(409, 'changing', 'The change of the wallet is open. Decline it or withdraw it on the Wallet page first, then stop the request here.');
    }
  }
  const who = await nameOf(deps.db, row.userId);
  const confirmed = await confirmWithPasskey(
    { db: deps.db, now: deps.now, verifyPasskey: mine ? deps.verifyFoundPasskey : deps.verifyPasskey },
    { orgId: input.orgId, userId: input.userId, subjectId: row.id, subject: { action: 'cancel_lost_key', id: row.id }, summary: mine ? 'I have my key. Take the request back.' : `Stop the lost key request of ${who}.`, answer: input.answer, purpose: 'LOST_KEY' },
  );
  if (!confirmed.ok) return confirmed;
  const now = deps.now();
  const done = await inTransaction(deps.db, async (tx) => {
    const out = await tx
      .update(lostKeyRequests)
      .set({ status: 'cancelled', closedBy: input.userId, closedAt: now, updatedAt: now })
      .where(and(eq(lostKeyRequests.id, row.id), eq(lostKeyRequests.status, row.status)))
      .returning({ id: lostKeyRequests.id });
    // The wallet still holds the old key. Left with the new one saved here, the person could sign nothing at all.
    if (out.length === 1 && row.newPublicKey) await putOldKeyBack(tx, { userId: row.userId, rpId: deps.rpId, oldPublicKey: rawKey(row.oldPublicKey), newPublicKey: row.newPublicKey });
    if (out.length === 1) await recordAuthorityEvent(tx, { orgId: input.orgId, actorUserId: input.userId, action: 'lost_key_cancelled', subjectUserId: row.userId, ref: row.id, now: deps.now });
    return out.length === 1;
  });
  if (!done) return refuse(409, 'changed', 'This request changed while you were looking at it. Look again.');
  await deps.tellOwners(mail(mine ? `${who} found their key` : `The lost key request of ${who} was stopped`, `${mine ? `${who} signed with the key, so it is not lost.` : `${await nameOf(deps.db, input.userId)} stopped it.`} Nothing changed in your wallet. That key signs again as before.`));
  return { ok: true };
}
