/**
 * New sign-in codes for somebody who lost every way to give one (Sky, 28 Dec 2026).
 *
 * Talking a help desk into it is the usual way into an account with codes, so these tests are mostly about who cannot.
 * The rules are run on PGlite with the repository's own migrations.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import test, { after, before, beforeEach } from 'node:test';

import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';

import { sessionCredentialIsCurrent } from '../lib/auth/accounts.ts';
import { CODE_RESET_OPEN_MS, CODE_RESET_WAIT_MS } from '../lib/auth/code-reset-words.ts';
import { decodeBase32, hotp } from '../lib/auth/totp.ts';
import { matchHelp } from '../lib/agent/help-match.ts';
import { HELP } from '../content/help.ts';
import * as schema from '../lib/db/schema.ts';
import { NUMBER_TRIES, decideCodeResetForStaff, listCodeResetsForStaff, openResetOf, openResetsOfBusiness, stopCodeReset } from '../lib/server/code-resets.ts';
import { answerSignIn, askAtSignIn, beginSignIn, codesCard, confirmAtSignIn, confirmCodeApp, startAtSignIn, startCodeApp } from '../lib/server/sign-in-codes.ts';
import { TEAM_ACTIONS, activitySummary } from '../lib/team/view.ts';

process.env.KYB_DOCUMENT_KEY = 'ab'.repeat(32);
process.env.CUSTOMER_SESSION_SECRET = 'code-resets-test-session-secret-0123456789abcdef';

const LAPTOP = { name: 'Chrome on Windows', kind: 'computer' };
const BORROWED = { name: 'Safari on iPhone', kind: 'phone' };
const STAFF = { email: 'ana@splashz.test', role: 'compliance' };
const HOUR = 3_600_000;
const NOTE = 'My bag was taken on the train, with my phone and laptop in it.';
let client;
let db;
let now;
let version;
const deps = () => ({ db, now, rpId: 'localhost' });
const later = (ms) => (now = new Date(now.getTime() + ms));
const appCode = (secret) => hotp(decodeBase32(secret), Math.floor(now.getTime() / 1000 / 30));

before(async () => {
  client = new PGlite();
  for (const file of (await readdir('drizzle')).filter((f) => f.endsWith('.sql')).sort()) {
    for (const part of (await readFile(`drizzle/${file}`, 'utf8')).split('--> statement-breakpoint')) if (part.trim()) await client.exec(part);
  }
  db = drizzle(client, { schema });
});
after(() => client.close());
beforeEach(async () => {
  now = new Date('2026-12-28T08:00:00Z');
  version = 1;
  await client.exec('DELETE FROM rate_limit_hits; DELETE FROM memberships; DELETE FROM users;');
  await db.insert(schema.organizations).values({ id: 'org-acme', name: 'Acme' }).onConflictDoNothing();
  await db.insert(schema.users).values([
    { id: 'u-sky', email: 'sky@acme.test', name: 'Sky Lim', role: 'admin', credentialVersion: 1 },
    { id: 'u-mei', email: 'mei@acme.test', name: 'Mei Tan', role: 'admin', credentialVersion: 1 },
  ]);
  await client.exec("INSERT INTO memberships (id, user_id, org_id, role) VALUES ('m-1', 'u-sky', 'org-acme', 'admin'), ('m-2', 'u-mei', 'org-acme', 'admin');");
});

/** Codes on from the laptop, long ago. */
async function codes() {
  const me = { userId: 'u-sky', email: 'sky@acme.test', deviceId: null, signedInAt: now };
  const app = await startCodeApp(deps(), me, null);
  const done = await confirmCodeApp(deps(), me, { code: appCode(app.secret), device: LAPTOP });
  assert.equal(done.ok, true, JSON.stringify(done));
  later(HOUR);
  return { secret: app.secret, ...done };
}
const password = (over = {}) => beginSignIn(deps(), { userId: 'u-sky', credentialVersion: version, remember: false, deviceToken: null, helpToken: null, device: BORROWED, ...over });
const ask = async (helpToken = null, note = NOTE) => askAtSignIn(deps(), { token: (await password({ helpToken })).token, helpToken, note });
const decide = (id, over = {}) => decideCodeResetForStaff(db, { id, staff: STAFF, action: 'approve', method: 'video_call', number: '', reason: 'Saw their passport on the call, same face as the company file.', now, ...over });
const theOpenOne = async () => (await listCodeResetsForStaff(db, STAFF, now)).open[0];
const good = (deviceId, v = version) => sessionCredentialIsCurrent(db, { email: 'sky@acme.test', credentialVersion: v, deviceId }, () => true);
/** Asked, and staff said yes. */
async function approved() {
  const asked = await ask();
  assert.equal(asked.ok, true, JSON.stringify(asked));
  const { id } = await theOpenOne();
  const yes = await decide(id, { number: asked.help.number });
  assert.equal(yes.ok, true, JSON.stringify(yes));
  return { ...asked, id, yes };
}

test('the whole way: asked, called, a day, and new codes in the same browser, with the old ones good until then', async () => {
  const old = await codes();
  const asked = await ask();
  assert.equal(asked.ok, true, JSON.stringify(asked));
  assert.match(asked.help.number, /^\d{4} \d{4}$/);
  assert.equal(asked.news.person.email, 'sky@acme.test');
  assert.match(asked.news.toPerson.text, /Safari on iPhone/);
  assert.match(asked.news.toOwners.text, /If you do not believe this came from Sky Lim, call them/);
  const card = await theOpenOne();
  assert.deepEqual([card.who, card.org, card.device, card.status, card.asked, card.lostKeyToo], [{ name: 'Sky Lim', email: 'sky@acme.test', owner: true }, { id: 'org-acme', name: 'Acme' }, 'Safari on iPhone', 'checking', 1, false]);
  assert.deepEqual([await openResetsOfBusiness(db, 'org-acme', now), await openResetsOfBusiness(db, 'org-other', now)], [1, 0], 'its other owners see that there is one');
  assert.deepEqual(card.otherOwners, [{ name: 'Mei Tan', email: 'mei@acme.test' }]);
  assert.ok(!JSON.stringify(card).replace(/\s/g, '').includes(asked.help.number.replace(' ', '')), 'staff are not shown the number: the person reads it to them');

  const yes = await decide(card.id, { number: asked.help.number });
  assert.equal(yes.status, 'waiting');
  const waiting = await password({ helpToken: asked.token });
  assert.equal(waiting.setUp, undefined);
  assert.deepEqual([waiting.ways.help.state, waiting.ways.help.number], ['waiting', asked.help.number]);
  assert.equal(await good(old.device.id), true, 'nothing changed yet');

  later(CODE_RESET_WAIT_MS);
  const back = await password({ helpToken: asked.token });
  assert.deepEqual([back.open, back.setUp, back.again], [false, true, true]);
  const app = await startAtSignIn(deps(), back.token);
  assert.equal(app.ok, true, JSON.stringify(app));
  assert.equal(await good(old.device.id), true, 'the old codes and devices are good until the new code works');
  assert.equal((await confirmAtSignIn(deps(), { token: back.token, code: appCode(old.secret) })).code, 'wrong_code', 'a code of the old app is not the new one');
  const done = await confirmAtSignIn(deps(), { token: back.token, code: appCode(app.secret) });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(done.recoveryCodes.length, 8);
  assert.match(done.notice.text, /old code app, recovery codes and devices stopped/);
  assert.equal(await good(done.device.id), true);
  assert.equal(await good(old.device.id), false, 'the lost laptop is signed out');
  later(60_000);
  assert.equal((await password({ deviceToken: old.device.token })).open, false, 'and not trusted');
  const next = await password();
  assert.equal((await answerSignIn(deps(), { token: next.token, second: { code: appCode(old.secret) }, trust: false })).code, 'wrong_code');
  assert.equal((await answerSignIn(deps(), { token: next.token, second: { code: old.recoveryCodes[0] }, trust: false })).code, 'wrong_code');
  assert.equal((await answerSignIn(deps(), { token: next.token, second: { code: appCode(app.secret) }, trust: false })).ok, true);
  const actions = (await client.query('SELECT action, actor_user_id FROM wallet_authority_events WHERE ref = $1 ORDER BY seq', [card.id])).rows;
  assert.deepEqual(actions.map((a) => [a.action, a.actor_user_id]), [['code_reset_asked', 'u-sky'], ['code_reset_checked', 'operator:ana@splashz.test'], ['code_reset_done', 'u-sky']]);
});

test('staff cannot say yes alone: only with the number from the person’s screen, and five tries for it', async () => {
  await codes();
  const asked = await ask();
  const { id } = await theOpenOne();
  assert.equal((await decide(id)).code, 'wrong_number');
  const other = String((Number(asked.help.number.replace(' ', '')) + 1) % 100_000_000).padStart(8, '0');
  const sent = await Promise.all(Array.from({ length: 8 }, () => decide(id, { number: other })));
  assert.deepEqual([...new Set(sent.map((r) => r.code))].sort(), ['too_many', 'wrong_number']);
  assert.equal(sent.filter((r) => r.code === 'wrong_number').length, NUMBER_TRIES - 1, 'sent together or not');
  assert.equal((await decide(id, { number: asked.help.number })).code, 'too_many', 'the right one is too late');
  assert.equal((await decide(id, { action: 'refuse' })).ok, true);
  assert.equal((await ask(asked.token)).help.state, 'checking', 'and the person can ask again');
});

test('a yes needs the right staff, how they made sure, their words, and somebody else than the person', async () => {
  await codes();
  const asked = await ask();
  const { id } = await theOpenOne();
  const number = asked.help.number;
  assert.equal((await decide(id, { number, staff: { ...STAFF, role: 'support' } })).code, 'role_not_allowed');
  assert.equal((await listCodeResetsForStaff(db, { ...STAFF, role: 'support' }, now)).code, 'role_not_allowed');
  assert.equal((await decide(id, { number, method: 'email' })).code, 'method');
  assert.equal((await decide(id, { number, reason: 'ok' })).code, 'bad_reason');
  assert.equal((await decide(id, { number, staff: { ...STAFF, email: 'SKY@acme.test' } })).code, 'own_account');
  assert.equal((await decide(id, { number, action: 'delete' })).code, 'bad_action');
  assert.equal((await decide('scr_nope', { number })).code, 'not_found');
  assert.equal((await theOpenOne()).triesLeft, NUMBER_TRIES, 'none of those was a try');
  assert.equal((await decide(id, { number: number.replace(' ', '') })).ok, true);
  assert.equal((await decide(id, { number })).code, 'already_decided');
});

test('only the browser that asked can set new codes, and only between one day and eight', async () => {
  await codes();
  const { token } = await approved();
  assert.equal((await password({ helpToken: token })).setUp, undefined, 'not before the day is over');
  later(CODE_RESET_WAIT_MS);
  assert.equal((await password()).setUp, undefined, 'the password on another browser gets the question for a code');
  assert.equal((await password({ helpToken: 'somebody-else' })).ways.help, null);
  const other = await password();
  assert.equal((await startAtSignIn(deps(), other.token)).code, 'start_again');
  assert.equal((await confirmAtSignIn(deps(), { token: other.token, code: '123456' })).code, 'start_again');
  const theirs = await password({ helpToken: token });
  assert.equal(theirs.setUp, true);
  later(CODE_RESET_OPEN_MS);
  assert.equal((await password({ helpToken: token })).ways.help.state, 'stopped');
  assert.equal((await listCodeResetsForStaff(db, STAFF, now)).closed[0].status, 'stopped');
});

test('one yes sets new codes once, even with two sign-ins under it', async () => {
  await codes();
  const { token } = await approved();
  later(CODE_RESET_WAIT_MS);
  const [a, b] = [await password({ helpToken: token }), await password({ helpToken: token })];
  const app = await startAtSignIn(deps(), a.token);
  const code = appCode(app.secret);
  assert.equal((await confirmAtSignIn(deps(), { token: a.token, code })).ok, true);
  assert.equal((await startAtSignIn(deps(), b.token)).code, 'start_again');
  assert.equal((await confirmAtSignIn(deps(), { token: b.token, code })).code, 'start_again');
  assert.equal((await password({ helpToken: token })).ways.help, null, 'used up');
});

test('the real owner stops it: with a code, on a trusted device, with a new password, or on the Security page', async () => {
  const old = await codes();
  const ended = async (token) => (await password({ helpToken: token })).ways.help.state;

  const one = await approved();
  const next = await password();
  const inn = await answerSignIn(deps(), { token: next.token, second: { code: appCode(old.secret) }, trust: false });
  assert.match(inn.notice.text, /That ended the request for new sign-in codes/);
  assert.equal(await ended(one.token), 'stopped');

  const two = await approved();
  assert.equal((await password({ deviceToken: old.device.token })).open, true);
  assert.equal(await ended(two.token), 'stopped');

  const three = await approved();
  const card = await codesCard(deps(), { userId: 'u-sky', email: 'sky@acme.test', deviceId: old.device.id, signedInAt: now });
  assert.equal(card.reset.device, 'Safari on iPhone');
  assert.equal(await stopCodeReset(db, 'u-sky', now), true);
  assert.equal(await stopCodeReset(db, 'u-sky', now), false);
  assert.equal(await ended(three.token), 'stopped');

  later(25 * HOUR);
  const four = await approved();
  later(CODE_RESET_WAIT_MS);
  const open = await password({ helpToken: four.token });
  version = 2;
  await client.exec("UPDATE users SET credential_version = 2 WHERE id = 'u-sky'");
  assert.equal((await startAtSignIn(deps(), open.token)).code, 'start_again', 'a new password ends the sign-in too');
  assert.equal(await ended(four.token), 'stopped');
  assert.equal(await openResetOf(db, 'u-sky', now), null);
});

test('staff can stop it during the day of waiting, and after that nothing opens', async () => {
  await codes();
  const { token, id } = await approved();
  const no = await decide(id, { action: 'refuse', reason: 'Mei Tan called: Sky is on a flight and did not ask.' });
  assert.equal(no.status, 'refused');
  assert.equal(no.news.toOwners, null);
  later(CODE_RESET_WAIT_MS);
  assert.equal((await password({ helpToken: token })).ways.help.state, 'refused');
});

test('asking: never without the right password, never by somebody who has no codes, and three times a day', async () => {
  assert.equal((await askAtSignIn(deps(), { token: null, helpToken: null, note: NOTE })).code, 'start_again');
  const first = await password();
  assert.equal(first.again, false, 'an owner without codes sets them up');
  assert.equal((await askAtSignIn(deps(), { token: first.token, helpToken: null, note: NOTE })).code, 'start_again');
  await codes();
  assert.equal((await ask(null, 'lost')).code, 'note');
  const one = await ask();
  const again = await ask(one.token);
  assert.deepEqual([again.help.number, again.news], [one.help.number, null], 'the same browser again is the same request, and nobody is told twice');
  const { id } = await theOpenOne();
  assert.equal((await decide(id, { number: one.help.number })).ok, true);
  const two = await ask();
  assert.equal((await theOpenOne()).status, 'checking', 'another browser starts from the beginning');
  assert.notEqual(two.help.number, one.help.number);
  assert.equal((await password({ helpToken: one.token })).ways.help.state, 'stopped', 'and the one before it ends, with its yes');
  assert.equal((await ask()).ok, true);
  assert.equal((await ask()).code, 'too_many');
  version = 2;
  await client.exec("UPDATE users SET credential_version = 2 WHERE id = 'u-sky'");
  assert.equal((await ask()).ok, true, 'a new password asks afresh: whoever knew the old one cannot use it up');
});

test('the database keeps no number and no token, only what they hash to', async () => {
  await codes();
  const { token, help } = await ask();
  const row = JSON.stringify((await client.query('SELECT * FROM sign_in_code_resets')).rows);
  assert.ok(!row.includes(token));
  assert.ok(!row.includes(help.number) && !row.includes(help.number.replace(' ', '')));
});

test('the screens say what staff may ask for, and what they never ask for', () => {
  const read = (p) => readFileSync(p, 'utf8');
  const person = read('components/auth/AskForCodes.tsx');
  assert.match(person, /It is not a sign-in code and it opens nothing/);
  assert.match(person, /We never ask for your password or a 6-digit code/);
  const staff = read('components/admin/AdminLostCodes.tsx');
  assert.match(staff, /Never use a number or a link from this request/);
  assert.match(staff, /Never ask for a sign-in code/);
  assert.match(read('components/admin/AdminNav.tsx'), /href: '\/admin\/lost-codes'/);
  assert.match(read('components/security/TrustedDevices.tsx'), /Stop the request/);
  for (const action of ['code_reset_asked', 'code_reset_checked', 'code_reset_refused', 'code_reset_stopped', 'code_reset_done']) {
    assert.ok(TEAM_ACTIONS.includes(action), action);
    assert.doesNotMatch(activitySummary({ action, detail: {}, actorName: 'Splashz', subjectName: 'Sky Lim' }), /changed the team/, action);
  }
  assert.match(HELP.find((e) => e.id === 'sign-in-codes').answer({}), /We call you on the number we already have/);
  assert.equal(matchHelp('I lost all my recovery codes')?.id, 'sign-in-codes');
  assert.equal(matchHelp('I have no codes left, how do I get new codes?')?.id, 'sign-in-codes');
  assert.equal(matchHelp('I lost my phone')?.id, 'lost-access');
});
