/**
 * An owner loses the key they sign with (Sky, 28 Dec 2026): they say why, Splashz
 * staff make sure who is asking, another owner or the backup key says yes, and
 * there are 30 minutes to make a new one. The keys that are left change the wallet.
 *
 * What must hold:
 *   nobody gets past a gate        staff alone, an owner alone, the asker alone
 *   the lost key is off            from the first minute, and for good once replaced
 *   a yes is good once, 30 minutes and for this person's request only
 *   anyone who signs can stop it   and a stolen key cannot take it back
 *   no money moves in it           and what was in the old wallet follows by its own keys
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { and, eq } from 'drizzle-orm';

import { findCredential } from '../lib/auth/passkey.ts';
import * as schema from '../lib/db/schema.ts';
import { approveLostKey, cancelLostKey, decideLostKeyForStaff, listLostKeysForStaff, lostKeyPage, openKeyChange, reportLostKey, saveNewKey } from '../lib/server/lost-key.ts';
import { walletSignsWithOther } from '../lib/server/wallet-passkey.ts';
import { requestWalletPayment } from '../lib/server/business-wallet.ts';
import { declineSigningRequest } from '../lib/server/wallet-signing.ts';
import { keysWorld } from './fixtures/keys-world.mjs';

const STAFF = { email: 'Ana@splashz.test', role: 'compliance' };
const ME = { orgId: 'acme', userId: 'u-founder' };
const TWO = { orgId: 'acme', userId: 'u-two' };
const SAW = 'They held their identity card next to their face and read out the code.';
const raw = (key) => key.publicKey;

const report = (w, reason = 'lost', who = ME) => reportLostKey(w.deps, { ...who, reason, note: 'Left it in a taxi.' });
const staffYes = (w, id, over = {}) =>
  decideLostKeyForStaff({ db: w.db, now: w.deps.now, tellOwners: async (orgId, m) => void w.sent.owners.push({ orgId, ...m }) }, { id, staff: STAFF, action: 'approve', method: 'video_call', reason: SAW, ...over });
const newKey = async (w, id, who = ME) => {
  const key = w.softPasskey();
  const out = await w.signed(key, (answer) => saveNewKey(w.deps, { ...who, id, publicKey: raw(key), backup: 'synced', answer }));
  return { key, out };
};
const row = async (w, id) => (await w.db.select().from(schema.lostKeyRequests).where(eq(schema.lostKeyRequests.id, id)))[0];
/** Two owners and a backup key: opened, reported, checked. */
async function checked({ reason } = {}) {
  const w = await keysWorld({ owners: ['founder', 'two'] });
  const backup = await w.makeKey('holder');
  assert.equal((await w.createWallet()).ok, true);
  const { id } = await report(w, reason);
  assert.equal((await staffYes(w, id)).status, 'approving');
  return { w, backup, id };
}
const payTo = (recipient, n = 7) => {
  const bytes = (x) => new Uint8Array(32).fill(x);
  const soon = BigInt(new Date('2026-12-28T08:05:00Z').getTime());
  return { paymentRef: bytes(n), recipient, beneficiaryRef: new Uint8Array(), amountMinor: 250_000_000n, targetCurrency: 'USDC', fxRateUsdLocal: 1_000_000n, commitment: bytes(1), kind: 1, railCommitment: bytes(2), expiresAtMs: soon + 3_600_000n, maxFeeMinor: 250_000n, settleByMs: soon, contentHash: bytes(3), walrusBlobId: new TextEncoder().encode('blob-1') };
};

test('two owners: one loses the key, the other says yes, and the new key signs in the new wallet', async () => {
  const { w, id } = await checked();
  const yes = await w.signed(w.keys.two, (answer) => approveLostKey(w.deps, { ...TWO, id, answer }));
  assert.equal(yes.readyUntil, '2026-12-28T08:30:00.000Z');
  const { key, out } = await newKey(w, id);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.problem, null);
  assert.equal((await w.enrolled('u-founder')).publicKey, raw(key), 'the new key is this person’s passkey now');

  // The change is signed by the keys that are left: the other owner and the backup key.
  assert.equal(out.request.purpose, 'rotate_wallet');
  assert.ok(out.request.signers.some((s) => s.kind === 'replaced'), 'the lost key is shown as replaced');
  assert.equal(out.request.signers.some((s) => s.userId === 'u-founder'), false, 'and nobody is asked to sign with it');
  assert.equal((await w.signAs('u-two', w.keys.two, out.request, 'u-two')).ok, true);
});

test('two owners and the backup key finish the whole change, the owners are told, and the money is asked to follow', async () => {
  const { w, id, backup } = await checked();
  const before = (await w.current()).account.wallet;
  await w.signed(w.keys.two, (answer) => approveLostKey(w.deps, { ...TWO, id, answer }));
  const { key, out } = await newKey(w, id);
  assert.equal((await w.signAs('u-two', w.keys.two, out.request, 'u-two')).request.status, 'collecting');
  const rotated = await w.signAs(backup.id, backup, out.request, 'u-two');
  assert.equal(rotated.request.status, 'executed', JSON.stringify(rotated));

  const confirm = await w.waitingFor('u-founder');
  assert.equal(confirm.purpose, 'confirm_wallet_rotation');
  // The lost key cannot sign it: that wallet does not know it.
  assert.equal((await w.signAs('u-founder', w.keys.founder, confirm)).code, 'bad_signature');
  await w.signAs('u-founder', key, confirm);
  const done = await w.signAs('u-two', w.keys.two, confirm, 'u-two');
  assert.equal(done.request.status, 'executed', JSON.stringify(done));

  const now = await w.current();
  assert.notEqual(now.account.wallet, before, 'the wallet has a new address');
  assert.equal(w.model.state.owners.has(w.keys.founder.address), false, 'the lost key is off the account');
  assert.equal(w.model.state.owners.has(key.address), true);
  assert.deepEqual([...w.model.state.backups], [backup.address], 'the backup key stays');
  assert.equal((await row(w, id)).status, 'done');
  assert.match(w.sent.owners.at(-1).subject, /has a new key/);
  const page = await lostKeyPage(w.deps, ME);
  assert.deepEqual([page.requests, page.last.status], [[], 'done']);
});

test('one owner alone: the spare and the backup key together put the new key in', async () => {
  const w = await keysWorld();
  const spare = await w.makeKey('spare');
  const backup = await w.makeKey('holder');
  assert.equal((await w.createWallet()).ok, true);
  const start = await lostKeyPage(w.deps, ME);
  assert.equal(start.you, 'replaceable');
  assert.match(start.email, /^[^@\s]+@[^@\s]+$/, 'the new key is named with the reader’s email');
  const { id } = await report(w);
  await staffYes(w, id);
  const yes = await w.signed(backup, (answer) => approveLostKey(w.deps, { ...ME, id, answer, backupKeyId: backup.id }));
  assert.equal(yes.ok, true, JSON.stringify(yes));
  assert.equal((await row(w, id)).approvedBy, backup.id);
  const { key, out } = await newKey(w, id);
  assert.deepEqual([out.request.threshold, out.request.signedWeight], [2, 0], 'two keys sign it');
  await w.signAs(backup.id, backup, out.request);
  assert.equal((await w.signAs(spare.id, spare, out.request)).request.status, 'executed');
  const confirm = await w.waitingFor('u-founder');
  assert.equal((await w.signAs('u-founder', key, confirm)).request.status, 'executed');
  assert.equal((await row(w, id)).status, 'done');
});

test('one owner with only a backup key is told the truth: it cannot be replaced', async () => {
  const w = await keysWorld();
  await w.makeKey('holder');
  assert.equal((await w.createWallet()).ok, true);
  assert.equal((await lostKeyPage(w.deps, ME)).you, 'not_replaceable');
  assert.equal((await report(w)).code, 'cannot_replace');
});

test('no gate can be skipped: staff first, then somebody else’s yes, then the new key', async () => {
  const w = await keysWorld({ owners: ['founder', 'two'] });
  const backup = await w.makeKey('holder');
  assert.equal((await w.createWallet()).ok, true);
  const { id } = await report(w);
  const k = w.softPasskey();
  const save = (who = ME) => saveNewKey(w.deps, { ...who, id, publicKey: raw(k), backup: null, answer: null });

  // Before staff looked.
  assert.equal((await approveLostKey(w.deps, { ...TWO, id, answer: null })).code, 'not_waiting');
  assert.equal((await approveLostKey(w.deps, { ...ME, id, answer: null, backupKeyId: backup.id })).code, 'not_waiting');
  assert.equal((await save()).code, 'not_ready');
  assert.equal((await openKeyChange(w.deps, { ...ME, id })).code, 'not_changing');
  // Staff: the right role, a way they checked, and their words.
  assert.equal((await staffYes(w, id, { staff: { ...STAFF, role: 'SUPPORT' } })).code, 'role_not_allowed');
  assert.equal((await listLostKeysForStaff(w.db, { ...STAFF, role: 'SUPPORT' })).code, 'role_not_allowed');
  assert.equal((await staffYes(w, id, { method: 'email' })).code, 'method');
  assert.equal((await staffYes(w, id, { reason: 'ok' })).code, 'bad_reason');
  assert.equal((await staffYes(w, id)).ok, true);
  assert.equal((await staffYes(w, id)).code, 'already_decided');
  // Before anyone said yes.
  assert.equal((await save()).code, 'not_ready');
  assert.equal((await approveLostKey(w.deps, { ...ME, id, answer: null })).code, 'not_yourself');
  assert.equal((await approveLostKey(w.deps, { orgId: 'acme', userId: 'u-three', id, answer: null })).code, 'not_a_signer');
  assert.equal((await approveLostKey(w.deps, { orgId: 'northwind', userId: 'u-north', id, answer: null })).code, 'not_found');
  assert.equal((await approveLostKey(w.deps, { ...ME, id, answer: null, backupKeyId: 'bk_nope' })).code, 'not_the_backup');
  // A signature by the wrong key is no yes.
  const wrong = await w.signed(w.softPasskey(), (answer) => approveLostKey(w.deps, { ...ME, id, answer, backupKeyId: backup.id }));
  assert.equal(wrong.code, 'wrong_key');
  assert.equal((await row(w, id)).status, 'approving');
  // Only the person who asked makes the new key.
  await w.signed(w.keys.two, (answer) => approveLostKey(w.deps, { ...TWO, id, answer }));
  assert.equal((await save(TWO)).code, 'not_found');
});

test('a yes is good for 30 minutes and once: after that somebody has to say it again', async () => {
  const { w, id, backup } = await checked();
  const asked = await approveLostKey(w.deps, { ...ME, id, answer: null, backupKeyId: backup.id });
  const first = { id: asked.approval.id, signature: (await backup.keypair.signPersonalMessage(new TextEncoder().encode(asked.approval.message))).signature };
  assert.equal((await approveLostKey(w.deps, { ...ME, id, answer: first, backupKeyId: backup.id })).ok, true);
  assert.equal((await approveLostKey(w.deps, { ...ME, id, answer: first, backupKeyId: backup.id })).code, 'not_waiting');
  w.at(30 * 60_000);
  const late = w.softPasskey();
  const refused = await saveNewKey(w.deps, { ...ME, id, publicKey: raw(late), backup: null, answer: null });
  assert.equal(refused.code, 'not_ready');
  assert.match(refused.error, /30 minutes are over/);
  assert.equal((await lostKeyPage(w.deps, ME)).requests[0].status, 'approving');
  assert.equal((await approveLostKey(w.deps, { ...ME, id, answer: first, backupKeyId: backup.id })).ok, false, 'the old yes does not count again');
  assert.equal((await w.signed(backup, (answer) => approveLostKey(w.deps, { ...ME, id, answer, backupKeyId: backup.id }))).ok, true);
  assert.equal((await newKey(w, id)).out.ok, true);
});

test('from the moment it is reported the lost key signs nothing, and it never comes back once replaced', async () => {
  const w = await keysWorld({ owners: ['founder', 'two'] });
  await w.makeKey('holder');
  assert.equal((await w.createWallet()).ok, true);
  const { members } = await w.current();
  await w.saveRecipient(w.keys.north.address);
  await w.screenClear(w.keys.north.address);
  const pay = await requestWalletPayment(w.ctx, { orgId: 'acme', requestedBy: 'u-two', wallet: members, payment: payTo(w.keys.north.address) });
  assert.equal(pay.ok, true, JSON.stringify(pay));
  const { id } = await report(w);
  const off = async (when) => assert.equal((await w.signAs('u-founder', w.keys.founder, pay.request)).code, 'key_reported_lost', when);
  await off('while staff check');
  await staffYes(w, id);
  await off('while a yes is waited for');
  await w.signed(w.keys.two, (answer) => approveLostKey(w.deps, { ...TWO, id, answer }));
  await off('while the new key is made');
  await newKey(w, id);
  await off('while the wallet is changed: it is still a member of the old one');
  await w.db.update(schema.lostKeyRequests).set({ status: 'done' }).where(eq(schema.lostKeyRequests.id, id));
  await off('and after');
});

test('the lost key takes the request back, and then it signs again', async () => {
  const { w, id } = await checked();
  const back = await w.signed(w.keys.founder, (answer) => cancelLostKey(w.deps, { ...ME, id, answer }));
  assert.equal(back.ok, true, JSON.stringify(back));
  assert.match(w.sent.owners.at(-1).subject, /found their key/);
  assert.equal((await lostKeyPage(w.deps, ME)).last.status, 'cancelled');
  assert.equal((await report(w)).ok, true, 'and it can be reported again another day');
});

test('a stolen key cannot take the request back; another owner can, or staff', async () => {
  const { w, id } = await checked({ reason: 'stolen' });
  assert.equal((await cancelLostKey(w.deps, { ...ME, id, answer: null })).code, 'stolen');
  assert.equal((await cancelLostKey(w.deps, { orgId: 'acme', userId: 'u-three', id, answer: null })).code, 'not_a_signer');
  const wrong = await w.signed(w.keys.founder, (answer) => cancelLostKey(w.deps, { ...TWO, id, answer }));
  assert.equal(wrong.ok, false, 'the stolen key cannot sign as the other owner either');
  assert.equal((await w.signed(w.keys.two, (answer) => cancelLostKey(w.deps, { ...TWO, id, answer }))).ok, true);
  const again = await report(w, 'stolen');
  await staffYes(w, again.id);
  await w.signed(w.keys.two, (answer) => approveLostKey(w.deps, { ...TWO, id: again.id, answer }));
  assert.equal((await staffYes(w, again.id, { action: 'refuse', method: null })).status, 'refused', 'staff may close it until the new key is made');
  assert.match(w.sent.owners.at(-1).subject, /was closed/);
});

test('a key change the other owner declines can be opened again or stopped for good, and the old key then signs again', async () => {
  const { w, id } = await checked();
  await w.signed(w.keys.two, (answer) => approveLostKey(w.deps, { ...TWO, id, answer }));
  const { key, out } = await newKey(w, id);
  assert.equal((await cancelLostKey(w.deps, { ...TWO, id, answer: null })).code, 'changing', 'the open change is declined first');
  assert.equal((await cancelLostKey(w.deps, { ...ME, id, answer: null })).code, 'changing');
  assert.deepEqual(await openKeyChange(w.deps, { ...ME, id }), { ok: true, request: null }, 'asked twice: the open one stays');
  assert.deepEqual(await declineSigningRequest(w.signing, { ...TWO, id: out.request.id }), { ok: true, closed: true });
  const again = await openKeyChange(w.deps, { ...ME, id });
  assert.equal(again.request.purpose, 'rotate_wallet', JSON.stringify(again));
  await declineSigningRequest(w.signing, { ...TWO, id: again.request.id });
  assert.equal((await w.signed(w.keys.two, (answer) => cancelLostKey(w.deps, { ...TWO, id, answer }))).ok, true);
  assert.equal((await row(w, id)).status, 'cancelled');
  // The passkey saved here is the one the wallet holds again, so the owner can approve and sign; the new one counts for nothing.
  const saved = () => findCredential(w.db, { userId: 'u-founder', rpId: w.deps.rpId });
  assert.equal((await saved()).publicKey, raw(w.keys.founder));
  const theirs = await report(w, 'lost', TWO);
  await staffYes(w, theirs.id);
  assert.equal((await w.signed(key, (answer) => approveLostKey(w.deps, { ...ME, id: theirs.id, answer }))).ok, false, 'the key that was stopped');
  assert.equal((await w.signed(w.keys.founder, (answer) => approveLostKey(w.deps, { ...ME, id: theirs.id, answer }))).ok, true, 'the key in the wallet');
});

test('the new key has to be new: not the lost one, not the backup key, not somebody else’s', async () => {
  const { w, id, backup } = await checked();
  await w.signed(w.keys.two, (answer) => approveLostKey(w.deps, { ...TWO, id, answer }));
  const save = (publicKey) => saveNewKey(w.deps, { ...ME, id, publicKey, backup: null, answer: null });
  assert.equal((await save(raw(w.keys.founder))).code, 'same_key');
  assert.equal((await save(raw(backup))).code, 'key_in_use');
  assert.equal((await save(raw(w.keys.two))).code, 'key_in_use');
  assert.equal((await save('not a key')).code, 'bad_key');
});

test('a passkey that signs for a wallet is not swapped on the Security page, and the same one can be restored', async () => {
  const w = await keysWorld({ owners: ['founder', 'two'] });
  assert.equal(await walletSignsWithOther(w.db, 'u-founder', raw(w.softPasskey())), false, 'before there is a wallet it is theirs to change');
  assert.equal((await w.createWallet()).ok, true);
  assert.equal(await walletSignsWithOther(w.db, 'u-founder', raw(w.softPasskey())), true);
  assert.equal(await walletSignsWithOther(w.db, 'u-founder', null), true, 'nor removed');
  assert.equal(await walletSignsWithOther(w.db, 'u-founder', raw(w.keys.founder)), false);
  assert.equal(await walletSignsWithOther(w.db, 'u-north', raw(w.softPasskey())), false);
});

test('every step is on the record, by name, and staff see what they need', async () => {
  const { w, id } = await checked();
  const list = await listLostKeysForStaff(w.db, STAFF, w.deps.now());
  assert.equal(list.open.length, 1);
  assert.deepEqual([list.open[0].org.name, list.open[0].why, list.open[0].holder.name, list.open[0].otherOwners.length], ['Acme Trading', 'I lost my phone or laptop', 'Nurul Hakim', 1]);
  await w.signed(w.keys.two, (answer) => approveLostKey(w.deps, { ...TWO, id, answer }));
  await newKey(w, id);
  const trail = await w.db.select({ action: schema.walletAuthorityEvents.action, actor: schema.walletAuthorityEvents.actorUserId }).from(schema.walletAuthorityEvents).where(and(eq(schema.walletAuthorityEvents.orgId, 'acme'), eq(schema.walletAuthorityEvents.ref, id)));
  assert.deepEqual(trail.map((t) => [t.action, t.actor]).sort(), [
    ['lost_key_approved', 'u-two'],
    ['lost_key_checked', 'operator:ana@splashz.test'],
    ['lost_key_new_key', 'u-founder'],
    ['lost_key_reported', 'u-founder'],
  ]);
  assert.match(w.sent.staff[0].text, /Acme Trading/);
});
