/**
 * The staff log and who is signed in to the staff console (migration 0117, lib/staff/log.ts).
 *
 * `staffDid` writes one line. Every staff route that changes something calls `noteStaff` after the change went through;
 * who is staff (staff-accounts.ts) and the company check (company-check.ts) write theirs inside their own transaction.
 *
 * What a line keeps: ids, the business's name and a short note. Never a reason somebody typed, a person's name or their email
 * address: a line stays for ever, and those belong to the record of the request itself. A person's name is looked up when the
 * log is read.
 */
import { randomUUID } from 'node:crypto';

import { and, asc, desc, eq, inArray, lt, ne, type SQL } from 'drizzle-orm';

import { organizations, staffAccounts, staffEvents, staffHere, users } from '../db/schema.ts';
import { HERE_FOR_MS, STAFF_ACTIONS, actionsOf, isStaffAction, isStaffPart, partOfPage, staffLogWords, type StaffAction, type StaffHerePerson, type StaffHereWire, type StaffLogLine, type StaffLogPage, type StaffPart } from '../staff/log.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export const SHARED_LOGIN = 'operator:shared-login';
export const SHARED_LOGIN_NAME = 'The shared login';

/** Who is acting: a named person, or the shared login (id null), which cannot say who it was. */
export type Doer = { id: string | null };
export const actorOf = (who: Doer): string => (who.id === null ? SHARED_LOGIN : `staff:${who.id}`);

/** What it was about. A person by id, or by the address they sign in with, which is looked up and not kept. */
export type About = { orgId?: string | null; userId?: string | null; email?: string | null; ref?: string | null; note?: string | null };

const NOTE_MAX = 160;
const LOG_PAGE = 40;

export async function staffDid(db: DrizzleDb, who: Doer, action: StaffAction, about: About = {}, at = new Date()): Promise<void> {
  const [org] = about.orgId ? await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, about.orgId)).limit(1) : [];
  let user = about.userId ?? null;
  if (!user && about.email) user = (await db.select({ id: users.id }).from(users).where(eq(users.email, about.email.trim().toLowerCase())).limit(1))[0]?.id ?? null;
  const detail = {
    ...(org ? { business: org.name } : {}),
    ...(about.orgId ? { orgId: about.orgId } : {}),
    ...(user ? { user } : {}),
    ...(about.ref ? { ref: about.ref } : {}),
    ...(about.note ? { note: about.note.slice(0, NOTE_MAX) } : {}),
  };
  await db.insert(staffEvents).values({ id: `sev_${randomUUID()}`, actor: actorOf(who), action, staffId: null, detail, createdAt: at });
}

type Row = typeof staffEvents.$inferSelect;
type Detail = { business?: unknown; user?: unknown; note?: unknown };
const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

async function linesOf(db: DrizzleDb, rows: Row[]): Promise<StaffLogLine[]> {
  if (rows.length === 0) return [];
  const staff = await db.select({ id: staffAccounts.id, name: staffAccounts.name }).from(staffAccounts);
  const staffName = new Map(staff.map((s) => [s.id, s.name]));
  const people = [...new Set(rows.map((r) => text((r.detail as Detail).user)).filter((id): id is string => id !== null))];
  const found = people.length > 0 ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, people)) : [];
  const userName = new Map(found.map((u) => [u.id, u.name]));
  return rows.map((r) => {
    const d = r.detail as Detail;
    const by = r.actor === SHARED_LOGIN ? SHARED_LOGIN_NAME : staffName.get(r.actor.replace(/^staff:/, '')) ?? 'Someone';
    const user = text(d.user);
    return {
      seq: r.seq,
      by,
      words: staffLogWords(r.action, { by, business: text(d.business), person: user ? userName.get(user) || null : null, about: r.staffId ? staffName.get(r.staffId) ?? null : null, note: text(d.note) }),
      part: isStaffAction(r.action) ? STAFF_ACTIONS[r.action].part : null,
      at: r.createdAt.toISOString(),
    };
  });
}

/** Never shown: it only marks that the first two people finished setting up. */
const SHOWN = ne(staffEvents.action, 'setup_finished');

/** The log, newest first, a page at a time. `before` is the last line of the page before. */
export async function readStaffLog(db: DrizzleDb, ask: { actor?: string | null; part?: StaffPart | null; before?: number | null; limit?: number } = {}): Promise<StaffLogPage> {
  const limit = ask.limit ?? LOG_PAGE;
  const where: SQL[] = [SHOWN];
  if (ask.actor) where.push(eq(staffEvents.actor, ask.actor));
  if (ask.part) where.push(inArray(staffEvents.action, actionsOf(ask.part)));
  if (ask.before) where.push(lt(staffEvents.seq, ask.before));
  const rows = await db.select().from(staffEvents).where(and(...where)).orderBy(desc(staffEvents.seq)).limit(limit + 1);
  return { lines: await linesOf(db, rows.slice(0, limit)), more: rows.length > limit };
}

/** Everybody the log can be read for: each person who ever had a login here, and the shared login. */
export async function staffLogPeople(db: DrizzleDb): Promise<Array<{ key: string; name: string }>> {
  const rows = await db.select({ id: staffAccounts.id, name: staffAccounts.name }).from(staffAccounts).where(inArray(staffAccounts.status, ['active', 'removed'])).orderBy(asc(staffAccounts.requestedAt));
  return [...rows.map((r) => ({ key: `staff:${r.id}`, name: r.name })), { key: SHARED_LOGIN, name: SHARED_LOGIN_NAME }];
}

/** The page as it is kept: a path of the console and nothing after it, so no id or search ever lands here. */
const pageKept = (raw: unknown): string => {
  const section = typeof raw === 'string' ? raw.split(/[?#]/)[0].replace(/^\/admin(?=\/|$)/, '').split('/')[1] ?? '' : '';
  return /^[a-z-]{1,40}$/.test(section) ? `/admin/${section}` : '/admin';
};

/** Everybody with a login who has had the console open, the ones who have it open now first. The one who asks is always here. */
export async function peopleHere(db: DrizzleDb, me: Doer, now = new Date()): Promise<StaffHerePerson[]> {
  const mine = actorOf(me);
  const accounts = await db.select({ id: staffAccounts.id, name: staffAccounts.name }).from(staffAccounts).where(eq(staffAccounts.status, 'active'));
  const nameOf = new Map<string, string>([...accounts.map((a) => [`staff:${a.id}`, a.name] as const), [SHARED_LOGIN, SHARED_LOGIN_NAME]]);
  const seen = await db.select().from(staffHere);
  if (!seen.some((s) => s.actor === mine)) seen.push({ actor: mine, page: '/admin', seenAt: now });
  return seen
    .filter((s) => nameOf.has(s.actor))
    .map((s) => {
      const here = s.actor === mine || now.getTime() - s.seenAt.getTime() < HERE_FOR_MS;
      return { key: s.actor, name: nameOf.get(s.actor) as string, me: s.actor === mine, here, page: here ? s.page : null, seenAt: s.seenAt.toISOString() };
    })
    .sort((a, b) => Number(b.me) - Number(a.me) || Number(b.here) - Number(a.here) || a.name.localeCompare(b.name));
}

/** An open console says it is there, and learns who else is, and what was changed last on the page it shows. */
export async function sayHere(db: DrizzleDb, me: Doer, rawPage: unknown, now = new Date()): Promise<StaffHereWire> {
  const page = pageKept(rawPage);
  await db.insert(staffHere).values({ actor: actorOf(me), page, seenAt: now }).onConflictDoUpdate({ target: staffHere.actor, set: { page, seenAt: now } });
  const part = partOfPage(page);
  const last = part || page === '/admin' ? (await readStaffLog(db, { part, limit: 1 })).lines[0] ?? null : null;
  return { people: await peopleHere(db, me, now), last };
}

/** Signed out: no longer here, from this moment. */
export async function leaveStaff(db: DrizzleDb, who: Doer): Promise<void> {
  await db.delete(staffHere).where(eq(staffHere.actor, actorOf(who)));
}

/** Which part of the console a filter names, or null for all of it. */
export const partAsked = (raw: string | null): StaffPart | null => (isStaffPart(raw) ? raw : null);
