/**
 * Named staff logins (migration 0102).
 *
 * Each person on the staff console signs in as themselves, so a record says who
 * decided, and a rule that needs two people can tell them apart.
 *
 *   setting up   The shared login (ADMIN_EMAIL) adds the first two people. When
 *                both have chosen a password it stops working, by itself. It
 *                comes back only if ADMIN_SHARED_LOGIN=on is set on the server,
 *                for the day nobody can get in; every use of it is recorded.
 *   adding       After that, one person asks and ANOTHER approves. One person
 *                could otherwise add a second login for themselves and be both
 *                of the "two people". The database refuses it too.
 *   the link     Goes to the new person's own address and is shown to nobody
 *                else, the one who added them included: whoever holds it sets
 *                the password. Works once, for two days.
 *   a new link   For a lost link or a forgotten password. Any staff member can
 *                send one; it still goes only to that person's address.
 *   removing     One person is enough, because it may be urgent. It ends that
 *                person's sessions at once and withdraws what they had asked
 *                for. Nobody removes themselves.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { and, asc, desc, eq, gt, inArray, ne, sql } from 'drizzle-orm';

import { hashPassword, verifyPassword } from '../auth/password.ts';
import { staffAccounts, staffEvents } from '../db/schema.ts';
import { STAFF_LINK_HOURS, isStaffRole, type StaffPageWire, type StaffPersonWire, type StaffRole } from '../staff/view.ts';
import { inTransaction } from './team-admin.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

/** Who is acting: a named person, or the shared login (id null). */
export type StaffMember = { id: string | null; email: string; name: string; role: StaffRole | 'support' };
export type StaffFailure = { ok: false; status: number; code: string; error: string };
/** A link to send. The token goes into the email and nowhere else. */
export type StaffLink = { staffId: string; to: string; name: string; token: string };

type Row = typeof staffAccounts.$inferSelect;
type Clock = () => Date;
type Action = 'asked' | 'added' | 'approved' | 'declined' | 'link_sent' | 'password_set' | 'removed' | 'setup_finished' | 'shared_login_used';

const SHARED = 'operator:shared-login';
const LIVE = ['requested', 'invited', 'active'] as const;
/** The people the shared login sets up before it closes. */
const FIRST_PEOPLE = 2;
const NAME_MAX = 80;

const fail = (status: number, code: string, error: string): StaffFailure => ({ ok: false, status, code, error });
const actorOf = (m: StaffMember): string => (m.id === null ? SHARED : `staff:${m.id}`);
const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
const cleanEmail = (raw: unknown): string => (typeof raw === 'string' ? raw.trim().toLowerCase() : '');
const cleanName = (raw: unknown): string => (typeof raw === 'string' ? raw.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim() : '');
const isEmail = (s: string): boolean => s.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(s);

const personOf = (r: Row): StaffMember => ({ id: r.id, email: r.email, name: r.name, role: r.role as StaffRole });

/** Changes to who is staff happen one at a time, so two of them never both read the same "before". */
const changing = <T>(db: DrizzleDb, fn: (tx: DrizzleDb) => Promise<T>): Promise<T> =>
  inTransaction(db, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('staff-accounts'))`);
    return fn(tx);
  });

async function record(db: DrizzleDb, actor: string, action: Action, staffId: string | null, at: Date, detail: Record<string, unknown> = {}): Promise<void> {
  await db.insert(staffEvents).values({ id: `sev_${randomUUID()}`, actor, action, staffId, detail, createdAt: at });
}

const activeCount = async (db: DrizzleDb): Promise<number> => (await db.select({ id: staffAccounts.id }).from(staffAccounts).where(eq(staffAccounts.status, 'active'))).length;
const get = async (db: DrizzleDb, id: string): Promise<Row | null> => (await db.select().from(staffAccounts).where(eq(staffAccounts.id, id)).limit(1))[0] ?? null;

// ─── Signing in ─────────────────────────────────────────────────────────────

/** Whether the first two people ever finished setting up. */
export async function staffSetUp(db: DrizzleDb): Promise<boolean> {
  return (await db.select({ id: staffEvents.id }).from(staffEvents).where(eq(staffEvents.action, 'setup_finished')).limit(1)).length > 0;
}

/** Whether the shared login may be used: until set-up is finished, or while the server says so. */
export async function sharedLoginOpen(db: DrizzleDb, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  return env.ADMIN_SHARED_LOGIN?.trim() === 'on' || !(await staffSetUp(db));
}

export async function recordSharedLogin(db: DrizzleDb, at = new Date()): Promise<void> {
  await record(db, SHARED, 'shared_login_used', null, at);
}

let nobody: Promise<string> | null = null;

/** The person whose own password this is. An address nobody has takes as long to refuse as a wrong password. */
export async function signInStaff(db: DrizzleDb, input: { email: string; password: string }): Promise<{ person: StaffMember; version: number } | null> {
  const email = cleanEmail(input.email);
  const [row] = isEmail(email) ? await db.select().from(staffAccounts).where(and(eq(staffAccounts.email, email), eq(staffAccounts.status, 'active'))).limit(1) : [];
  nobody ??= hashPassword(`${randomBytes(24).toString('hex')}a1`);
  const right = await verifyPassword(input.password, row?.passwordHash ?? (await nobody));
  return row && right ? { person: personOf(row), version: row.sessionVersion } : null;
}

/** Who a session belongs to now: null once they are removed or set a new password. */
export async function staffOfSession(db: DrizzleDb, session: { id: string; version: number }): Promise<StaffMember | null> {
  const row = await get(db, session.id);
  return row && row.status === 'active' && row.sessionVersion === session.version ? personOf(row) : null;
}

// ─── Who is staff ───────────────────────────────────────────────────────────

const newLink = (now: Date) => {
  const token = randomBytes(32).toString('base64url');
  return { token, set: { linkTokenHash: hashToken(token), linkExpiresAt: new Date(now.getTime() + STAFF_LINK_HOURS * 3_600_000) } };
};

/** Add a person. A named person asks, and it waits for someone else. The shared login adds the first two directly. */
export async function addStaff(db: DrizzleDb, input: { by: StaffMember; email: unknown; name: unknown; role: unknown; now?: Clock }): Promise<{ ok: true; stage: 'waiting' } | { ok: true; stage: 'link'; link: StaffLink } | StaffFailure> {
  const email = cleanEmail(input.email);
  const name = cleanName(input.name);
  if (!name || name.length > NAME_MAX) return fail(400, 'bad_name', 'Write the person’s name.');
  if (!isEmail(email)) return fail(400, 'bad_email', 'Write the person’s own email address.');
  if (!isStaffRole(input.role)) return fail(400, 'bad_role', 'Choose compliance or operations.');
  const role = input.role;
  const at = (input.now ?? (() => new Date()))();
  return changing(db, async (tx) => {
    const live = await tx.select().from(staffAccounts).where(inArray(staffAccounts.status, [...LIVE]));
    if (live.some((r) => r.email === email)) return fail(409, 'already_there', 'That address already has a staff login, or is waiting for one.');
    const shared = input.by.id === null;
    if (shared && live.filter((r) => r.status !== 'requested').length >= FIRST_PEOPLE) return fail(409, 'enough', 'Two people are already added. Once both have a password, they add anyone else from their own logins.');
    const id = `stf_${randomUUID()}`;
    const row = { id, email, name, role, requestedBy: actorOf(input.by), requestedAt: at, updatedAt: at };
    if (!shared) {
      await tx.insert(staffAccounts).values({ ...row, status: 'requested' });
      await record(tx, actorOf(input.by), 'asked', id, at, { email, name, role });
      return { ok: true as const, stage: 'waiting' as const };
    }
    const link = newLink(at);
    await tx.insert(staffAccounts).values({ ...row, status: 'invited', bySharedLogin: true, ...link.set });
    await record(tx, SHARED, 'added', id, at, { email, name, role });
    return { ok: true as const, stage: 'link' as const, link: { staffId: id, to: email, name, token: link.token } };
  });
}

/** Say yes or no to a person someone else asked for. */
export async function decideStaff(db: DrizzleDb, input: { by: StaffMember; id: string; approve: boolean; now?: Clock }): Promise<{ ok: true; link: StaffLink | null } | StaffFailure> {
  if (input.by.id === null) return fail(403, 'own_login_needed', 'Approving a person needs your own staff login, not the shared one.');
  const by = actorOf(input.by);
  const at = (input.now ?? (() => new Date()))();
  return changing(db, async (tx) => {
    const row = await get(tx, input.id);
    if (!row) return fail(404, 'not_found', 'That person was not found.');
    if (row.status !== 'requested') return fail(409, 'already_decided', 'That was already decided.');
    if (!input.approve) {
      await tx.update(staffAccounts).set({ status: 'declined', endedBy: by, endedAt: at, updatedAt: at }).where(eq(staffAccounts.id, row.id));
      await record(tx, by, 'declined', row.id, at);
      return { ok: true as const, link: null };
    }
    if (row.requestedBy === by) return fail(403, 'second_person_needed', 'You asked for this person, so someone else has to approve.');
    const link = newLink(at);
    await tx.update(staffAccounts).set({ status: 'invited', approvedBy: by, approvedAt: at, updatedAt: at, ...link.set }).where(eq(staffAccounts.id, row.id));
    await record(tx, by, 'approved', row.id, at, { askedBy: row.requestedBy });
    return { ok: true as const, link: { staffId: row.id, to: row.email, name: row.name, token: link.token } };
  });
}

/** A fresh link for someone who lost theirs, or forgot their password. The old link stops working; the old password works until a new one is set. */
export async function newStaffLink(db: DrizzleDb, input: { by: StaffMember; id: string; now?: Clock }): Promise<{ ok: true; link: StaffLink } | StaffFailure> {
  const at = (input.now ?? (() => new Date()))();
  return changing(db, async (tx) => {
    const row = await get(tx, input.id);
    if (!row || (row.status !== 'invited' && row.status !== 'active')) return fail(404, 'not_found', 'That person has no staff login.');
    const link = newLink(at);
    await tx.update(staffAccounts).set({ ...link.set, updatedAt: at }).where(eq(staffAccounts.id, row.id));
    await record(tx, actorOf(input.by), 'link_sent', row.id, at);
    return { ok: true as const, link: { staffId: row.id, to: row.email, name: row.name, token: link.token } };
  });
}

export async function removeStaff(db: DrizzleDb, input: { by: StaffMember; id: string; now?: Clock }): Promise<{ ok: true } | StaffFailure> {
  const by = actorOf(input.by);
  const at = (input.now ?? (() => new Date()))();
  return changing(db, async (tx) => {
    const row = await get(tx, input.id);
    if (!row || !(LIVE as readonly string[]).includes(row.status)) return fail(404, 'not_found', 'That person has no staff login.');
    if (row.id === input.by.id) return fail(403, 'not_yourself', 'Someone else has to remove you.');
    const ended = { endedBy: by, endedAt: at, updatedAt: at, linkTokenHash: null, linkExpiresAt: null };
    await tx.update(staffAccounts).set({ ...ended, status: 'removed', passwordHash: null, sessionVersion: row.sessionVersion + 1 }).where(eq(staffAccounts.id, row.id));
    // What they asked for goes with them: nobody should approve a stranger on the word of someone just removed.
    const asked = await tx.update(staffAccounts).set({ ...ended, status: 'declined' }).where(and(eq(staffAccounts.requestedBy, `staff:${row.id}`), eq(staffAccounts.status, 'requested'))).returning({ id: staffAccounts.id });
    await record(tx, by, 'removed', row.id, at, { was: row.status, withdrawn: asked.map((a) => a.id) });
    return { ok: true as const };
  });
}

/** Set a password with the link from the email. It works once. Every session that person had ends. */
export async function setStaffPassword(db: DrizzleDb, input: { token: unknown; password: string; now?: Clock }): Promise<{ ok: true; email: string } | StaffFailure> {
  const at = (input.now ?? (() => new Date()))();
  const ended = fail(410, 'link_ended', 'This link was already used or has ended. Ask another staff member to send you a new one.');
  if (typeof input.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(input.token)) return ended;
  const holds = and(eq(staffAccounts.linkTokenHash, hashToken(input.token)), gt(staffAccounts.linkExpiresAt, at));
  // Hashing is slow on purpose, so it is done only for a real link, and before anything is locked.
  if ((await db.select({ id: staffAccounts.id }).from(staffAccounts).where(holds).limit(1)).length === 0) return ended;
  let passwordHash: string;
  try {
    passwordHash = await hashPassword(input.password);
  } catch (error) {
    return fail(400, 'bad_password', `Your ${error instanceof Error ? error.message : 'password cannot be used'}.`);
  }
  return changing(db, async (tx) => {
    const [row] = await tx.select().from(staffAccounts).where(holds).limit(1);
    if (!row) return ended;
    await tx
      .update(staffAccounts)
      .set({ status: 'active', passwordHash, sessionVersion: row.sessionVersion + 1, linkTokenHash: null, linkExpiresAt: null, activatedAt: row.activatedAt ?? at, updatedAt: at })
      .where(eq(staffAccounts.id, row.id));
    await record(tx, `staff:${row.id}`, 'password_set', row.id, at);
    if ((await activeCount(tx)) >= FIRST_PEOPLE && !(await staffSetUp(tx))) await record(tx, `staff:${row.id}`, 'setup_finished', null, at);
    return { ok: true as const, email: row.email };
  });
}

/** The Staff page: who has a login, who is waiting for a second person, and what happened lately. */
export async function staffPage(db: DrizzleDb, me: StaffMember, now = new Date()): Promise<StaffPageWire> {
  const rows = await db.select().from(staffAccounts).orderBy(asc(staffAccounts.requestedAt));
  const nameOf = new Map(rows.map((r) => [`staff:${r.id}`, r.name]));
  const who = (actor: string | null): string => (actor === SHARED ? 'The shared login' : (actor && nameOf.get(actor)) || 'Someone');
  const events = await db.select().from(staffEvents).where(ne(staffEvents.action, 'setup_finished')).orderBy(desc(staffEvents.seq)).limit(20);
  const wire = (r: Row): StaffPersonWire => ({
    id: r.id, name: r.name, email: r.email, role: r.role as StaffRole, status: r.status as StaffPersonWire['status'],
    me: r.id === me.id,
    askedBy: who(r.requestedBy), askedByMe: r.requestedBy === actorOf(me),
    linkEnded: r.status === 'invited' && (r.linkExpiresAt?.getTime() ?? 0) <= now.getTime(),
  });
  return {
    shared: me.id === null,
    setUp: await staffSetUp(db),
    people: rows.filter((r) => (LIVE as readonly string[]).includes(r.status)).map(wire),
    events: events.map((e) => ({ id: e.id, action: e.action, by: who(e.actor), about: e.staffId ? nameOf.get(`staff:${e.staffId}`) ?? null : (e.detail as { business?: string } | null)?.business ?? null, at: e.createdAt.toISOString() })),
  };
}
