/**
 * New sign-in codes for somebody who lost every way to give one: their devices, their code app, their passkey and their
 * recovery codes (Sky, 28 Dec 2026: "build a way for staff").
 *
 * Talking a help desk into it is the usual way into an account that asks for codes. So:
 *
 *   asked for    with the right password, or Google, never by an e-mail or a call. The person and the other owners are told
 *   checking     staff call the person on a number we already have and make sure it is them. The person reads the request
 *                number from their screen, and staff type it: without it there is no yes, so nobody at Splashz can do this
 *                alone, and a call to the wrong person does not fit the request
 *   waiting      24 hours, for whoever did not ask to stop it. A new password stops it, and so does signing in with a code
 *   done         in the browser that asked, with the password again, the person sets new codes. The old codes, recovery
 *                codes and devices end in that same moment
 *
 * Codes are never off. Staff cannot turn them off, see one, or set one, and nothing here touches a passkey or money.
 */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';

import { and, desc, eq, gt, inArray, lt, sql } from 'drizzle-orm';

import { CODE_RESET_NOTE_MAX, CODE_RESET_NOTE_MIN, CODE_RESET_OPEN_MS, CODE_RESET_WAIT_MS } from '../auth/code-reset-words.ts';
import { lostKeyRequests, memberships, organizations, signInCodeResets, users } from '../db/schema.ts';
import { DECLINE_REASON_MIN, cleanReason, reasonProblems } from '../limits/rules.ts';
import { isCheckMethod } from '../wallet/lost-key-words.ts';
import { LIMIT_DECIDER_ROLES } from './business-limits.ts';
import { listOrgOwners } from './near-threshold-store.ts';
import type { PasskeyRefusal } from './passkey-confirm.ts';
import { RATE_LIMITS, reserveHit } from './rate-limit.ts';
import { stepUpKey } from './step-up.ts';
import { inTransaction } from './team-admin.ts';
import { recordAuthorityEvent } from './wallet-authority.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export type CodeResetRow = typeof signInCodeResets.$inferSelect;
/** `open` is a wait that is over: new codes can be set now. `stopped` is also one that ran out, or whose password changed. */
export type CodeResetState = 'checking' | 'waiting' | 'open' | 'done' | 'refused' | 'stopped';
/** What to tell people about it. The route sends it: nothing here knows about e-mail. */
export type ResetNews = { person: { userId: string; email: string }; toPerson: { subject: string; text: string }; orgId: string | null; toOwners: { subject: string; text: string } | null };

const OPEN = ['checking', 'waiting'] as const;
export const NUMBER_TRIES = 5;
const DAY = 24 * 60 * 60_000;
const refuse = (status: number, code: string, error: string): PasskeyRefusal => ({ ok: false, status, code, error });
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const mac = (text: string) => createHmac('sha256', stepUpKey()).update(text).digest('hex');
const digits = (text: string) => text.replace(/\D/g, '');

/** Eight digits, so it is not taken for a sign-in code. Made from what the browser holds, so only that browser can show it. */
const numberOf = (token: string): string => {
  const n = String(Number(BigInt(`0x${mac(`code-reset-number:${token}`)}`) % 100_000_000n)).padStart(8, '0');
  return `${n.slice(0, 4)} ${n.slice(4)}`;
};
const numberHash = (id: string, number: string) => mac(`code-reset:${id}:${digits(number)}`);

export function codeResetState(row: Pick<CodeResetRow, 'status' | 'opensAt' | 'endsAt' | 'credentialVersion'>, credentialVersion: number, now: Date): CodeResetState {
  if (row.status !== 'checking' && row.status !== 'waiting') return row.status;
  if (row.credentialVersion !== credentialVersion) return 'stopped';
  if (row.status === 'checking') return 'checking';
  if ((row.endsAt?.getTime() ?? 0) <= now.getTime()) return 'stopped';
  return (row.opensAt?.getTime() ?? Infinity) <= now.getTime() ? 'open' : 'waiting';
}

async function personOf(db: DrizzleDb, userId: string): Promise<{ userId: string; name: string; email: string; version: number; org: { id: string; name: string; role: string } | null }> {
  const [row] = await db
    .select({ name: users.name, email: users.email, version: users.credentialVersion, orgId: memberships.orgId, role: memberships.role, org: organizations.name })
    .from(users)
    .leftJoin(memberships, eq(memberships.userId, users.id))
    .leftJoin(organizations, eq(organizations.id, memberships.orgId))
    .where(eq(users.id, userId))
    .limit(1);
  return { userId, name: row?.name?.trim() || row?.email || 'Somebody', email: row?.email ?? '', version: row?.version ?? -1, org: row?.orgId ? { id: row.orgId, name: row.org ?? row.orgId, role: row.role ?? '' } : null };
}

async function record(db: DrizzleDb, row: Pick<CodeResetRow, 'id' | 'userId'>, orgId: string | null, by: string, action: 'code_reset_asked' | 'code_reset_checked' | 'code_reset_refused' | 'code_reset_stopped' | 'code_reset_done', now: Date, detail: Record<string, unknown> = {}): Promise<void> {
  if (orgId) await recordAuthorityEvent(db, { orgId, actorUserId: by, action, subjectUserId: row.userId, ref: row.id, detail, now: () => now });
}

// ─── The person ─────────────────────────────────────────────────────────────

/** What this browser is told about its own request. The number is only ever shown here. */
export type HelpWire = { state: 'checking' | 'waiting' | 'refused' | 'stopped'; number: string; opensAt: string | null };

/** The request this browser made, if it made one for this person lately. */
export async function resetOfBrowser(db: DrizzleDb, input: { userId: string; credentialVersion: number; token: string | null; now: Date }): Promise<{ id: string; open: true } | { id: string; open: false; help: HelpWire } | null> {
  if (!input.token) return null;
  const [row] = await db.select().from(signInCodeResets).where(and(eq(signInCodeResets.tokenHash, sha(input.token)), eq(signInCodeResets.userId, input.userId))).limit(1);
  if (!row) return null;
  const state = codeResetState(row, input.credentialVersion, input.now);
  if (state === 'done') return null;
  if (state === 'open') return { id: row.id, open: true };
  return { id: row.id, open: false, help: { state, number: numberOf(input.token), opensAt: state === 'waiting' ? (row.opensAt?.toISOString() ?? null) : null } };
}

/** Asked on the screen that wants a code, so the password was right a moment ago. Asking again from the same browser changes nothing. */
export async function askForNewCodes(
  db: DrizzleDb,
  input: { userId: string; credentialVersion: number; deviceName: string; note: unknown; token: string | null; now: Date },
): Promise<{ ok: true; help: HelpWire; token: string; news: ResetNews | null } | PasskeyRefusal> {
  const { userId, now } = input;
  const mine = await resetOfBrowser(db, input);
  if (mine?.open) return refuse(409, 'start_again', 'You can set new codes now. Sign in again in this browser.');
  if (mine && (mine.help.state === 'checking' || mine.help.state === 'waiting')) return { ok: true, help: mine.help, token: input.token as string, news: null };
  const note = cleanReason(input.note);
  if (note.length < CODE_RESET_NOTE_MIN || note.length > CODE_RESET_NOTE_MAX) return refuse(400, 'note', 'Tell us in a sentence what happened to your phone and your laptop.');
  // Counted for this password: somebody who knows it cannot use up the asking of the person who then changes it.
  const hit = await reserveHit(db, { ...RATE_LIMITS.codeResetUser, key: `${userId}:${input.credentialVersion}`, now });
  if (!hit.allowed) return refuse(429, 'too_many', 'You asked a few times today already. Wait a day, or write to Support.');
  const token = randomBytes(32).toString('base64url');
  const id = `scr_${randomUUID()}`;
  const who = await personOf(db, userId);
  const made = await inTransaction(db, async (tx) => {
    // The newest browser counts. Somebody who knows the password could ask too, and then staff start from the beginning.
    const older = await tx.update(signInCodeResets).set({ status: 'stopped', closedBy: userId, closedAt: now, updatedAt: now }).where(and(eq(signInCodeResets.userId, userId), inArray(signInCodeResets.status, [...OPEN]))).returning({ id: signInCodeResets.id });
    const [row] = await tx
      .insert(signInCodeResets)
      .values({ id, userId, credentialVersion: input.credentialVersion, tokenHash: sha(token), numberHash: numberHash(id, numberOf(token)), deviceName: input.deviceName, note, status: 'checking', createdAt: now, updatedAt: now })
      .onConflictDoNothing()
      .returning({ id: signInCodeResets.id });
    if (row) await record(tx, { id, userId }, who.org?.id ?? null, userId, 'code_reset_asked', now, { device: input.deviceName, replaced: older.length });
    return Boolean(row);
  });
  if (!made) return refuse(409, 'changed', 'Somebody asked at the same moment. Try again.');
  return {
    ok: true,
    help: { state: 'checking', number: numberOf(token), opensAt: null },
    token,
    news: {
      person: { userId, email: who.email },
      toPerson: { subject: 'You asked for new sign-in codes', text: `Somebody typed your password on ${input.deviceName} and asked Splashz for new sign-in codes.\n\nIf it was you: we call you on the number we already have for you. Have the request number on your screen ready.\n\nIf it was not you, somebody can sign in as you. Choose Forgot password on the sign-in page and set a new password now. That stops the request at once.` },
      orgId: who.org?.id ?? null,
      toOwners: { subject: `${who.name} asked for new sign-in codes`, text: `${who.name} says they lost every device they sign in with, and asked Splashz for new codes. We make sure it is them first, and then it takes another 24 hours.\n\nIf you do not believe this came from ${who.name}, call them, then write to Support and we stop it. No money moves in this.` },
    },
  };
}

/** The person has a code after all, or says it was not them: whatever was asked for ends. Answers whether there was anything. */
export async function stopCodeReset(db: DrizzleDb, userId: string, now: Date): Promise<boolean> {
  const out = await db.update(signInCodeResets).set({ status: 'stopped', closedBy: userId, closedAt: now, updatedAt: now }).where(and(eq(signInCodeResets.userId, userId), inArray(signInCodeResets.status, [...OPEN]))).returning({ id: signInCodeResets.id });
  if (out.length === 0) return false;
  const who = await personOf(db, userId);
  await record(db, { id: out[0].id, userId }, who.org?.id ?? null, userId, 'code_reset_stopped', now);
  return true;
}

/** What the Security page of a signed-in device says about it. */
export async function openResetOf(db: DrizzleDb, userId: string, now: Date): Promise<{ device: string; at: string; opensAt: string | null } | null> {
  const [row] = await db.select({ r: signInCodeResets, version: users.credentialVersion }).from(signInCodeResets).innerJoin(users, eq(users.id, signInCodeResets.userId)).where(and(eq(signInCodeResets.userId, userId), inArray(signInCodeResets.status, [...OPEN]))).limit(1);
  if (!row || codeResetState(row.r, row.version, now) === 'stopped') return null;
  return { device: row.r.deviceName, at: row.r.createdAt.toISOString(), opensAt: row.r.opensAt?.toISOString() ?? null };
}

/** How many people of a business have a request going on, for its other owners to see. */
export async function openResetsOfBusiness(db: DrizzleDb, orgId: string, now: Date): Promise<number> {
  const rows = await db
    .select({ r: signInCodeResets, version: users.credentialVersion })
    .from(signInCodeResets)
    .innerJoin(memberships, eq(memberships.userId, signInCodeResets.userId))
    .innerJoin(users, eq(users.id, signInCodeResets.userId))
    .where(and(eq(memberships.orgId, orgId), inArray(signInCodeResets.status, [...OPEN])));
  return rows.filter(({ r, version }) => codeResetState(r, version, now) !== 'stopped').length;
}

/** Whether new codes may be set under this request now. `lock` holds it until the transaction ends, so it is used once. */
export async function resetIsOpen(db: DrizzleDb, input: { id: string; userId: string; credentialVersion: number; now: Date; lock?: boolean }): Promise<boolean> {
  const read = db.select().from(signInCodeResets).where(and(eq(signInCodeResets.id, input.id), eq(signInCodeResets.userId, input.userId))).limit(1);
  const [row] = await (input.lock ? read.for('update') : read);
  return Boolean(row) && codeResetState(row, input.credentialVersion, input.now) === 'open';
}

export async function closeUsedReset(db: DrizzleDb, input: { id: string; userId: string; now: Date }): Promise<void> {
  await db.update(signInCodeResets).set({ status: 'done', closedBy: input.userId, closedAt: input.now, updatedAt: input.now }).where(eq(signInCodeResets.id, input.id));
  const who = await personOf(db, input.userId);
  await record(db, input, who.org?.id ?? null, input.userId, 'code_reset_done', input.now);
}

// ─── Splashz staff ──────────────────────────────────────────────────────────

export type ResetStaff = { email: string; role: string };
export const canCheckLostCodes = (role: string): boolean => (LIMIT_DECIDER_ROLES as readonly string[]).includes(role);
const NOT_STAFF = () => refuse(403, 'role_not_allowed', 'Lost codes are for compliance and operations staff.');

export type CodeResetStaffWire = {
  id: string;
  org: { id: string; name: string } | null;
  who: { name: string; email: string; owner: boolean };
  device: string;
  note: string;
  status: CodeResetState;
  createdAt: string;
  opensAt: string | null;
  otherOwners: Array<{ name: string; email: string }>;
  /** They told us their key is lost too, so the same call can cover both. */
  lostKeyToo: boolean;
  /** How often they asked in the last 30 days, this one included. */
  asked: number;
  triesLeft: number;
  checked: { by: string; how: string; at: string } | null;
};

export async function listCodeResetsForStaff(db: DrizzleDb, staff: ResetStaff, now: Date = new Date()): Promise<{ ok: true; open: CodeResetStaffWire[]; closed: CodeResetStaffWire[] } | PasskeyRefusal> {
  if (!canCheckLostCodes(staff.role)) return NOT_STAFF();
  const rows = await db.select().from(signInCodeResets).orderBy(desc(signInCodeResets.createdAt)).limit(100);
  const wires: CodeResetStaffWire[] = [];
  for (const r of rows) {
    const who = await personOf(db, r.userId);
    const owners = who.org ? await listOrgOwners(db, who.org.id) : [];
    const [key] = await db.select({ id: lostKeyRequests.id }).from(lostKeyRequests).where(and(eq(lostKeyRequests.userId, r.userId), inArray(lostKeyRequests.status, ['checking', 'approving', 'ready', 'changing']))).limit(1);
    const asked = await db.select({ id: signInCodeResets.id }).from(signInCodeResets).where(and(eq(signInCodeResets.userId, r.userId), gt(signInCodeResets.createdAt, new Date(now.getTime() - 30 * DAY))));
    wires.push({
      id: r.id,
      org: who.org ? { id: who.org.id, name: who.org.name } : null,
      who: { name: who.name, email: who.email, owner: who.org?.role === 'admin' },
      device: r.deviceName,
      note: r.note,
      status: codeResetState(r, who.version, now),
      createdAt: r.createdAt.toISOString(),
      opensAt: r.opensAt?.toISOString() ?? null,
      otherOwners: owners.filter((o) => o.userId !== r.userId).map((o) => ({ name: o.name || o.email, email: o.email })),
      lostKeyToo: Boolean(key),
      asked: asked.length,
      triesLeft: Math.max(0, NUMBER_TRIES - r.numberTries),
      checked: r.checkedBy && r.checkedAt ? { by: r.checkedBy.replace(/^operator:/, ''), how: r.checkedHow ?? '', at: r.checkedAt.toISOString() } : null,
    });
  }
  const live = (w: CodeResetStaffWire) => w.status === 'checking' || w.status === 'waiting' || w.status === 'open';
  return { ok: true, open: wires.filter(live).sort((a, b) => Number(b.status === 'checking') - Number(a.status === 'checking') || a.createdAt.localeCompare(b.createdAt)), closed: wires.filter((w) => !live(w)).slice(0, 50) };
}

export async function decideCodeResetForStaff(
  db: DrizzleDb,
  input: { id: string; staff: ResetStaff; action: unknown; method: unknown; number: unknown; reason: unknown; now: Date },
): Promise<{ ok: true; status: 'waiting' | 'refused'; news: ResetNews } | PasskeyRefusal> {
  const { now, staff } = input;
  if (!canCheckLostCodes(staff.role)) return NOT_STAFF();
  if (input.action !== 'approve' && input.action !== 'refuse') return refuse(400, 'bad_action', 'Choose yes or no.');
  const yes = input.action === 'approve';
  if (yes && !isCheckMethod(input.method)) return refuse(400, 'method', 'Choose how you made sure who it is.');
  const problems = reasonProblems(input.reason, DECLINE_REASON_MIN);
  if (problems.length > 0) return refuse(400, 'bad_reason', `Write down what you saw, for the record. ${problems.join(' ')}`);
  const [row] = await db.select().from(signInCodeResets).where(eq(signInCodeResets.id, input.id)).limit(1);
  if (!row) return refuse(404, 'not_found', 'That request was not found.');
  const who = await personOf(db, row.userId);
  if (yes && who.email.trim().toLowerCase() === staff.email.trim().toLowerCase()) return refuse(403, 'own_account', 'This is your own account. Somebody else at Splashz has to check it.');
  const state = codeResetState(row, who.version, now);
  const DECIDED = () => refuse(409, 'already_decided', 'Somebody already decided this one, or it was stopped.');
  if (yes ? state !== 'checking' : !['checking', 'waiting', 'open'].includes(state)) return DECIDED();
  const by = `operator:${staff.email.trim().toLowerCase()}`;

  if (yes) {
    // Counted before it is looked at, so guesses sent together cannot all read the same count.
    const counted = await db.update(signInCodeResets).set({ numberTries: sql`${signInCodeResets.numberTries} + 1`, updatedAt: now }).where(and(eq(signInCodeResets.id, row.id), eq(signInCodeResets.status, 'checking'), lt(signInCodeResets.numberTries, NUMBER_TRIES))).returning({ tries: signInCodeResets.numberTries });
    if (counted.length !== 1) return refuse(429, 'too_many', 'The number was wrong five times. Close this request, and let the person ask again.');
    const typed = digits(String(input.number ?? ''));
    if (typed.length !== 8 || numberHash(row.id, typed) !== row.numberHash) {
      const left = NUMBER_TRIES - counted[0].tries;
      return refuse(400, 'wrong_number', left > 0 ? `That is not the number on their screen. Ask them to read it again. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That is not the number on their screen, five times now. Close this request, and let the person ask again.');
    }
  }

  const how = `${isCheckMethod(input.method) ? `${input.method}: ` : ''}${cleanReason(input.reason)}`;
  const opensAt = new Date(now.getTime() + CODE_RESET_WAIT_MS);
  const done = await inTransaction(db, async (tx) => {
    const out = await tx
      .update(signInCodeResets)
      .set({ checkedBy: by, checkedHow: how, checkedAt: now, updatedAt: now, ...(yes ? { status: 'waiting' as const, opensAt, endsAt: new Date(opensAt.getTime() + CODE_RESET_OPEN_MS) } : { status: 'refused' as const, closedBy: by, closedAt: now }) })
      .where(and(eq(signInCodeResets.id, row.id), eq(signInCodeResets.status, row.status)))
      .returning({ id: signInCodeResets.id });
    if (out.length === 1) await record(tx, row, who.org?.id ?? null, by, yes ? 'code_reset_checked' : 'code_reset_refused', now, { how, role: staff.role });
    return out.length === 1;
  });
  if (!done) return DECIDED();
  const person = { userId: row.userId, email: who.email };
  return {
    ok: true,
    status: yes ? 'waiting' : 'refused',
    news: yes
      ? {
          person,
          toPerson: { subject: 'You can set new sign-in codes tomorrow', text: `We made sure it is you. In 24 hours, sign in again in the same browser on ${row.deviceName}, and set up new codes. You have seven days for it.\n\nIf you did not ask for this, choose Forgot password on the sign-in page and set a new password now. That stops it at once.` },
          orgId: who.org?.id ?? null,
          toOwners: { subject: `${who.name} gets new sign-in codes tomorrow`, text: `Splashz made sure it is ${who.name} who asked. In 24 hours they can set up new sign-in codes.\n\nIf you do not agree, write to Support before then and we stop it. No money moves in this.` },
        }
      : {
          person,
          toPerson: { subject: 'Your request for new sign-in codes was closed', text: 'We could not make sure who was asking, so nothing changed. Your codes are as they were.\n\nIf it was you, sign in again and ask once more, or write to Support. If it was not you, choose Forgot password on the sign-in page and set a new one now.' },
          orgId: who.org?.id ?? null,
          toOwners: null,
        },
  };
}
