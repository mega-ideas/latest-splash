/**
 * The third key (Sky, 28 Dec 2026): every business wallet can hold a backup key
 * somebody else keeps, and a sole owner a spare. What is proved here, against the
 * contract's own rules (tests/fixtures/wallet-world.mjs):
 *
 *   the owners pay without it      one owner alone, two owners together
 *   it never moves money           not alone, not with an owner, not asked for
 *   it never signs alone           whatever is asked for, the builder refuses it
 *   a wallet with no backup key    is built exactly as before
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { eq } from 'drizzle-orm';

import * as schema from '../lib/db/schema.ts';
import { buildBusinessMultisig } from '../lib/wallet/business-multisig.ts';
import { backupRuleBroken, canReplace, ownersAsked, planKeys, signatureCount } from '../lib/wallet/key-plan.ts';
import { checkBackupKey, listBackupKeys, makeBackupKey } from '../lib/server/backup-keys.ts';
import { requestWalletPayment, startWalletRotation, walletMembersFor } from '../lib/server/business-wallet.ts';
import { submitPartialSignature } from '../lib/server/wallet-signing.ts';
import { keysWorld } from './fixtures/keys-world.mjs';

const holder = { id: 'bk_h', kind: 'holder', ownerUserId: 'a', publicKey: 'h' };
const spare = { id: 'bk_s', kind: 'spare', ownerUserId: 'a', publicKey: 's' };
const members = (plan, ownerIds) => [...ownerIds.map((userId) => ({ userId, weight: plan.ownerWeight })), ...plan.backups.map((b) => ({ userId: b.id, weight: 1 }))];

test('the keys of a wallet: the owners never need a backup key, and no backup key is enough by itself, for every size of business', () => {
  const people = Array.from({ length: 8 }, (_, i) => `u${i}`);
  for (let n = 1; n <= people.length; n += 1) {
    const ownerIds = people.slice(0, n);
    for (let asked = 1; asked <= n; asked += 1) {
      for (const backups of [[], [holder], [holder, { ...spare, ownerUserId: 'u0' }]]) {
        const plan = planKeys({ ownerIds, asked, backups });
        const all = members(plan, ownerIds);
        assert.equal(backupRuleBroken(all, plan.threshold), null, `${n} owners, ${asked} sign, ${backups.length} backup keys`);
        assert.equal(ownersAsked(all, plan.threshold), asked, 'the wallet still says how many owners sign');
        assert.equal(plan.backups.some((b) => b.kind === 'spare'), n === 1 && backups.length === 2, 'a spare goes in for a sole owner only');
        // Two backup keys never reach the limit without an owner, unless one of the two is the owner's own spare.
        const byOthers = plan.backups.filter((b) => b.kind === 'holder').length;
        assert.ok(byOthers < plan.threshold, 'what other people keep is never enough');
      }
    }
  }
});

test('who can get back in: one owner needs a spare and a backup key, two owners need one backup key, and without them a lost key stays lost', () => {
  const can = (ownerIds, backups, asked) => {
    const plan = planKeys({ ownerIds, asked, backups });
    return canReplace(members(plan, ownerIds), plan.threshold, ownerIds[0]);
  };
  assert.equal(can(['a'], []), false);
  assert.equal(can(['a'], [holder]), false, 'the lawyer’s key alone can never do it: that is the rule that keeps your money yours');
  assert.equal(can(['a'], [holder, spare]), true);
  assert.equal(can(['a', 'b'], []), false);
  assert.equal(can(['a', 'b'], [holder]), true);
  assert.equal(can(['a', 'b', 'c'], []), true);
  assert.equal(can(['a', 'b'], [holder], 1), true);
});

test('signatures are counted in people: one owner whose key counts twice is one signature of one', () => {
  const s = (userId, weight, signed) => ({ userId, weight, signed });
  assert.deepEqual(signatureCount([s('a', 2, false), s('bk_1', 1, false), s('bk_2', 1, false)], 2), { needed: 1, signed: 0 });
  assert.deepEqual(signatureCount([s('a', 2, true), s('bk_1', 1, false), s('bk_2', 1, false)], 2), { needed: 1, signed: 1 });
  assert.deepEqual(signatureCount([s('a', 1, true), s('b', 1, false), s('bk_1', 1, false)], 2), { needed: 2, signed: 1 });
  // A lost key replaced by a spare and a backup key: two keys sign.
  assert.deepEqual(signatureCount([s('old_a', 2, false), s('bk_1', 1, true), s('bk_2', 1, false)], 2), { needed: 2, signed: 1 });
  assert.deepEqual(signatureCount([s('a', 1, false), s('b', 1, false), s('c', 1, false)], 2), { needed: 2, signed: 0 });
});

test('the builder refuses a backup key that could sign alone, and owners who could not sign without one', async () => {
  const w = await keysWorld({ owners: ['founder', 'two'] });
  const owner = (i) => ({ userId: ['u-founder', 'u-two'][i], publicKey: w.owners[i].publicKey });
  const backup = { userId: 'bk_x', publicKey: w.softPasskey().publicKey };
  assert.throws(() => buildBusinessMultisig({ members: [owner(0), owner(1), { ...backup, weight: 2 }], threshold: 2 }), (e) => e.code === 'backup_signs_alone');
  assert.throws(() => buildBusinessMultisig({ members: [owner(0), { ...backup, weight: 1 }], threshold: 2 }), (e) => e.code === 'owners_need_backup');
  const ok = buildBusinessMultisig({ members: [owner(0), owner(1), { ...backup, weight: 1 }], threshold: 2 });
  assert.equal(ok.singleSigner, false);
});

test('one owner opens a wallet with a spare and a backup key; they still pay alone, and are told 1 of 1', async () => {
  const w = await keysWorld();
  const spareKey = await w.makeKey('spare');
  const backupKey = await w.makeKey('holder');
  const created = await w.createWallet();
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.deepEqual([...w.model.state.backups].sort(), [spareKey.address, backupKey.address].sort(), 'both are named on the account by the owner’s own signature');
  const { members: m } = await w.current();
  assert.deepEqual(m.members.map((x) => [x.userId.startsWith('bk_'), x.weight]).sort(), [[false, 2], [true, 1], [true, 1]].sort());

  await w.saveRecipient(w.keys.north.address);
  await w.screenClear(w.keys.north.address);
  const pay = await requestWalletPayment(w.ctx, { orgId: 'acme', requestedBy: 'u-founder', wallet: m, payment: payment(w.keys.north.address) });
  assert.equal(pay.ok, true, JSON.stringify(pay));
  assert.deepEqual([pay.request.threshold, pay.request.signedWeight], [1, 0]);
  assert.deepEqual(pay.request.signers.map((s) => s.userId), ['u-founder'], 'a payment never shows a backup key');
  assert.deepEqual(w.notices.at(-1).userIds, ['u-founder'], 'and never asks for one');

  for (const key of [spareKey, backupKey]) {
    const tried = await w.signAs(key.id, key, pay.request);
    assert.equal(tried.code, 'key_not_for_this', 'a backup key is refused on a payment, and its signature is not kept');
  }
  const paid = await w.signAs('u-founder', w.keys.founder, pay.request);
  assert.equal(paid.request.status, 'executed', JSON.stringify(paid));
  assert.deepEqual([paid.request.threshold, paid.request.signedWeight], [1, 1]);
});

test('two owners and a backup key: both owners sign a payment, one owner and the backup key cannot', async () => {
  const w = await keysWorld({ owners: ['founder', 'two'] });
  const backupKey = await w.makeKey('holder');
  assert.equal((await w.createWallet()).ok, true);
  const { members: m } = await w.current();
  await w.saveRecipient(w.keys.north.address);
  await w.screenClear(w.keys.north.address);
  const pay = await requestWalletPayment(w.ctx, { orgId: 'acme', requestedBy: 'u-founder', wallet: m, payment: payment(w.keys.north.address) });
  assert.equal(pay.request.threshold, 2);
  assert.equal((await w.signAs('u-founder', w.keys.founder, pay.request)).request.status, 'collecting');
  assert.equal((await w.signAs(backupKey.id, backupKey, pay.request)).code, 'key_not_for_this');
  assert.equal((await w.signAs('u-two', w.keys.two, pay.request, 'u-two')).request.status, 'executed');
});

test('if the owners left cannot sign a payment, it closes, though a backup key is there', async () => {
  const { declineSigningRequest } = await import('../lib/server/wallet-signing.ts');
  const w = await keysWorld({ owners: ['founder', 'two'] });
  await w.makeKey('holder');
  assert.equal((await w.createWallet()).ok, true);
  const { members: m } = await w.current();
  await w.saveRecipient(w.keys.north.address);
  await w.screenClear(w.keys.north.address);
  const pay = await requestWalletPayment(w.ctx, { orgId: 'acme', requestedBy: 'u-founder', wallet: m, payment: payment(w.keys.north.address) });
  const declined = await declineSigningRequest(w.signing, { orgId: 'acme', userId: 'u-two', id: pay.request.id });
  assert.deepEqual(declined, { ok: true, closed: true });
});

test('a key is saved only once it has signed, and only as somebody’s second key', async () => {
  const w = await keysWorld();
  const key = w.softPasskey();
  const body = { kind: 'holder', holderName: 'Nurul Hakim', holderRole: 'lawyer', publicKey: key.publicKey, credentialId: 'abcdefgh' };
  const make = (answer, over = {}) => makeBackupKey(w.deps, { orgId: 'acme', userId: 'u-founder', userName: 'Sam', key: { ...body, ...over }, answer });
  const asked = await make(null);
  assert.equal(asked.status, 428);
  assert.equal((await listBackupKeys(w.db, 'acme')).length, 0, 'asking saves nothing');

  const other = w.softPasskey();
  const wrong = { id: asked.approval.id, signature: (await other.keypair.signPersonalMessage(new TextEncoder().encode(asked.approval.message))).signature };
  assert.equal((await make(wrong)).code, 'wrong_key');
  const right = { id: asked.approval.id, signature: (await key.keypair.signPersonalMessage(new TextEncoder().encode(asked.approval.message))).signature };
  assert.equal((await make(right, { holderName: 'Somebody Else' })).code, 'wrong_key', 'a signature for one holder is not one for another');
  w.at(11 * 60_000);
  assert.equal((await make(right)).code, 'confirmation_spent');

  assert.equal((await make(null, { publicKey: w.keys.founder.publicKey })).code, 'key_in_use', 'an owner’s own passkey is not a backup');
  assert.equal((await make(null, { holderName: ' ' })).code, 'holder_name');
  assert.equal((await make(null, { holderRole: 'king' })).code, 'holder_role');
  assert.equal((await make(null, { kind: 'both' })).code, 'bad_kind');
});

test('a new backup key retires the one before it, every owner is told, and the wallet is changed by the owners', async () => {
  const w = await keysWorld({ owners: ['founder', 'two'] });
  const first = await w.makeKey('holder');
  assert.equal((await w.createWallet()).ok, true);
  const second = await w.makeKey('holder');
  const rows = await listBackupKeys(w.db, 'acme');
  assert.deepEqual(rows.filter((r) => r.retiredAt === null).map((r) => r.id), [second.id]);
  assert.equal(rows.length, 2, 'the old one stays on record while the wallet holds it');
  assert.match(w.sent.owners.at(-1).text, /do not sign it/);

  const { members: m } = await w.current();
  const next = walletMembersFor({ candidates: w.owners.slice(0, 2), backups: [{ id: second.id, kind: 'holder', ownerUserId: 'u-founder', publicKey: second.publicKey }] });
  const rotate = await startWalletRotation(w.ctx, { orgId: 'acme', requestedBy: 'u-founder', current: m, owners: next.members, threshold: next.threshold });
  assert.equal(rotate.ok, true, JSON.stringify(rotate));
  for (const [id, key] of [['u-founder', w.keys.founder], ['u-two', w.keys.two]]) await w.signAs(id, key, rotate.request, id);
  const confirm = await w.waitingFor('u-founder');
  assert.equal(confirm.purpose, 'confirm_wallet_rotation');
  for (const [id, key] of [['u-founder', w.keys.founder], ['u-two', w.keys.two]]) await w.signAs(id, key, confirm, id);
  assert.deepEqual([...w.model.state.backups], [second.address], 'the old backup key is off the account in the same transaction');
  assert.ok((await w.current()).members.members.some((x) => x.userId === second.id));
  void first;
});

test('a spare is for a sole owner; with two owners it is refused with the reason', async () => {
  const w = await keysWorld({ owners: ['founder', 'two'] });
  const key = w.softPasskey();
  const out = await makeBackupKey(w.deps, { orgId: 'acme', userId: 'u-founder', userName: 'Sam', key: { kind: 'spare', publicKey: key.publicKey, credentialId: 'abcdefgh' }, answer: null });
  assert.equal(out.code, 'spare_not_needed');
});

test('“does it still work?” is answered by that key only, for this business only', async () => {
  const w = await keysWorld();
  const key = await w.makeKey('holder');
  w.at(86_400_000);
  const done = await w.signed(key, (answer) => checkBackupKey(w.deps, { orgId: 'acme', userId: 'u-founder', id: key.id, answer }));
  assert.equal(done.checkedAt, '2026-12-29T08:00:00.000Z');
  const wrong = await w.signed(w.softPasskey(), (answer) => checkBackupKey(w.deps, { orgId: 'acme', userId: 'u-founder', id: key.id, answer }));
  assert.equal(wrong.code, 'wrong_key');
  assert.equal((await checkBackupKey(w.deps, { orgId: 'northwind', userId: 'u-north', id: key.id, answer: null })).code, 'not_found');
});

test('where the contract does not know backup keys, the wallet is made as before and a backup key is refused', async () => {
  const w = await keysWorld({ owners: ['founder', 'two'], backups: false });
  assert.equal((await w.createWallet()).ok, true);
  assert.deepEqual((await w.current()).members.members.map((m) => [m.userId, m.weight]).sort(), [['u-founder', 1], ['u-two', 1]]);
  const { members: m } = await w.current();
  const key = w.softPasskey();
  const next = walletMembersFor({ candidates: w.owners.slice(0, 2), backups: [{ id: 'bk_1', kind: 'holder', ownerUserId: 'u-founder', publicKey: key.publicKey }] });
  const out = await startWalletRotation(w.ctx, { orgId: 'acme', requestedBy: 'u-founder', current: m, owners: next.members, threshold: next.threshold });
  assert.equal(out.code, 'backup_not_ready');
});

test('a business that has paid more than a hundred times still has its wallet', async () => {
  const w = await keysWorld({ owners: ['founder', 'two'] });
  assert.equal((await w.createWallet()).ok, true);
  const [register] = await w.db.select().from(schema.walletSigningRequests).where(eq(schema.walletSigningRequests.purpose, 'register_wallet'));
  const later = Array.from({ length: 130 }, (_, i) => ({ ...register, id: `wsr_later_${i}`, purpose: 'wallet_payment', dedupeKey: `pay:${i}`, nextStep: null, txDigest: `later${i}`, executedDigest: `later${i}`, createdAt: new Date(register.createdAt.getTime() + (i + 1) * 1000) }));
  await w.db.insert(schema.walletSigningRequests).values(later);
  const c = await w.current();
  assert.equal(c.members.members.length, 2);
});

test('only an owner may bring a backup key to a signing screen, and a person cannot sign as one', async () => {
  const w = await keysWorld({ owners: ['founder', 'two'] });
  const key = await w.makeKey('holder');
  const created = await w.createWallet();
  assert.equal(created.ok, true);
  const { members: m } = await w.current();
  const next = walletMembersFor({ candidates: w.owners.slice(0, 2), backups: [] });
  const rotate = await startWalletRotation(w.ctx, { orgId: 'acme', requestedBy: 'u-founder', current: m, owners: next.members, threshold: next.threshold });
  assert.equal(rotate.ok, true, JSON.stringify(rotate));
  // The owner's own signature handed in as the backup key's is not that key's signature.
  assert.equal((await w.signAs(key.id, w.keys.founder, rotate.request)).code, 'bad_signature');
  assert.equal((await submitPartialSignature(w.signing, { orgId: 'northwind', userId: key.id, id: rotate.request.id, signature: '', digest: rotate.request.digest })).code, 'not_found');
  const { readFile } = await import('node:fs/promises');
  const route = await readFile(new URL('../app/api/wallet/signing-requests/[id]/signatures/route.ts', import.meta.url), 'utf8');
  assert.match(route, /if \(backup && authority\.role !== 'OWNER'\) return refusal\(403/);
});

function payment(recipient) {
  const bytes = (n) => new Uint8Array(32).fill(n);
  const soon = BigInt(new Date('2026-12-28T08:05:00Z').getTime());
  return {
    paymentRef: bytes(7), recipient, beneficiaryRef: new Uint8Array(), amountMinor: 250_000_000n, targetCurrency: 'USDC', fxRateUsdLocal: 1_000_000n, commitment: bytes(1), kind: 1, railCommitment: bytes(2),
    expiresAtMs: soon + 3_600_000n, maxFeeMinor: 250_000n, settleByMs: soon, contentHash: bytes(3), walrusBlobId: new TextEncoder().encode('blob-1'),
  };
}
