/**
 * The staff log (Sky, 29 Dec 2026): everybody on the staff sees who is signed in now, and every change a staff member makes has a
 * line with their name. Through the real routes, on PGlite with every migration. Only `cookies()` is a stand-in.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { before, beforeEach } from 'node:test';

import { sql } from 'drizzle-orm';

import * as schema from '../lib/db/schema.ts';
import { addStaff, removeStaff, setStaffPassword, staffPage } from '../lib/server/staff-accounts.ts';
import { SHARED_LOGIN, partAsked, readStaffLog, sayHere, staffDid, staffLogPeople } from '../lib/server/staff-log.ts';
import { HERE_EVERY_MS, HERE_FOR_MS, STAFF_ACTIONS, STAFF_PARTS, agoWords, pageOfPart, partOfPage, staffLogWords } from '../lib/staff/log.ts';
import { migratedDb } from './helpers/store-db.mjs';

const root = new URL('../', import.meta.url);
const read = (file) => readFileSync(new URL(file, root), 'utf8');
const T0 = new Date('2026-12-29T02:00:00Z');
const later = (ms) => new Date(T0.getTime() + ms);

// ─── No change without a line ───────────────────────────────────────────────

/** Staff routes that change something and do not call `noteStaff`, and why that is right. */
const WRITES_ITS_OWN = {
  'app/api/admin/company-check/[id]/route.ts': ['lib/server/company-check.ts', /staffLog\(tx, staff, `company_\$\{action\}`/],
  'app/api/admin/company-check/pause/route.ts': ['lib/server/company-check.ts', /staffLog\(tx, staff, .*'business_paused'/],
  'app/api/admin/staff/route.ts': ['lib/server/staff-accounts.ts', /record\(tx, actorOf\(input\.by\), 'asked'/],
  'app/api/admin/staff/[id]/route.ts': ['lib/server/staff-accounts.ts', /record\(tx, by, 'removed'/],
  'app/api/admin/staff/password/route.ts': ['lib/server/staff-accounts.ts', /'password_set'/],
};
const CHANGES_NOTHING = {
  'app/api/admin/here/route.ts': 'says that a console is open',
  'app/api/audit-batches/verify/route.ts': 'checks a batch and keeps nothing',
};
const routes = (dir) => readdirSync(new URL(dir, root), { recursive: true, withFileTypes: true }).filter((e) => e.name === 'route.ts').map((e) => path.relative(new URL('.', root).pathname.replace(/^\/(?=[A-Za-z]:)/, ''), path.join(e.parentPath, e.name)).replaceAll('\\', '/'));

test('every staff route that changes something writes a line in the log', () => {
  const staff = [...routes('app/api/admin/'), ...routes('app/api/audit-batches/')];
  assert.ok(staff.length > 30, `found ${staff.length} staff routes`);
  const changing = staff.filter((file) => /export (async function|const) (POST|PUT|PATCH|DELETE)\b/.test(read(file)));
  for (const file of changing) {
    if (CHANGES_NOTHING[file]) continue;
    if (WRITES_ITS_OWN[file]) {
      const [lib, line] = WRITES_ITS_OWN[file];
      assert.match(read(lib), line, `${file}: ${lib} writes the line`);
      continue;
    }
    assert.match(read(file), /await noteStaff\(/, `${file} changes something without a line in the staff log`);
  }
  for (const file of [...Object.keys(WRITES_ITS_OWN), ...Object.keys(CHANGES_NOTHING)]) assert.ok(changing.includes(file), `${file} is still a staff route that takes a change`);
});

test('a route that gives and takes writes a line for both', () => {
  const file = read('app/api/admin/memberships/route.ts');
  assert.match(file, /'access_given'/);
  assert.match(file, /'access_taken'/);
});

test('every action reads as a sentence that begins with who did it, and belongs to a page or a named part', () => {
  const facts = { by: 'Aisha', business: 'Kopi Bukit', person: 'Ravi', about: 'Ben', note: 'Daily, 500 USDC' };
  const nothing = { by: 'Aisha', business: null, person: null, about: null, note: null };
  for (const [action, entry] of Object.entries(STAFF_ACTIONS)) {
    assert.match(action, /^[a-z][a-z_]{2,39}$/, 'the database takes this shape only');
    assert.ok(STAFF_PARTS[entry.part], action);
    const words = staffLogWords(action, facts);
    assert.ok(words.startsWith('Aisha ') || action === 'password_set' || action === 'shared_login_used', `${action}: ${words}`);
    for (const said of [words, staffLogWords(action, nothing)]) {
      assert.doesNotMatch(said, /undefined|null|\s{2}|[–—]|\.$/, said);
      assert.ok(said.length < 140, said);
    }
  }
  for (const part of Object.keys(STAFF_PARTS)) {
    const page = pageOfPart(part);
    if (page) { read(`app/admin/(console)${page.replace('/admin', '')}/page.tsx`); assert.equal(partOfPage(page), part); assert.equal(partOfPage(page.replace('/admin', '')), part, 'the same on the admin host'); }
  }
  assert.equal(partOfPage('/admin'), null);
  assert.equal(partOfPage('/admin/go-live'), null);
  assert.deepEqual([partAsked('limits'), partAsked('toString'), partAsked(null)], ['limits', null, null]);
});

test('today is told as minutes and hours, an older day by its date', () => {
  const now = T0.getTime();
  assert.deepEqual([0, 61_000, 12 * 60_000, 3_600_000, 5 * 3_600_000, 25 * 3_600_000].map((d) => agoWords(now - d, now)), ['just now', '1 minute ago', '12 minutes ago', '1 hour ago', '5 hours ago', null]);
  assert.ok(HERE_FOR_MS > 60_000 + HERE_EVERY_MS, 'a tab at the back asks once a minute and is still here');
});

test('every staff page shows who is here and its last change, and both come from the server', () => {
  const layout = read('app/admin/(console)/layout.tsx');
  assert.match(layout, /<StaffHereProvider hostname=\{hostname\} first=\{await peopleNow\(session\)\}/);
  assert.match(layout, /<main[^>]*>\s*<StaffHereBar \/>/);
  assert.match(read('components/admin/AdminPageHead.tsx'), /<LastChange \/>/);
  // Nothing the browser says decides whose name a line or a place gets.
  assert.match(read('app/api/admin/here/route.ts'), /sayHere\(getDb\(\) as unknown as DrizzleDb, session, body\.page\)/);
});

// ─── On the database ────────────────────────────────────────────────────────

Object.assign(process.env, {
  DATABASE_URL: 'postgres://pglite.invalid/staff-log', ADMIN_EMAIL: 'shared@splash.test', ADMIN_PASSWORD: 'the-shared-password-for-tests', ADMIN_SESSION_SECRET: 'staff-log-session-secret-0123456789abcdef0123456789',
  SPLASH_DATA_DIR: path.join(os.tmpdir(), 'splash-staff-log-no-data'),
});
delete process.env.ADMIN_SHARED_LOGIN;
delete process.env.OPERATOR_ALERT_WEBHOOK_URL;
const jar = new Map();
globalThis.__staffLogJar = jar;
const HEADERS = `data:text/javascript,${encodeURIComponent('export async function cookies() { const j = globalThis.__staffLogJar; return { get: (n) => (j.has(n) ? { value: j.get(n) } : undefined), set: (n, v) => { j.set(n, v); }, delete: (n) => { j.delete(n); } }; }')}`;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/headers') return { url: HEADERS, shortCircuit: true };
    if (specifier === 'next/server') return next('next/server.js', context);
    return next(specifier, context);
  },
});

const PASSWORD = 'a long enough passphrase 1';
const SHARED = { id: null, email: 'shared@splash.test', name: 'Shared login', role: 'operations' };
const post = (url, body, method = 'POST') => new Request(`https://splash.test${url}`, { method, headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.7' }, body: JSON.stringify(body) });
let db; let aisha; let ben; let login; let logout; let here; let logRoute; let memberships;

before(async () => {
  ({ db } = await migratedDb());
  globalThis.splashDb = { pool: { end: async () => {} }, db };
  const people = [];
  for (const [name, email, role] of [['Aisha', 'aisha@splash.test', 'compliance'], ['Ben', 'ben@splash.test', 'operations']]) {
    const { link } = await addStaff(db, { by: SHARED, name, email, role });
    await setStaffPassword(db, { token: link.token, password: PASSWORD });
    people.push({ id: link.staffId, email, name, role });
  }
  [aisha, ben] = people;
  await db.insert(schema.organizations).values({ id: 'org_kopi', name: 'Kopi Bukit', country: 'MY' }).onConflictDoNothing();
  await db.insert(schema.users).values({ id: 'usr_ravi', email: 'ravi@kopi.test', name: 'Ravi', emailVerifiedAt: T0 }).onConflictDoNothing();
  ({ POST: login } = await import('../app/api/admin/login/route.ts'));
  ({ POST: logout } = await import('../app/api/admin/logout/route.ts'));
  ({ POST: here } = await import('../app/api/admin/here/route.ts'));
  ({ GET: logRoute } = await import('../app/api/admin/log/route.ts'));
  memberships = await import('../app/api/admin/memberships/route.ts');
});
beforeEach(() => jar.clear());

const newest = async () => (await readStaffLog(db, { limit: 1 })).lines[0];

test('a line names the person, the business and what was done, and keeps no address, no name of a customer and no reason', async () => {
  await staffDid(db, aisha, 'codes_checked', { orgId: 'org_kopi', email: ' Ravi@Kopi.test ', ref: 'scr_1' }, T0);
  const line = await newest();
  assert.equal(line.words, 'Aisha made sure it is Ravi of Kopi Bukit, who gets new codes after 24 hours');
  assert.deepEqual([line.by, line.part, line.at], ['Aisha', 'lost-codes', T0.toISOString()]);
  const [kept] = (await db.select().from(schema.staffEvents)).slice(-1);
  assert.deepEqual(kept.detail, { business: 'Kopi Bukit', orgId: 'org_kopi', user: 'usr_ravi', ref: 'scr_1' });
  assert.equal(kept.actor, `staff:${aisha.id}`);
});

test('nobody changes or deletes a line, and an action of another shape is refused', async () => {
  await assert.rejects(db.update(schema.staffEvents).set({ actor: 'staff:somebody-else' }));
  await assert.rejects(db.delete(schema.staffEvents));
  await assert.rejects(db.execute(sql`insert into staff_events (id, actor, action, created_at) values ('x', 'y', 'Not A Shape', now())`));
  assert.equal((await newest()).by, 'Aisha');
});

test('the log is read by person and by page, newest first, a page at a time', async () => {
  for (let i = 1; i <= 5; i += 1) await staffDid(db, i % 2 ? ben : aisha, 'limit_approved', { orgId: 'org_kopi', note: `Daily, ${i} USDC` }, later(i * 1000));
  await staffDid(db, SHARED, 'plan_saved', { note: 'Starter' }, later(6000));
  const limits = await readStaffLog(db, { part: 'limits', limit: 3 });
  assert.deepEqual([limits.lines.map((l) => l.words.at(-6)), limits.more], [['5', '4', '3'], true]);
  const older = await readStaffLog(db, { part: 'limits', limit: 3, before: limits.lines.at(-1).seq });
  assert.deepEqual([older.lines.map((l) => l.words.at(-6)), older.more], [['2', '1'], false]);
  assert.ok((await readStaffLog(db, { actor: `staff:${ben.id}`, part: 'limits' })).lines.every((l) => l.by === 'Ben'));
  assert.equal((await readStaffLog(db, { actor: SHARED_LOGIN, part: 'billing' })).lines[0].words, 'The shared login saved a price plan: Starter');
  assert.deepEqual((await staffLogPeople(db)).map((p) => p.name), ['Aisha', 'Ben', 'The shared login']);
  assert.ok(!(await readStaffLog(db, { limit: 100 })).lines.some((l) => l.words.includes('changed something')), 'no line without words');
  assert.ok((await staffPage(db, aisha)).events.every((e) => e.part === 'staff'), 'the Staff page shows who is staff, the log the rest');
});

test('everybody sees who has the console open, on which page, and the last change of their own page', async () => {
  await sayHere(db, ben, '/admin/limits/blr_9?x=secret', T0);
  const seen = await sayHere(db, aisha, '/admin/limits', later(30_000));
  assert.deepEqual(seen.people.map((p) => [p.name, p.me, p.here, p.page]), [['Aisha', true, true, '/admin/limits'], ['Ben', false, true, '/admin/limits']]);
  assert.match(seen.last.words, /approved a limit of Kopi Bukit/);
  assert.equal((await sayHere(db, aisha, '/admin/deposits', later(31_000))).last, null, 'nothing was changed there');
  assert.ok((await sayHere(db, aisha, '/', later(32_000))).last, 'Overview shows the last change of all');
  assert.equal((await sayHere(db, aisha, { odd: true }, later(33_000))).people[0].page, '/admin', 'anything that is not a page is Overview');
  const after = await sayHere(db, aisha, '/admin/limits', later(HERE_FOR_MS + 1));
  assert.deepEqual(after.people.map((p) => [p.name, p.here, p.page]), [['Aisha', true, '/admin/limits'], ['Ben', false, null]], 'a console that went quiet is not here');
});

test('through the routes: signing in and out are lines, a change has its line, and a stranger reads nothing', async () => {
  assert.equal((await here(post('/api/admin/here', { page: '/admin' }))).status, 401);
  assert.equal((await logRoute(new Request('https://splash.test/api/admin/log'))).status, 401);

  assert.equal((await login(post('/api/admin/login', { email: 'ben@splash.test', password: PASSWORD }))).status, 200);
  assert.equal((await newest()).words, 'Ben signed in');
  const mine = await (await here(post('/api/admin/here', { page: '/admin/staff', id: aisha.id, actor: `staff:${aisha.id}` }))).json();
  assert.deepEqual(mine.people.filter((p) => p.me).map((p) => [p.name, p.page]), [['Ben', '/admin/staff']], 'the session says who, not the browser');

  assert.equal((await memberships.POST(post('/api/admin/memberships', { email: 'ravi@kopi.test', orgId: 'org_kopi', role: 'viewer' }))).status, 201);
  assert.equal((await newest()).words, 'Ben gave Ravi access to Kopi Bukit: as viewer');
  assert.equal((await memberships.POST(post('/api/admin/memberships', { email: 'nobody@kopi.test', orgId: 'org_kopi', role: 'viewer' }))).status, 409);
  assert.equal((await newest()).words, 'Ben gave Ravi access to Kopi Bukit: as viewer', 'a refused change is not a line');
  assert.equal((await memberships.DELETE(post('/api/admin/memberships', { email: 'ravi@kopi.test' }, 'DELETE'))).status, 200);
  assert.match((await newest()).words, /^Ben took away the access of Ravi/);

  const page = await (await logRoute(new Request(`https://splash.test/api/admin/log?part=memberships&who=staff:${ben.id}`))).json();
  assert.deepEqual([page.lines.length, page.more], [2, false]);

  assert.equal((await logout()).status, 200);
  assert.equal((await newest()).words, 'Ben signed out');
  assert.ok(!(await sayHere(db, aisha, '/admin')).people.some((p) => p.name === 'Ben'), 'gone at once');
  assert.equal((await here(post('/api/admin/here', { page: '/admin' }))).status, 401);
});

test('a message saved as it was is not a line; a new status and an answer are', async () => {
  const support = await import('../app/api/admin/support/[id]/route.ts');
  await db.insert(schema.supportTickets).values({ id: 'ticket_1', orgId: 'org_kopi', type: 'other', subject: 'Private words', message: 'More private words' });
  assert.equal((await login(post('/api/admin/login', { email: 'ben@splash.test', password: PASSWORD }))).status, 200);
  const send = async (body) => [(await support.PATCH(post('/api/admin/support/ticket_1', body, 'PATCH'), { params: Promise.resolve({ id: 'ticket_1' }) })).status, (await newest()).words];
  assert.deepEqual(await send({ status: 'OPEN' }), [200, 'Ben signed in']);
  assert.deepEqual(await send({ status: 'IN_REVIEW' }), [200, 'Ben changed a message of Kopi Bukit: now in review']);
  assert.deepEqual(await send({ replyMessage: 'Here is the answer' }), [200, 'Ben answered a message of Kopi Bukit']);
  assert.ok(!JSON.stringify(await db.select().from(schema.staffEvents)).match(/rivate words|Here is the answer/), 'no words of a customer or an answer in the log');
  await logout();
});

test('a person who is removed keeps their name in the log and is no longer shown as here', async () => {
  await sayHere(db, ben, '/admin');
  await removeStaff(db, { by: aisha, id: ben.id });
  assert.ok(!(await sayHere(db, aisha, '/admin')).people.some((p) => p.name === 'Ben'));
  assert.equal((await newest()).words, 'Aisha removed Ben');
  assert.ok((await staffLogPeople(db)).some((p) => p.name === 'Ben'));
});
