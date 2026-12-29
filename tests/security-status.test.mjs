import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after, before } from 'node:test';

import { passkeyBackupFrom } from '../lib/auth/passkey-backup.ts';
import { REMIND_AFTER_MS, readReminder, reminderToShow, writeReminder } from '../lib/security/reminder.ts';
import { LATE_AFTER_MS, careLines, lookedAt, nextStep, securityStatus } from '../lib/security/status.ts';
import { readSecurityFacts } from '../lib/server/security-status.ts';
import { attachDb, migratedDb } from './helpers/store-db.mjs';

/**
 * The security radar (Sky, 28 Dec 2026). Two things must hold: it never says something is watched when nobody has
 * looked, and it never counts a step as done when it is not.
 */

const NOW = '2026-12-28T12:00:00.000Z';
const ago = (ms) => new Date(Date.parse(NOW) - ms).toISOString();
const HOUR = 3_600_000;

function facts(over = {}) {
  return {
    owner: true,
    now: NOW,
    watch: { sanctionsAt: ago(HOUR), contractsAt: ago(HOUR), depositsAt: ago(60_000), hasWallet: true, signaturesAt: ago(60_000), unknownSends: 0, openAlerts: 0, lostKeys: 0, codeResets: 0, ...over.watch },
    me: { passkey: { set: true, backup: 'synced' }, signIn: { password: true, google: true, microsoft: false }, codes: true, ...over.me },
    business: { approvers: 2, savedWallets: 1, limitsSet: true, backupKeys: null, ...over.business },
    ...(over.owner === undefined ? {} : { owner: over.owner }),
  };
}
const line = (status, id) => status.watching.find((l) => l.id === id);
const step = (status, id) => status.steps.find((s) => s.id === id);

test('day and night is said only when every check is on', () => {
  const all = securityStatus(facts());
  assert.equal(all.level, 'good');
  assert.match(all.headline, /day and night/);
  for (const watch of [{ sanctionsAt: null }, { contractsAt: null }, { sanctionsAt: ago(LATE_AFTER_MS.sanctions + 1) }, { contractsAt: ago(LATE_AFTER_MS.contracts + 1) }, { openAlerts: 1 }, { signaturesAt: null }, { signaturesAt: ago(LATE_AFTER_MS.signatures + 1) }, { unknownSends: 1 }]) {
    const status = securityStatus(facts({ watch }));
    assert.doesNotMatch(`${status.headline} ${status.detail}`, /day and night|24\/7/i, JSON.stringify(watch));
  }
});

test('a check that never ran is off, one that is overdue is late, and both say so', () => {
  const never = securityStatus(facts({ watch: { sanctionsAt: null, contractsAt: 'not a time' } }));
  assert.equal(line(never, 'lists').state, 'off');
  assert.match(line(never, 'lists').detail, /Not read/);
  assert.equal(line(never, 'contracts').state, 'off');
  const late = securityStatus(facts({ watch: { sanctionsAt: ago(LATE_AFTER_MS.sanctions + 1) } }));
  assert.equal(line(late, 'lists').state, 'late');
  assert.match(line(late, 'lists').detail, /overdue/);
});

test('something the wallet signed that nobody approved here is an alert for everyone; no wallet yet is not', () => {
  const status = securityStatus(facts({ owner: false, watch: { unknownSends: 1, openAlerts: null } }));
  assert.equal(status.level, 'alert');
  assert.equal(line(status, 'signatures').state, 'alert');
  assert.match(line(status, 'signatures').detail, /no record of.*Support/);
  const none = securityStatus(facts({ watch: { hasWallet: false, signaturesAt: null } }));
  assert.equal(line(none, 'signatures').state, 'off');
  assert.match(none.headline, /day and night/);
});

test('an outside check is claimed only with the firm and its report', () => {
  const waiting = careLines(null).find((l) => l.id === 'audit');
  assert.equal(waiting.done, false);
  assert.match(waiting.detail, /Not done yet/);
  const done = careLines({ firm: 'A Firm', report: 'https://example.com/report', on: '1 February 2027' }).find((l) => l.id === 'audit');
  assert.equal(done.done, true);
  assert.match(`${done.title} ${done.detail}`, /A Firm.*example\.com/);
});

test('an open staff alert is an alert, and only an owner is shown the line', () => {
  const status = securityStatus(facts({ watch: { openAlerts: 2 } }));
  assert.equal(status.level, 'alert');
  assert.equal(line(status, 'staff').state, 'alert');
  assert.match(line(status, 'staff').detail, /^2 patterns need/);
  const staff = securityStatus(facts({ owner: false, watch: { openAlerts: null } }));
  assert.equal(line(staff, 'staff'), undefined);
});

test('a key an owner reported lost is an alert for the owners until it is settled, and no line at all the rest of the time', () => {
  assert.equal(line(securityStatus(facts()), 'lost_key'), undefined);
  const status = securityStatus(facts({ watch: { lostKeys: 1 } }));
  assert.equal(status.level, 'alert');
  assert.equal(line(status, 'lost_key').state, 'alert');
  assert.match(line(status, 'lost_key').detail, /stop it if you do not know about it/);
  assert.equal(line(securityStatus(facts({ owner: false, watch: { openAlerts: null, lostKeys: null } })), 'lost_key'), undefined);
});

test('somebody who asked for new sign-in codes is an alert for the owners, who can have it stopped', () => {
  assert.equal(line(securityStatus(facts()), 'lost_codes'), undefined);
  const status = securityStatus(facts({ watch: { codeResets: 1 } }));
  assert.equal(status.level, 'alert');
  assert.match(line(status, 'lost_codes').detail, /^One person in your business says .* write to Support and we stop it/);
});

test('a passkey counts as saved only when the device said it is', () => {
  for (const [passkey, done] of [
    [{ set: true, backup: 'synced' }, true],
    [{ set: true, backup: 'this_device' }, false],
    [{ set: true, backup: null }, false],
    [{ set: false, backup: 'synced' }, false],
  ]) assert.equal(step(securityStatus(facts({ me: { passkey } })), 'passkey_backup').done, done, JSON.stringify(passkey));
});

test('two ways to sign in means two, whichever they are', () => {
  const signIn = (password, google, microsoft) => step(securityStatus(facts({ me: { signIn: { password, google, microsoft } } })), 'sign_in').done;
  assert.equal(signIn(true, false, false), false);
  assert.equal(signIn(false, true, false), false);
  assert.equal(signIn(false, true, true), true);
  assert.equal(signIn(true, false, true), true);
});

test('the steps that change the business are for owners; the backup key waits until this site can add one', () => {
  const staff = securityStatus(facts({ owner: false }));
  assert.deepEqual(staff.steps.map((s) => s.id), ['passkey', 'passkey_backup', 'sign_in', 'codes']);
  assert.equal(step(securityStatus(facts({ me: { codes: null } })), 'codes'), undefined, 'not offered where the site cannot keep a code app');
  assert.equal(step(securityStatus(facts({ me: { codes: false } })), 'codes').done, false);
  assert.equal(step(securityStatus(facts()), 'backup_key'), undefined);
  assert.equal(step(securityStatus(facts({ business: { backupKeys: 0 } })), 'backup_key').done, false);
  assert.match(step(securityStatus(facts({ business: { backupKeys: 0 } })), 'backup_key').why, /cannot pay anyone/);
});

test('the first step left is the one shown, and done and total agree with the list', () => {
  const status = securityStatus(facts({ me: { passkey: { set: false, backup: null } }, business: { savedWallets: 0 } }));
  assert.equal(nextStep(status).id, 'passkey');
  assert.equal(status.total, status.steps.length);
  assert.equal(status.done, status.steps.filter((s) => s.done).length);
  assert.equal(nextStep(securityStatus(facts())), null);
});

test('every step leads to a place that exists', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const security = ['app/dashboard/settings/security/page.tsx', 'components/auth/PasskeyEnrolment.tsx', 'components/security/WaysToSignIn.tsx', 'components/security/TrustedDevices.tsx'].map(read).join('\n');
  const status = securityStatus(facts());
  for (const s of status.steps) {
    const [path, id] = s.href.split('#');
    if (path === '/dashboard/settings/security') assert.match(security, new RegExp(`id="${id}"`), s.href);
    if (path === '/dashboard/settings') assert.match(read('components/settings/SettingsPage.tsx'), new RegExp(`['"]${id}['"]`), s.href);
    if (path === '/dashboard/wallet') assert.match(read('components/wallet/SavedWallets.tsx'), new RegExp(`id="${id}"`), s.href);
  }
});

test('post-quantum is said as something the wallet can take, never as something it has', () => {
  const { quantum } = securityStatus(facts());
  assert.match(quantum.title, /^Ready for/);
  assert.doesNotMatch(`${quantum.title} ${quantum.detail}`, /quantum[- ](proof|safe|secure)|unbreakable|protected from quantum/i);
});

test('the words follow the copy rules', () => {
  for (const over of [{}, { watch: { sanctionsAt: null, contractsAt: null, depositsAt: null, hasWallet: false, openAlerts: 3 } }, { business: { backupKeys: 0, approvers: 1 } }]) {
    const text = JSON.stringify(securityStatus(facts(over)));
    assert.doesNotMatch(text, /[\u2013\u2014]/);
    assert.doesNotMatch(text, /on-chain|licensed|attestation|non-custodial|2 of 3|guarantee|100%/i);
  }
});

test('the time last looked at is plain, and never in the future', () => {
  const now = Date.parse(NOW);
  assert.equal(lookedAt(ago(10_000), now), 'just now');
  assert.match(lookedAt(ago(5 * 60_000), now), /^5 minutes ago$/);
  assert.match(lookedAt(ago(3 * HOUR), now), /^3 hours ago$/);
  assert.equal(lookedAt(ago(-HOUR), now), 'just now');
});

/* ── What the device says about the passkey ───────────────────────────── */

test('the backup flag is read from its own bit, and too little data says nothing', () => {
  const data = (flags, length = 37) => {
    const bytes = new Uint8Array(length);
    if (length > 32) bytes[32] = flags;
    return bytes;
  };
  assert.equal(passkeyBackupFrom(data(0x1d)), 'synced');
  assert.equal(passkeyBackupFrom(data(0x1d).buffer), 'synced');
  assert.equal(passkeyBackupFrom(data(0x0d)), 'this_device'); // may be copied, has not been
  assert.equal(passkeyBackupFrom(data(0x05)), 'this_device');
  assert.equal(passkeyBackupFrom(data(0, 36)), null);
  assert.equal(passkeyBackupFrom(null), null);
  assert.equal(passkeyBackupFrom(undefined), null);
});

/* ── Zeke's reminder ──────────────────────────────────────────────────── */

test('the reminder stays away for three days, and off the pages where money is being paid', () => {
  const status = securityStatus(facts({ me: { passkey: { set: false, backup: null } } }));
  const now = Date.parse(NOW);
  const show = (over = {}) => reminderToShow({ status, path: '/dashboard', quietUntil: 0, now, ...over });
  assert.equal(show().id, 'passkey');
  assert.equal(show({ quietUntil: now + 1 }), null);
  assert.equal(show({ quietUntil: now }).id, 'passkey');
  assert.equal(show({ status: null }), null);
  assert.equal(show({ status: securityStatus(facts()) }), null);
  assert.equal(show({ path: '/dashboard/wallet' }).id, 'passkey');
  for (const path of ['/dashboard/transfer', '/queue', '/queue/abc', '/dashboard/settings/security', '/dashboard/setup', '/dashboard/history', null]) assert.equal(show({ path }), null, path);
  assert.equal(REMIND_AFTER_MS, 3 * 24 * HOUR);
});

test('a browser that keeps nothing still works', () => {
  const kept = new Map();
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  assert.equal(readReminder(store), 0);
  writeReminder(store, 42);
  assert.equal(readReminder(store), 42);
  const closed = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(readReminder(closed), 0);
  assert.doesNotThrow(() => writeReminder(closed, 1));
});

/* ── The facts, from a real database ──────────────────────────────────── */

let client; let db; let detach;
before(async () => {
  ({ client, db } = await migratedDb());
  detach = attachDb(db);
  await client.exec(`
    INSERT INTO users (id, email, name, password_hash) VALUES ('u1', 'owner@acme.test', 'Aina', 'x'), ('u2', 'staff@acme.test', 'Ben', NULL), ('u9', 'owner@northwind.test', 'Cho', 'x');
    INSERT INTO memberships (id, user_id, org_id, role) VALUES ('m1', 'u1', 'acme', 'admin'), ('m2', 'u2', 'acme', 'maker'), ('m9', 'u9', 'northwind', 'admin');
  `);
});
after(async () => {
  if (typeof detach === 'function') await detach();
  await client?.close();
});

const read = (over = {}) => readSecurityFacts(db, { orgId: 'acme', userId: 'u1', owner: true, rpId: 'splash.test', now: new Date(NOW), ...over });

test('an empty site: nothing was looked at, and nothing is claimed', async () => {
  const f = await read();
  assert.deepEqual(f.watch, { sanctionsAt: null, contractsAt: null, depositsAt: null, hasWallet: false, signaturesAt: null, unknownSends: 0, openAlerts: 0, lostKeys: 0, codeResets: 0 });
  assert.deepEqual(f.me, { passkey: { set: false, backup: null }, signIn: { password: true, google: false, microsoft: false }, codes: false });
  assert.deepEqual(f.business, { approvers: 1, savedWallets: 0, limitsSet: false, backupKeys: null });
});

test('the passkey must be this person’s, for this site, and not removed', async () => {
  await client.exec(`
    INSERT INTO passkey_credentials (id, user_id, credential_id, public_key, sui_address, rp_id, backup, backup_seen_at, revoked_at) VALUES
      ('p1', 'u1', 'c1', 'k1', '0x1', 'other.test', 'synced', now(), NULL),
      ('p2', 'u1', 'c2', 'k2', '0x2', 'splash.test', 'synced', now(), now()),
      ('p3', 'u9', 'c3', 'k3', '0x3', 'splash.test', 'synced', now(), NULL);
  `);
  assert.deepEqual((await read()).me.passkey, { set: false, backup: null });
  await client.exec(`INSERT INTO passkey_credentials (id, user_id, credential_id, public_key, sui_address, rp_id, backup, backup_seen_at) VALUES ('p4', 'u1', 'c4', 'k4', '0x4', 'splash.test', 'this_device', now())`);
  assert.deepEqual((await read()).me.passkey, { set: true, backup: 'this_device' });
});

test('one business is never shown another’s, and staff are not told how many alerts there are', async () => {
  await client.exec(`UPDATE organizations SET sui_business_account_id = '0xabc' WHERE id = 'northwind'; UPDATE memberships SET role = 'checker' WHERE user_id = 'u2';`);
  const acme = await read();
  assert.equal(acme.watch.hasWallet, false);
  assert.equal(acme.business.approvers, 2);
  assert.equal((await read({ orgId: 'northwind', userId: 'u9' })).business.approvers, 1);
  assert.equal((await read({ userId: 'u2', owner: false })).watch.openAlerts, null);
  assert.equal((await read({ userId: 'u2', owner: false })).watch.lostKeys, null);
  // The step for a backup key is offered only where the contract can take one.
  assert.equal((await read()).business.backupKeys, null);
  assert.equal((await read({ backupKeys: true })).business.backupKeys, 0);
  assert.deepEqual((await read({ userId: 'u2', owner: false })).me.signIn, { password: false, google: false, microsoft: false });
});
