/**
 * Codes at sign-in and trusted devices (Sky, 28 Dec 2026: "like Apple").
 *
 * The rules are run on PGlite with the repository's own migrations. The code app is the RFC 6238 one the server checks
 * with, read from the secret it handed out, and passkeys are software keys made for the test.
 */
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test, { after, before, beforeEach } from 'node:test';

import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';

import { sessionCredentialIsCurrent } from '../lib/auth/accounts.ts';
import { createCustomerSessionFromIdentity, createCustomerSessionToken, readCustomerSessionToken } from '../lib/auth/customer-session.ts';
import { deviceName } from '../lib/auth/device-name.ts';
import { decodeBase32, hotp } from '../lib/auth/totp.ts';
import * as schema from '../lib/db/schema.ts';
import { FRESH_MS, SHOWN_CODE_MS, TRUST_MS, WAITING_MS, answerSignIn, beginSignIn, codesAvailable, codesCard, confirmAtSignIn, confirmCodeApp, newRecoveryCodes, removeDevice, seenOnDevice, showCode, startAtSignIn, startCodeApp, turnCodesOff } from '../lib/server/sign-in-codes.ts';
import { softPasskey } from './fixtures/soft-passkey.mjs';

process.env.KYB_DOCUMENT_KEY = 'ab'.repeat(32);
process.env.CUSTOMER_SESSION_SECRET = 'sign-in-codes-test-session-secret-0123456789abcdef';

const RP = 'localhost';
const LAPTOP = { name: 'Chrome on Windows', kind: 'computer' };
const PHONE = { name: 'Safari on iPhone', kind: 'phone' };
let client;
let db;
let now;
const deps = () => ({ db, now, rpId: RP });
const later = (ms) => (now = new Date(now.getTime() + ms));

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
  await db.delete(schema.rateLimitHits);
  await db.delete(schema.users);
  await db.insert(schema.organizations).values({ id: 'org-acme', name: 'Acme' }).onConflictDoNothing();
  await db.insert(schema.users).values([
    { id: 'u-sky', email: 'sky@acme.test', name: 'Sky', role: 'admin', credentialVersion: 1 },
    { id: 'u-mei', email: 'mei@acme.test', name: 'Mei', role: 'admin', credentialVersion: 1 },
  ]);
});

const me = (deviceId = null, signedInAt = now) => ({ userId: 'u-sky', email: 'sky@acme.test', deviceId, signedInAt });
const appCode = (secret) => hotp(decodeBase32(secret), Math.floor(now.getTime() / 1000 / 30));
/** Codes on, from the laptop. */
async function on() {
  const app = await startCodeApp(deps(), me(), null);
  assert.equal(app.ok, true, JSON.stringify(app));
  const done = await confirmCodeApp(deps(), me(), { code: appCode(app.secret), device: LAPTOP });
  assert.equal(done.ok, true, JSON.stringify(done));
  later(60_000);
  return { secret: app.secret, uri: app.uri, ...done };
}
const password = (over = {}) => beginSignIn(deps(), { userId: 'u-sky', credentialVersion: 1, remember: true, deviceToken: null, device: PHONE, ...over });
const answer = (token, second, trust = true) => answerSignIn(deps(), { token, second, trust });
const good = (deviceId, credentialVersion = 1) => sessionCredentialIsCurrent(db, { email: 'sky@acme.test', credentialVersion, deviceId });

test('off is as before: the password opens the session, and the session names no device', async () => {
  assert.deepEqual(await password(), { open: true, deviceId: null });
  assert.equal(await good(undefined), true);
  assert.equal((await codesCard(deps(), me())).on, false);
});

test('turning on needs a fresh sign-in and a working code, and nothing changes before that', async () => {
  const old = await startCodeApp(deps(), me(null, new Date(now.getTime() - FRESH_MS - 1000)), null);
  assert.equal(old.code, 'sign_in_again');
  const app = await startCodeApp(deps(), me(), null);
  assert.match(app.uri, /^otpauth:\/\/totp\/Splashz%3Asky%40acme\.test\?secret=[A-Z2-7]{32}&issuer=Splashz$/);
  const [row] = await db.select().from(schema.signInCodes);
  assert.ok(!JSON.stringify(row).includes(app.secret.replaceAll(' ', '')), 'the secret is sealed in the database');
  assert.equal((await confirmCodeApp(deps(), me(), { code: '000000', device: LAPTOP })).code, 'wrong_code');
  assert.equal((await password()).open, true, 'still off');
  later(16 * 60_000);
  assert.equal((await confirmCodeApp(deps(), me(), { code: appCode(app.secret), device: LAPTOP })).code, 'start_again');
});

test('on: sessions from before end, this device goes on, and a new device needs a code', async () => {
  const { device, recoveryCodes, notice } = await on();
  assert.equal(await good(undefined), false, 'a session from before codes');
  assert.equal(await good(device.id), true);
  assert.equal(recoveryCodes.length, 8);
  assert.match(notice.text, /Other devices were signed out/);
  assert.deepEqual(await password({ deviceToken: device.token }), { open: true, deviceId: device.id }, 'the trusted laptop is not asked');
  const phone = await password();
  assert.equal(phone.open, false);
  assert.equal(phone.ways.devices, 1);
  const card = await codesCard(deps(), me(device.id));
  assert.equal(card.waiting[0].name, 'Safari on iPhone', 'the trusted device sees who is at the door');
});

test('the code app, once: a code is not good twice, and not for a second sign-in', async () => {
  const { secret } = await on();
  const code = appCode(secret);
  const first = await password();
  const done = await answer(first.token, { code });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.deepEqual([done.userId, done.email, done.remember], ['u-sky', 'sky@acme.test', true]);
  assert.equal(await good(done.device.id), true);
  assert.equal((await answer(first.token, { code })).code, 'start_again', 'the sign-in is used up');
  const second = await password();
  assert.equal((await answer(second.token, { code })).code, 'wrong_code', 'the code is used up');
  later(30_000);
  assert.equal((await answer(second.token, { code: appCode(secret) })).ok, true);
});

test('a trusted device shows a code, for five minutes and once; a device that is not trusted shows none', async () => {
  const { device } = await on();
  const shown = await showCode(deps(), me(device.id));
  assert.match(shown.code, /^\d{6}$/);
  const phone = await password();
  const inPhone = await answer(phone.token, { code: `${shown.code.slice(0, 3)} ${shown.code.slice(3)}` }, false);
  assert.equal(inPhone.ok, true, JSON.stringify(inPhone));
  assert.equal((await answer((await password()).token, { code: shown.code })).ok, false, 'once');
  assert.equal((await showCode(deps(), me(inPhone.device.id))).code, 'not_trusted');
  assert.equal((await password({ deviceToken: inPhone.device.token })).open, false, 'signed in once is not trusted');
  const late = await showCode(deps(), me(device.id));
  later(SHOWN_CODE_MS + 1000);
  assert.equal((await answer((await password()).token, { code: late.code })).ok, false, 'five minutes');
});

test('the passkey signs one sign-in, and not another; a passkey told lost is not offered', async () => {
  await on();
  const key = softPasskey();
  await db.insert(schema.passkeyCredentials).values({ id: 'pk_1', userId: 'u-sky', credentialId: key.address, publicKey: key.publicKey, suiAddress: key.address, rpId: RP });
  const one = await password();
  assert.equal(one.ways.passkey.publicKey, key.publicKey);
  const asked = await answer(one.token, { passkey: null });
  assert.equal(asked.status, 428);
  assert.match(asked.approval.message, /Sign in to Splashz on Safari on iPhone/);
  const signature = (await key.keypair.signPersonalMessage(new TextEncoder().encode(asked.approval.message))).signature;
  const two = await password();
  assert.equal((await answer(two.token, { passkey: { id: asked.approval.id, signature } })).ok, false, 'signed for another sign-in');
  assert.equal((await answer(one.token, { passkey: { id: asked.approval.id, signature } })).ok, true);
  await db.insert(schema.organizations).values({ id: 'o', name: 'Acme' });
  await db.insert(schema.lostKeyRequests).values({ id: 'lkr_1', orgId: 'o', userId: 'u-sky', reason: 'lost', status: 'checking', oldPublicKey: 'x', createdAt: now, updatedAt: now });
  assert.equal((await password()).ways.passkey, null);
  assert.equal((await answer((await password()).token, { passkey: null })).code, 'no_passkey');
});

test('a recovery code signs in once, and new ones end the old', async () => {
  const { recoveryCodes, secret, device } = await on();
  const done = await answer((await password()).token, { code: recoveryCodes[0].toLowerCase() });
  assert.equal(done.ok, true);
  assert.match(done.notice.text, /recovery code, so 7 are left/);
  assert.equal((await answer((await password()).token, { code: recoveryCodes[0] })).ok, false);
  const fresh = await newRecoveryCodes(deps(), me(device.id), { code: appCode(secret) });
  assert.equal(fresh.recoveryCodes.length, 8);
  assert.equal((await answer((await password()).token, { code: recoveryCodes[1] })).ok, false, 'the old list');
  assert.equal((await answer((await password()).token, { code: fresh.recoveryCodes[1] })).ok, true);
});

test('guessing stops: five tries for one sign-in, ten an hour for the person, sent together or not', async () => {
  const { secret } = await on();
  const one = await password();
  const tries = await Promise.all(Array.from({ length: 8 }, () => answer(one.token, { code: '111111' })));
  assert.equal(tries.filter((t) => t.code === 'wrong_code').length, 5);
  assert.equal((await answer(one.token, { code: appCode(secret) })).code, 'start_again', 'even the right one comes too late');
  const two = await password();
  for (let i = 0; i < 5; i++) await answer(two.token, { code: '222222' });
  assert.equal((await answer((await password()).token, { code: appCode(secret) })).code, 'too_many');
  later(61 * 60_000);
  assert.equal((await answer((await password()).token, { code: appCode(secret) })).ok, true);
});

test('a sign-in waits ten minutes, and ends when the password is changed', async () => {
  const { secret } = await on();
  const slow = await password();
  later(WAITING_MS + 1000);
  assert.equal((await answer(slow.token, { code: appCode(secret) })).code, 'start_again');
  const open = await password();
  await db.update(schema.users).set({ credentialVersion: 2 }).where(eq(schema.users.id, 'u-sky'));
  assert.equal((await answer(open.token, { code: appCode(secret) })).code, 'start_again');
  assert.equal((await answer(null, { code: appCode(secret) })).code, 'start_again');
});

test('a device that is removed is signed out and asked again; not this one, and nobody else’s', async () => {
  const { device, secret } = await on();
  const phone = await answer((await password()).token, { code: appCode(secret) });
  const card = await codesCard(deps(), me(device.id));
  assert.deepEqual(card.devices.map((d) => [d.name, d.here, d.trusted]), [['Chrome on Windows', true, true], ['Safari on iPhone', false, true]]);
  assert.equal((await removeDevice(deps(), me(device.id), device.id)).code, 'this_device');
  assert.equal((await removeDevice(deps(), { ...me(), userId: 'u-mei' }, phone.device.id)).code, 'not_found');
  assert.equal((await removeDevice(deps(), me(device.id), phone.device.id)).ok, true);
  assert.equal(await good(phone.device.id), false);
  assert.equal((await password({ deviceToken: phone.device.token })).open, false);
  assert.equal(await good(device.id), true);
});

test('one person’s device opens nobody else’s account, and trust ends after 90 days without use', async () => {
  const { device } = await on();
  assert.equal(await sessionCredentialIsCurrent(db, { email: 'mei@acme.test', credentialVersion: 1, deviceId: device.id }), true, 'Mei has no codes on');
  await db.insert(schema.signInCodes).values({ userId: 'u-mei', appSecret: 'x', onAt: now, createdAt: now, updatedAt: now });
  assert.equal(await sessionCredentialIsCurrent(db, { email: 'mei@acme.test', credentialVersion: 1, deviceId: device.id }), false);
  assert.equal((await beginSignIn(deps(), { userId: 'u-mei', credentialVersion: 1, remember: false, deviceToken: device.token, device: PHONE })).open, false);
  later(TRUST_MS + 1000);
  assert.equal((await password({ deviceToken: device.token })).open, false);
});

test('off, or another app, takes a code from the app, a recovery code or the passkey: never one a device showed', async () => {
  const { device, secret, recoveryCodes } = await on();
  const shown = await showCode(deps(), me(device.id));
  assert.equal((await turnCodesOff(deps(), me(device.id), { code: shown.code })).code, 'wrong_code');
  assert.equal((await startCodeApp(deps(), me(device.id), null)).code, 'code_needed');
  const next = await startCodeApp(deps(), me(device.id), { code: recoveryCodes[0] });
  assert.equal((await answer((await password()).token, { code: appCode(secret) })).ok, true, 'the old app works until the new one does');
  const moved = await confirmCodeApp(deps(), me(device.id), { code: appCode(next.secret), device: LAPTOP });
  assert.deepEqual([moved.ok, moved.first, moved.recoveryCodes.length, moved.device], [true, false, 0, null]);
  later(60_000);
  assert.equal((await answer((await password()).token, { code: appCode(secret) })).ok, false, 'the old app stopped');
  assert.equal((await turnCodesOff(deps(), me(device.id), { code: appCode(next.secret) })).ok, true);
  assert.equal((await password()).open, true);
  assert.equal(await good(undefined), true);
  await on();
  assert.equal((await password({ deviceToken: device.token })).open, false, 'trust from before does not come back');
});

// ─── Owners (Sky, 28 Dec 2026: "codes a must for owners") ────────────────────

const member = (role) => db.insert(schema.memberships).values({ id: 'm-sky', userId: 'u-sky', orgId: 'org-acme', role });
const session = (over = {}) => sessionCredentialIsCurrent(db, { email: 'sky@acme.test', credentialVersion: 1, ...over }, codesAvailable);

test('an owner without codes gets no session: codes are set up on the way in, and that opens it', async () => {
  await member('admin');
  assert.equal(await session(), false, 'a session from before this rule has ended');
  const begun = await password();
  assert.equal(begun.open, false);
  assert.equal(begun.setUp, true);
  assert.equal((await startAtSignIn(deps(), null)).code, 'start_again', 'nothing without the cookie of that sign-in');
  const app = await startAtSignIn(deps(), begun.token);
  assert.equal(app.ok, true, JSON.stringify(app));
  assert.equal((await confirmAtSignIn(deps(), { token: begun.token, code: '000000' })).code, 'wrong_code');
  assert.equal(await session(), false);
  const done = await confirmAtSignIn(deps(), { token: begun.token, code: appCode(app.secret) });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(done.recoveryCodes.length, 8);
  assert.equal(done.remember, true);
  assert.match(done.notice.subject, /Codes are on/);
  assert.equal(await session({ deviceId: done.device.id }), true);
  assert.equal((await password({ deviceToken: done.device.token })).open, true, 'this device is trusted, and not asked again');
});

test('the set-up at sign-in never replaces codes somebody has, and stops after five wrong tries', async () => {
  await member('admin');
  const first = await password();
  const second = await password();
  const app = await startAtSignIn(deps(), first.token);
  assert.equal((await confirmAtSignIn(deps(), { token: first.token, code: appCode(app.secret) })).ok, true);
  assert.equal((await startAtSignIn(deps(), second.token)).code, 'start_again', 'the password alone cannot move the codes to another phone');
  assert.equal((await confirmAtSignIn(deps(), { token: second.token, code: appCode(app.secret) })).code, 'start_again');
  assert.equal((await startAtSignIn(deps(), first.token)).code, 'start_again', 'a finished sign-in is finished');

  await db.delete(schema.signInCodes);
  const third = await password();
  await startAtSignIn(deps(), third.token);
  const said = [];
  for (let i = 0; i < 6; i++) said.push((await confirmAtSignIn(deps(), { token: third.token, code: '000000' })).code);
  assert.deepEqual(said, [...Array(5).fill('wrong_code'), 'start_again']);
});

test('for everybody else codes stay a choice, until they are made an owner', async () => {
  await member('viewer');
  assert.equal((await password()).open, true);
  assert.equal(await session(), true);
  assert.equal((await codesCard(deps(), me())).must, false);
  await db.update(schema.memberships).set({ role: 'admin' });
  assert.equal(await session(), false, 'signed out at the next request');
  assert.equal((await password()).setUp, true);
});

test('an owner cannot turn codes off, but can move them to another app', async () => {
  await member('admin');
  const { device, recoveryCodes } = await on();
  assert.equal((await codesCard(deps(), me(device.id))).must, true);
  assert.equal((await turnCodesOff(deps(), me(device.id), { code: recoveryCodes[0] })).code, 'owner_codes');
  assert.equal(await session({ deviceId: device.id }), true);
  assert.equal((await startCodeApp(deps(), me(device.id), { code: recoveryCodes[0] })).ok, true, 'and the refused try did not use the recovery code up');
});

test('a site that cannot keep a code app’s secret asks nobody, instead of locking every owner out', async () => {
  await member('admin');
  const was = { key: process.env.KYB_DOCUMENT_KEY, mode: process.env.NODE_ENV };
  try {
    delete process.env.KYB_DOCUMENT_KEY;
    process.env.NODE_ENV = 'production';
    assert.equal((await password()).open, true);
    assert.equal(await session(), true);
  } finally {
    process.env.KYB_DOCUMENT_KEY = was.key;
    if (was.mode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = was.mode;
  }
});

test('last used is kept to the hour, and a sign-in nobody finished is cleared away', async () => {
  const { device } = await on();
  const seen = async () => (await codesCard(deps(), me(device.id))).devices[0].lastSeenAt;
  const first = await seen();
  later(10 * 60_000);
  await seenOnDevice(db, device.id, now);
  assert.equal(await seen(), first, 'not written on every request');
  later(60 * 60_000);
  await seenOnDevice(db, device.id, now);
  assert.equal(await seen(), now.toISOString());
  await password();
  later(2 * 24 * 60 * 60_000);
  await password();
  assert.equal((await db.select().from(schema.signInWaiting)).length, 1);
});

test('the session cookie carries the device, signed', () => {
  const session = createCustomerSessionFromIdentity({ email: 'sky@acme.test', credentialVersion: 1, deviceId: 'dev_1' });
  const token = createCustomerSessionToken(session, 'secret');
  assert.equal(readCustomerSessionToken(token, 'secret').deviceId, 'dev_1');
});

test('devices are named as people know them', () => {
  const name = (ua) => Object.values(deviceName(ua)).join(' / ');
  assert.equal(name('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'), 'Chrome on Windows / computer');
  assert.equal(name('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0'), 'Edge on Windows / computer');
  assert.equal(name('Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1'), 'Safari on iPhone / phone');
  assert.equal(name('Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'), 'Chrome on Android phone / phone');
  assert.equal(name(null), 'A browser / computer');
});
