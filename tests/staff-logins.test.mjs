/**
 * Named staff logins (lib/server/staff-accounts.ts, migration 0102), through
 * the real sign-in route, session check and staff routes, on PGlite with every
 * migration. Only `cookies()` and the email sender are stand-ins.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { afterEach, beforeEach } from 'node:test';

import { eq } from 'drizzle-orm';

import * as schema from '../lib/db/schema.ts';
import { signAdminToken, readAdminToken } from '../lib/server/admin-token.ts';
import { addStaff, decideStaff, newStaffLink, removeStaff, setStaffPassword, sharedLoginOpen, signInStaff, staffPage } from '../lib/server/staff-accounts.ts';
import { staffEventWords } from '../lib/staff/view.ts';
import { migratedDb } from './helpers/store-db.mjs';

const SECRET = 'staff-logins-session-secret-0123456789abcdef0123456789';
Object.assign(process.env, {
  DATABASE_URL: 'postgres://pglite.invalid/staff-logins', ADMIN_EMAIL: 'shared@splash.test', ADMIN_PASSWORD: 'the-shared-password-for-tests', ADMIN_SESSION_SECRET: SECRET,
  SPLASH_DATA_DIR: path.join(os.tmpdir(), 'splash-staff-logins-no-data'), NEXT_PUBLIC_APP_URL: 'https://splash.test',
});
delete process.env.ADMIN_SHARED_LOGIN;
delete process.env.OPERATOR_ALERT_WEBHOOK_URL;
delete process.env.EMAIL_TRANSPORT;

const jar = new Map();
globalThis.__staffJar = jar;
const HEADERS = `data:text/javascript,${encodeURIComponent('export async function cookies() { const j = globalThis.__staffJar; return { get: (n) => (j.has(n) ? { value: j.get(n) } : undefined), set: (n, v) => { j.set(n, v); }, delete: (n) => { j.delete(n); } }; }')}`;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/headers') return { url: HEADERS, shortCircuit: true };
    if (specifier === 'next/server') return next('next/server.js', context);
    return next(specifier, context);
  },
});
const { POST: login } = await import('../app/api/admin/login/route.ts');
const { getAdminSession } = await import('../lib/server/admin-auth.ts');
const staffRoute = await import('../app/api/admin/staff/route.ts');
const personRoute = await import('../app/api/admin/staff/[id]/route.ts');
const { POST: passwordRoute } = await import('../app/api/admin/staff/password/route.ts');

const PASSWORD = 'a long enough passphrase 1';
const SHARED = { id: null, email: 'shared@splash.test', name: 'Shared login', role: 'operations' };
const post = (url, body, method = 'POST') => new Request(`https://splash.test${url}`, { method, headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.1' }, body: JSON.stringify(body) });
const signIn = (email, password) => login(post('/api/admin/login', { email, password }));

let db;
let printed;
const quiet = {};
beforeEach(async () => {
  ({ db } = await migratedDb());
  globalThis.splashDb = { pool: { end: async () => {} }, db };
  jar.clear();
  printed = [];
  for (const k of ['info', 'warn', 'error']) {
    quiet[k] = console[k];
    console[k] = (...a) => { printed.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); };
  }
});
afterEach(() => { Object.assign(console, quiet); delete process.env.ADMIN_SHARED_LOGIN; });

const row = async (id) => (await db.select().from(schema.staffAccounts).where(eq(schema.staffAccounts.id, id)))[0];
const actions = async () => (await db.select().from(schema.staffEvents).orderBy(schema.staffEvents.seq)).map((e) => e.action);
/** The first two people, set up by the shared login. */
async function team() {
  const people = [];
  for (const [name, email, role] of [['Aisha', 'aisha@splash.test', 'compliance'], ['Ben', 'ben@splash.test', 'operations']]) {
    const { link } = await addStaff(db, { by: SHARED, name, email, role });
    assert.equal((await setStaffPassword(db, { token: link.token, password: PASSWORD })).ok, true);
    people.push({ id: link.staffId, email, name, role });
  }
  return people;
}

test('setting up: the shared login adds two people, and closes by itself once both have a password', async () => {
  assert.equal((await signIn('shared@splash.test', process.env.ADMIN_PASSWORD)).status, 200);
  assert.deepEqual(await getAdminSession(), { ...SHARED, shared: true });
  const a = await addStaff(db, { by: SHARED, name: ' Aisha  R ', email: ' Aisha@Splash.TEST ', role: 'compliance' });
  assert.deepEqual([a.stage, a.link.to, a.link.name], ['link', 'aisha@splash.test', 'Aisha R']);
  const b = await addStaff(db, { by: SHARED, name: 'Ben', email: 'ben@splash.test', role: 'operations' });
  assert.equal((await addStaff(db, { by: SHARED, name: 'Third', email: 'third@splash.test', role: 'operations' })).code, 'enough');
  await setStaffPassword(db, { token: a.link.token, password: PASSWORD });
  assert.equal((await getAdminSession())?.shared, true, 'one person is not enough');
  await setStaffPassword(db, { token: b.link.token, password: PASSWORD });

  assert.equal(await getAdminSession(), null, 'the shared session ended with it');
  const closed = await signIn('shared@splash.test', process.env.ADMIN_PASSWORD);
  assert.deepEqual([closed.status, (await closed.json()).code], [403, 'shared_closed']);
  assert.equal((await signIn('shared@splash.test', 'wrong')).status, 401);
  assert.equal((await signIn(' AISHA@splash.test ', PASSWORD)).status, 200);
  assert.deepEqual(await getAdminSession(), { id: a.link.staffId, email: 'aisha@splash.test', name: 'Aisha R', role: 'compliance', shared: false });
  assert.deepEqual(await actions(), ['shared_login_used', 'added', 'added', 'password_set', 'password_set', 'setup_finished']);
});

test('two people choosing a password at the same moment still close the shared login, once', async () => {
  const links = [];
  for (const n of ['a', 'b']) links.push((await addStaff(db, { by: SHARED, name: n, email: `${n}@splash.test`, role: 'operations' })).link);
  await Promise.all(links.map((l) => setStaffPassword(db, { token: l.token, password: PASSWORD })));
  assert.equal((await actions()).filter((a) => a === 'setup_finished').length, 1);
  assert.equal(await sharedLoginOpen(db), false);
});

test('removing someone does not bring the shared login back; only the server setting does, and its use is recorded', async () => {
  const [aisha, ben] = await team();
  await removeStaff(db, { by: aisha, id: ben.id });
  assert.equal((await signIn('shared@splash.test', process.env.ADMIN_PASSWORD)).status, 403);
  process.env.ADMIN_SHARED_LOGIN = 'on';
  assert.equal((await signIn('shared@splash.test', process.env.ADMIN_PASSWORD)).status, 200);
  assert.equal((await actions()).at(-1), 'shared_login_used');
  assert.ok(printed.some((l) => l.includes('staff_access_changed') && l.includes('shared_login_used')), 'and the others are told');
  delete process.env.ADMIN_SHARED_LOGIN;
  assert.equal(await getAdminSession(), null);
});

test('adding a person takes two people: the one who asked cannot approve, nor can the shared login', async () => {
  const [aisha, ben] = await team();
  assert.deepEqual(await addStaff(db, { by: aisha, name: 'Chen', email: 'chen@splash.test', role: 'operations' }), { ok: true, stage: 'waiting' });
  const id = (await staffPage(db, ben)).people.find((p) => p.status === 'requested').id;
  assert.equal((await decideStaff(db, { by: aisha, id, approve: true })).code, 'second_person_needed');
  assert.equal((await decideStaff(db, { by: SHARED, id, approve: true })).code, 'own_login_needed');
  assert.equal((await newStaffLink(db, { by: aisha, id })).code, 'not_found', 'no link before someone approves');
  assert.equal((await row(id)).status, 'requested');
  const yes = await decideStaff(db, { by: ben, id, approve: true });
  assert.equal(yes.link.to, 'chen@splash.test');
  assert.equal((await decideStaff(db, { by: ben, id, approve: true })).code, 'already_decided');
  assert.deepEqual([(await row(id)).requestedBy, (await row(id)).approvedBy], [`staff:${aisha.id}`, `staff:${ben.id}`]);
});

test('the database itself refuses a login that no second person approved', async () => {
  const base = { email: 'x@splash.test', name: 'X', role: 'operations', requestedBy: 'staff:a', requestedAt: new Date(), passwordHash: 'h', status: 'active' };
  const refused = (over) => assert.rejects(db.insert(schema.staffAccounts).values({ id: 'x', ...base, ...over }), (e) => /check constraint/.test(String(e.cause ?? e)));
  await refused({});
  await refused({ approvedBy: 'staff:a' });
  await refused({ approvedBy: 'staff:b', role: 'owner' });
  await refused({ approvedBy: 'staff:b', email: 'X@splash.test' });
  await refused({ approvedBy: 'staff:b', passwordHash: null });
  await db.insert(schema.staffAccounts).values({ id: 'x', ...base, approvedBy: 'staff:b' });
});

test('a link works once, for two days, and a newer one ends the older', async () => {
  const [aisha] = await team();
  const bad = async (token, code = 'link_ended') => assert.equal((await setStaffPassword(db, { token, password: PASSWORD })).code, code);
  const first = (await newStaffLink(db, { by: aisha, id: aisha.id })).link.token;
  const second = (await newStaffLink(db, { by: aisha, id: aisha.id })).link.token;
  await bad(first);
  assert.equal((await setStaffPassword(db, { token: second, password: 'short1' })).code, 'bad_password');
  assert.equal((await setStaffPassword(db, { token: second, password: 'another long passphrase 2' })).ok, true, 'a refused password does not use the link up');
  await bad(second);
  for (const token of ['', undefined, 'x'.repeat(43), `${second}x`, { $ne: null }]) await bad(token);
  const late = (await newStaffLink(db, { by: aisha, id: aisha.id })).link.token;
  assert.equal((await setStaffPassword(db, { token: late, password: PASSWORD, now: () => new Date(Date.now() + 48 * 3_600_000 + 1000) })).code, 'link_ended');
  assert.equal(await signInStaff(db, { email: aisha.email, password: PASSWORD }), null, 'the old password stopped working');
  assert.ok(await signInStaff(db, { email: aisha.email, password: 'another long passphrase 2' }));
  const saved = JSON.stringify(await row(aisha.id));
  for (const secret of [late, second, 'another long passphrase 2']) assert.ok(!saved.includes(secret), 'only hashes are kept');
});

test('a new password, or being removed, ends that person\'s sessions at once', async () => {
  const [aisha, ben] = await team();
  await signIn(ben.email, PASSWORD);
  assert.equal((await getAdminSession()).id, ben.id);
  await setStaffPassword(db, { token: (await newStaffLink(db, { by: ben, id: ben.id })).link.token, password: PASSWORD });
  assert.equal(await getAdminSession(), null);
  await signIn(ben.email, PASSWORD);
  await addStaff(db, { by: ben, name: 'Friend', email: 'friend@splash.test', role: 'compliance' });
  assert.equal((await removeStaff(db, { by: ben, id: ben.id })).code, 'not_yourself');
  assert.equal((await removeStaff(db, { by: aisha, id: ben.id })).ok, true);
  assert.equal(await getAdminSession(), null);
  assert.equal((await signIn(ben.email, PASSWORD)).status, 401);
  assert.deepEqual((await staffPage(db, aisha)).people.map((p) => p.name), ['Aisha'], 'what he asked for went with him');
  // The same address can be added again, by two people as ever.
  assert.equal((await addStaff(db, { by: aisha, name: 'Ben', email: ben.email, role: 'operations' })).stage, 'waiting');
  assert.equal((await addStaff(db, { by: aisha, name: 'Ben', email: ben.email, role: 'operations' })).code, 'already_there');
});

test('the routes: signed in only, and the link goes to the person\'s address, never into an answer', async () => {
  assert.equal((await staffRoute.GET()).status, 401);
  assert.equal((await staffRoute.POST(post('/api/admin/staff', {}))).status, 401);
  assert.equal((await personRoute.PATCH(post('/x', { action: 'remove' }, 'PATCH'), { params: Promise.resolve({ id: 'x' }) })).status, 401);

  await signIn('shared@splash.test', process.env.ADMIN_PASSWORD);
  const answers = [];
  const said = async (response) => { const t = await response.text(); answers.push(t); return JSON.parse(t); };
  const tokens = () => printed.flatMap((l) => [...l.matchAll(/https:\/\/splash\.test\/admin\/join#([\w-]{43})/g)].map((m) => m[1]));
  assert.deepEqual(await said(await staffRoute.POST(post('/api/admin/staff', { name: 'Aisha', email: 'aisha@splash.test', role: 'compliance' }))), { stage: 'link', sent: true });
  await said(await staffRoute.POST(post('/api/admin/staff', { name: 'Ben', email: 'ben@splash.test', role: 'operations' })));
  assert.equal(tokens().length, 2);
  for (const token of tokens()) assert.deepEqual(Object.keys(await said(await passwordRoute(post('/api/admin/staff/password', { token, password: PASSWORD })))), ['email']);
  assert.equal(jar.size, 1);
  assert.equal(await getAdminSession(), null, 'setting a password signs nobody in');

  await signIn('aisha@splash.test', PASSWORD);
  assert.equal((await said(await staffRoute.POST(post('/api/admin/staff', { name: 'Chen', email: 'chen@splash.test', role: 'operations' })))).stage, 'waiting');
  const page = await said(await staffRoute.GET());
  const chen = page.people.find((p) => p.name === 'Chen');
  const act = async (id, action) => personRoute.PATCH(post('/x', { action }, 'PATCH'), { params: Promise.resolve({ id }) });
  assert.equal((await act(chen.id, 'approve')).status, 403);
  assert.equal((await act(chen.id, 'promote')).status, 400);
  await signIn('ben@splash.test', PASSWORD);
  assert.deepEqual(await said(await act(chen.id, 'approve')), { done: 'approve', sent: true });
  assert.deepEqual(await said(await act(chen.id, 'send_link')), { done: 'send_link', sent: true });
  answers.push(await (await staffRoute.GET()).text());
  for (const token of tokens()) assert.ok(!answers.join().includes(token));
  assert.doesNotMatch(answers.join(), /scrypt|linkToken|passwordHash|sessionVersion/);
});

test('a session token cannot be changed, outlive eight hours, survive a revocation, or be an old kind', () => {
  const person = { kind: 'person', id: 'stf_1', version: 3 };
  const t = signAdminToken(SECRET, person, 1, 1000);
  assert.deepEqual(readAdminToken(t, SECRET, 1, 1000), person);
  assert.deepEqual(readAdminToken(signAdminToken(SECRET, { kind: 'shared', email: 'a@b.c' }, 0, 5), SECRET, 0, 5), { kind: 'shared', email: 'a@b.c' });
  assert.equal(readAdminToken(t, 'another secret', 1, 1000), null);
  assert.equal(readAdminToken(t, SECRET, 2, 1000), null, 'revoked');
  assert.equal(readAdminToken(t, SECRET, 1, 1000 + 8 * 3600 + 1), null, 'too old');
  assert.equal(readAdminToken(t, SECRET, 1, 900), null, 'from the future');
  const parts = t.split('.');
  const other = Buffer.from(JSON.stringify(['person', 'stf_2', 3])).toString('base64url');
  for (const [i, v] of [[0, 'v2'], [1, 'ff'], [2, other], [3, '9999'], [4, '9']]) assert.equal(readAdminToken(parts.map((p, n) => (n === i ? v : p)).join('.'), SECRET, 1, 1000), null, `part ${i}`);
  assert.equal(readAdminToken('', SECRET, 0), null);
});

test('an address nobody has, and a wrong password, get the same answer', async () => {
  await team();
  const [a, b] = [await signIn('nobody@splash.test', PASSWORD), await signIn('aisha@splash.test', 'wrong')];
  assert.deepEqual([a.status, await a.json()], [b.status, await b.json()]);
  assert.equal(jar.size, 0);
});

test('every line of the record reads as a sentence, and the sign-in page names no setting or address', () => {
  const sql = readFileSync(new URL('../drizzle/0102_staff_logins.sql', import.meta.url), 'utf8');
  const listed = [...sql.match(/staff_events_action_check" CHECK \("action" IN \(([^)]*)\)/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  for (const action of listed.filter((a) => a !== 'setup_finished')) assert.notEqual(staffEventWords({ action, by: 'A', about: 'B' }), 'The staff list changed', action);
  assert.doesNotMatch(readFileSync(new URL('../app/admin/login/page.tsx', import.meta.url), 'utf8'), /ADMIN_|staff@/);
});
