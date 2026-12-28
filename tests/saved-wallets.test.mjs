/**
 * Saved wallets (migration 0106): a business takes money in only from, and
 * sends its own money out only to, wallets it saved and proved are its own.
 *
 * PGlite with every migration, a model chain, software passkeys and real Sui
 * signatures (tests/fixtures/saved-wallet-world.mjs). Nothing reaches a
 * network and nothing is signed for any network.
 *
 * What must hold, thinking like a thief with a stolen login:
 *   - saving, allowing money out and removing need the owner's own passkey;
 *     a confirmation counts once, for that change, for ten minutes;
 *   - money out needs a second owner where there is one, and then 24 hours in
 *     which any owner can stop it;
 *   - an address that starts and ends like a known one is refused;
 *   - an address in another letter case is the same wallet;
 *   - two owners, or two tabs, at once change nothing twice.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { and, eq } from 'drizzle-orm';
import { normalizeSuiAddress } from '@mysten/sui/utils';

import * as schema from '../lib/db/schema.ts';
import { lookAlikeOf, moneyOutState, moneyOutStep, proofKindOf, returnProblem, WITHDRAW_WAIT_MS } from '../lib/funding/saved-wallets.ts';
import { addSavedWallet, allowMoneyOut, listSavedWallets, proveSavedWallet, removeSavedWallet, stopMoneyOut } from '../lib/server/saved-wallets.ts';
import { savedWalletsOnly } from '../lib/server/saved-wallet-lookup.ts';
import { addFundingSource, verifyWalletSource, walletSourceChallenge } from '../lib/server/wallet-funding.ts';
import { clearAddr, deadAddr, HOUR, OPERATOR, savedWorld } from './fixtures/saved-wallet-world.mjs';

const events = async (w, action) => w.db.select().from(schema.fundingSourceEvents).where(and(eq(schema.fundingSourceEvents.orgId, 'acme'), eq(schema.fundingSourceEvents.action, action)));
const sources = async (w, orgId = 'acme') => w.db.select().from(schema.fundingSources).where(eq(schema.fundingSources.orgId, orgId));
const one = async (w, id, user = 'u-founder') => (await listSavedWallets(w.saved(), user)).find((s) => s.id === id);

/* ── The rules, without a database ─────────────────────────────────────── */

test('an address that starts and ends like a known one is a look-alike; the same one in another letter case is not', () => {
  const mine = `0xabc${'1'.repeat(58)}def`;
  const twin = `0xABC${'2'.repeat(58)}DEF`;
  assert.equal(lookAlikeOf(twin, [{ address: mine, what: 'yours' }]).what, 'yours');
  assert.equal(lookAlikeOf(mine.toUpperCase().replace('0X', '0x'), [{ address: mine }]), null, 'the very same address is not an imitation of itself');
  assert.equal(lookAlikeOf(`0xabd${'2'.repeat(58)}def`, [{ address: mine }]), null);
  // An Ethereum address is another shape, so it cannot pass for a Sui one.
  assert.equal(lookAlikeOf(`0xabc${'2'.repeat(34)}def`, [{ address: mine }]), null);
  // Every Tron address starts with T: that letter decides nothing.
  const tron = `TJabc${'x'.repeat(26)}123`;
  assert.ok(lookAlikeOf(`TJabd${'y'.repeat(26)}123`, [{ address: tron }]));
  assert.equal(lookAlikeOf(`TKabd${'y'.repeat(26)}123`, [{ address: tron }]), null);
});

test('money out: where a wallet stands and what one press does', () => {
  const now = new Date('2026-12-27T00:00:00Z');
  const w = { kind: 'wallet', status: 'verified', chain: 'SUI', canWithdraw: false, withdrawFrom: null, withdrawRequestedBy: null };
  assert.equal(moneyOutState(w, now), 'off');
  assert.equal(moneyOutState({ ...w, status: 'pending' }, now), 'unproven');
  assert.equal(moneyOutState({ ...w, chain: 'EVM' }, now), 'not_here');
  assert.equal(moneyOutState({ ...w, withdrawRequestedBy: 'a' }, now), 'needs_owner');
  assert.equal(moneyOutState({ ...w, canWithdraw: true, withdrawFrom: new Date(now.getTime() + 1) }, now), 'waiting');
  assert.equal(moneyOutState({ ...w, canWithdraw: true, withdrawFrom: now }, now), 'ready');
  assert.equal(moneyOutState({ ...w, canWithdraw: true, withdrawFrom: null }, now), 'waiting', 'no start time is never ready');
  assert.equal(moneyOutStep(w, 'a', ['a']), 'approve');
  assert.equal(moneyOutStep(w, 'a', ['a', 'b']), 'ask');
  assert.equal(moneyOutStep({ ...w, withdrawRequestedBy: 'a' }, 'a', ['a', 'b']), 'already_asked');
  assert.equal(moneyOutStep({ ...w, withdrawRequestedBy: 'a' }, 'b', ['a', 'b']), 'approve');
  assert.equal(moneyOutStep({ ...w, withdrawRequestedBy: 'gone' }, 'b', ['a', 'b']), 'ask', 'a request by someone who is no longer an owner counts for nothing');
  assert.equal(WITHDRAW_WAIT_MS, 24 * HOUR);
});

test('the kind of wallet is read from its signature, and what may be sent back is decided in one place', () => {
  assert.equal(proofKindOf('SUI', 3), 'multisig');
  assert.equal(proofKindOf('SUI', 5), 'zklogin');
  assert.equal(proofKindOf('SUI', 9), null);
  assert.equal(proofKindOf('EVM', null), 'personal_sign');
  const held = { status: 'held', asset: 'USDC', channel: 'wallet', originChain: 'SUI', originAddress: clearAddr(), amountMinor: 1_000_000n, holdReasons: ['source_unknown'] };
  assert.equal(returnProblem(held), null);
  assert.equal(returnProblem({ ...held, status: 'blocked' }).status, 403);
  assert.equal(returnProblem({ ...held, amountMinor: 999_999n }).code, 'amount_too_small');
  assert.equal(returnProblem({ ...held, channel: 'swap' }).code, 'other_network');
  assert.equal(returnProblem({ ...held, holdReasons: ['source_unknown', 'screening_review'] }).code, 'under_review');
  assert.equal(returnProblem({ ...held, holdReasons: ['mint_unattributable'] }).code, 'sender_unknown');
  assert.equal(returnProblem({ ...held, status: 'cleared' }).code, 'not_held');
  assert.equal(returnProblem({ ...held, asset: 'USDT' }).code, 'not_usdc');
});

/* ── Saving ────────────────────────────────────────────────────────────── */

test('saving a wallet needs the owner’s own passkey, and nothing is kept before it', async () => {
  const w = await savedWorld();
  const address = w.newKey().toSuiAddress();
  const ask = (answer, over = {}) => addSavedWallet(w.saved(), { userId: 'u-founder', chain: 'SUI', address, label: 'Treasury', answer, ...over });

  const asked = await ask(null);
  assert.equal(asked.status, 428);
  assert.equal(asked.code, 'passkey_required');
  assert.match(asked.approval.summary, /Save the Sui wallet/);
  assert.match(asked.approval.message, /Purpose: SAVED_WALLET/);
  assert.equal((await sources(w)).length, 0, 'asking keeps nothing');

  // A thief with the login but not the passkey: another person's key does not count.
  const wrong = await w.keys.two.keypair.signPersonalMessage(new TextEncoder().encode(asked.approval.message));
  assert.equal((await ask({ id: asked.approval.id, signature: wrong.signature })).code, 'passkey_rejected');
  assert.equal((await ask({ id: asked.approval.id, signature: 'AAAA' })).code, 'passkey_rejected');
  assert.equal((await sources(w)).length, 0);

  const right = await w.keys.founder.keypair.signPersonalMessage(new TextEncoder().encode(asked.approval.message));
  const answer = { id: asked.approval.id, signature: right.signature };
  // The confirmation is for this address and this person only.
  assert.equal((await ask(answer, { address: w.newKey().toSuiAddress() })).code, 'confirmation_mismatch');
  assert.equal((await ask(answer, { userId: 'u-two' })).code, 'confirmation_spent');
  const saved = await ask(answer);
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(saved.created, true);
  assert.equal(saved.source.status, 'pending');
  assert.equal(saved.source.moneyOut.state, 'unproven');
  assert.equal(w.ownerNotices.length, 1);
  assert.match(w.ownerNotices[0].text, /remove it now/);
  assert.equal(w.ownerNotices[0].path, '/dashboard/wallet#saved-wallets');
});

test('saving a wallet asks the database for nothing outside its own transaction while that is open', async () => {
  // The live readers go to the database through the pool. Asked from inside the transaction, they wait for a second
  // connection while the first is held: for ever where there is one, and under load where there are ten.
  const w = await savedWorld();
  const fromThePool = async (answer) => { await w.db.select({ id: schema.organizations.id }).from(schema.organizations).limit(1); return answer; };
  const deps = { ...w.saved() };
  const { readWallet } = deps;
  Object.assign(deps, { companyName: () => fromThePool('Acme Sdn Bhd'), earlierWallets: () => fromThePool([]), readWallet: async () => fromThePool(await readWallet()) });
  const input = { userId: 'u-founder', chain: 'SUI', address: w.newKey().toSuiAddress(), label: 'Treasury' };
  const asked = await addSavedWallet(deps, { ...input, answer: null });
  const { signature } = await w.keys.founder.keypair.signPersonalMessage(new TextEncoder().encode(asked.approval.message));
  let timer;
  const saved = await Promise.race([
    addSavedWallet(deps, { ...input, answer: { id: asked.approval.id, signature } }),
    new Promise((resolve) => { timer = setTimeout(() => resolve('it waited for itself'), 10_000); }),
  ]);
  clearTimeout(timer);
  assert.notEqual(saved, 'it waited for itself');
  assert.deepEqual([saved.ok, saved.created], [true, true]);
});

test('a confirmation counts once and for ten minutes', async () => {
  const w = await savedWorld();
  const saved = await w.saveSui();
  // Removing: the same signature sent again after it was used changes nothing.
  const asked = await removeSavedWallet(w.saved(), { userId: 'u-founder', sourceId: saved.id, answer: null });
  const { signature } = await w.keys.founder.keypair.signPersonalMessage(new TextEncoder().encode(asked.approval.message));
  const answer = { id: asked.approval.id, signature };
  assert.equal((await removeSavedWallet(w.saved(), { userId: 'u-founder', sourceId: saved.id, answer })).ok, true);
  const again = await w.saveSui('u-founder', w.newKey());
  assert.equal((await removeSavedWallet(w.saved(), { userId: 'u-founder', sourceId: again.id, answer })).code, 'confirmation_spent');

  const late = await removeSavedWallet(w.saved(), { userId: 'u-founder', sourceId: again.id, answer: null });
  const signed = await w.keys.founder.keypair.signPersonalMessage(new TextEncoder().encode(late.approval.message));
  w.advance(11 * 60_000);
  assert.equal((await removeSavedWallet(w.saved(), { userId: 'u-founder', sourceId: again.id, answer: { id: late.approval.id, signature: signed.signature } })).code, 'confirmation_spent');
  assert.equal((await one(w, again.id)).status, 'verified');
});

test('the same wallet in another letter case, or saved from a second tab, is one wallet', async () => {
  const w = await savedWorld();
  const { address, id } = await w.saveSui();
  const shouted = `0x${address.slice(2).toUpperCase()}`;
  const again = await addSavedWallet(w.saved(), { userId: 'u-two', chain: 'sui', address: shouted, answer: null });
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(again.created, false);
  assert.equal(again.source.id, id);

  // Two tabs with a new address: both confirmed, one row.
  const fresh = w.newKey().toSuiAddress();
  const both = await Promise.all(['u-founder', 'u-two'].map((userId) => w.withPasskey(userId, (answer) => addSavedWallet(w.saved(), { userId, chain: 'SUI', address: fresh, answer }))));
  assert.deepEqual(both.map((b) => b.ok), [true, true], JSON.stringify(both));
  assert.equal(both[0].source.id, both[1].source.id);
  assert.equal((await sources(w)).filter((s) => s.address === fresh).length, 1);
  assert.equal((await events(w, 'added')).length, 2);
});

test('an imitation of a known address is refused with a clear warning, whoever it imitates', async () => {
  const w = await savedWorld();
  const { address, id } = await w.saveSui();
  const twinOf = (a) => normalizeSuiAddress(`${a.slice(0, 8)}${'7'.repeat(52)}${a.slice(-6)}`);
  const add = (a) => addSavedWallet(w.saved(), { userId: 'u-founder', chain: 'SUI', address: a, answer: null });

  const twin = await add(twinOf(address));
  assert.equal(twin.code, 'look_alike_address');
  assert.match(twin.error, /starts and ends like your saved wallet/);
  assert.equal((await add(twinOf(w.wallet))).code, 'look_alike_address', 'an imitation of the Splashz wallet');

  const supplier = clearAddr();
  await w.saveRecipient(supplier);
  assert.equal((await add(twinOf(supplier))).code, 'look_alike_address', 'an imitation of a supplier');
  assert.equal((await add(supplier)).code, 'supplier_address');
  assert.equal((await add(w.wallet)).code, 'own_wallet');
  assert.equal((await add(OPERATOR)).code, 'splash_address');
  assert.equal((await add('0x123')).code !== 'passkey_required', true);
  assert.equal((await addSavedWallet(w.saved(), { userId: 'u-founder', chain: 'DOGE', address, answer: null })).code, 'bad_chain');

  // Removing the real one does not open the door to its imitation.
  await w.withPasskey('u-founder', (answer) => removeSavedWallet(w.saved(), { userId: 'u-founder', sourceId: id, answer }));
  assert.equal((await add(twinOf(address))).code, 'look_alike_address');
});

test('a wallet that screening refuses is not saved', async () => {
  const w = await savedWorld();
  const address = deadAddr();
  const r = await w.withPasskey('u-founder', (answer) => addSavedWallet(w.saved(), { userId: 'u-founder', chain: 'SUI', address, answer }));
  assert.equal(r.code, 'wallet_blocked');
  assert.equal((await sources(w)).length, 0);
});

test('a contract wallet is told plainly that it cannot be proven', async () => {
  const w = await savedWorld();
  const added = await w.withPasskey('u-founder', (answer) => addSavedWallet(w.saved(), { userId: 'u-founder', chain: 'EVM', address: `0x${'5a'.repeat(20)}`, answer }));
  assert.equal(added.ok, true, JSON.stringify(added));
  const ch = await walletSourceChallenge(w.saved(), added.source.id);
  const r = await proveSavedWallet(w.saved(), { userId: 'u-founder', sourceId: added.source.id, challengeId: ch.challenge.id, signature: `0x${'ab'.repeat(130)}` });
  assert.equal(r.code, 'wallet_type_not_supported');
  assert.match(r.error, /Safe cannot be saved/);
});

/* ── Money out ─────────────────────────────────────────────────────────── */

test('a business with one owner: saving with a passkey and proving starts the 24 hours, and the owner is told', async () => {
  const w = await savedWorld({ owners: 1 });
  const { id, source } = await w.saveSui();
  assert.equal(source.moneyOut.state, 'waiting');
  assert.equal(new Date(source.moneyOut.from).getTime(), w.now().getTime() + WITHDRAW_WAIT_MS);
  assert.equal((await events(w, 'withdraw_approved')).length, 1);
  assert.match(w.ownerNotices.at(-1).text, /Any owner can stop that/);
  w.advance(24 * HOUR - 1);
  assert.equal((await one(w, id)).moneyOut.state, 'waiting');
  w.advance(1);
  assert.equal((await one(w, id)).moneyOut.state, 'ready');
});

test('with more owners a second one approves: never the one who asked, never staff, and never without a passkey', async () => {
  const w = await savedWorld();
  const { id, source } = await w.saveSui('u-founder');
  assert.equal(source.moneyOut.state, 'needs_owner');
  assert.equal(source.moneyOut.askedBy, 'u-founder');
  assert.equal((await one(w, id, 'u-founder')).moneyOut.step, null, 'the one who asked is offered nothing');
  assert.equal((await one(w, id, 'u-two')).moneyOut.step, 'approve');

  const mine = await w.withPasskey('u-founder', (answer) => allowMoneyOut(w.saved(), { userId: 'u-founder', sourceId: id, answer }));
  assert.equal(mine.ok, true);
  assert.equal(mine.changed, false);
  assert.equal((await one(w, id)).moneyOut.state, 'needs_owner');

  await w.db.insert(schema.users).values({ id: 'u-staff', email: 'staff@acme.test', name: 'Staff' });
  await w.db.insert(schema.memberships).values({ id: 'm-staff', userId: 'u-staff', orgId: 'acme', role: 'maker' });
  assert.equal((await allowMoneyOut(w.saved(), { userId: 'u-staff', sourceId: id, answer: null })).code, 'owner_only');

  assert.equal((await allowMoneyOut(w.saved(), { userId: 'u-two', sourceId: id, answer: null })).code, 'passkey_required');
  const yes = await w.withPasskey('u-two', (answer) => allowMoneyOut(w.saved(), { userId: 'u-two', sourceId: id, answer }));
  assert.equal(yes.ok, true, JSON.stringify(yes));
  assert.equal(yes.source.moneyOut.state, 'waiting');
  assert.equal(yes.source.moneyOut.approvedBy, 'u-two');
  assert.match(w.ownerNotices.at(-1).subject, /starts in 24 hours/);
});

test('two owners pressing at once: one approval, one start time', async () => {
  const w = await savedWorld();
  const { id } = await w.saveSui('u-founder');
  const both = await Promise.all(['u-two', 'u-three'].map((userId) => w.withPasskey(userId, (answer) => allowMoneyOut(w.saved(), { userId, sourceId: id, answer }))));
  assert.deepEqual(both.map((b) => b.ok), [true, true], JSON.stringify(both));
  assert.equal(both.filter((b) => b.changed).length, 1);
  assert.equal((await events(w, 'withdraw_approved')).length, 1);
  const [row] = await sources(w);
  assert.equal(row.withdrawFrom.getTime() - row.approvedAt.getTime(), WITHDRAW_WAIT_MS);
});

test('any owner stops it during the wait, without a passkey, and turning it on starts from the beginning', async () => {
  const w = await savedWorld();
  const { id } = await w.saveSui('u-founder');
  await w.withPasskey('u-two', (answer) => allowMoneyOut(w.saved(), { userId: 'u-two', sourceId: id, answer }));
  w.advance(23 * HOUR);
  const stopped = await stopMoneyOut(w.saved(), { userId: 'u-three', sourceId: id });
  assert.equal(stopped.ok, true);
  assert.equal(stopped.source.moneyOut.state, 'off');
  assert.equal((await stopMoneyOut(w.saved(), { userId: 'u-three', sourceId: id })).changed, false);
  assert.equal((await events(w, 'withdraw_cancelled')).length, 1);
  assert.equal((await one(w, id)).status, 'verified', 'money in still works');

  w.advance(2 * HOUR);
  assert.equal((await one(w, id)).moneyOut.state, 'off', 'the old 24 hours are gone');
  await w.withPasskey('u-three', (answer) => allowMoneyOut(w.saved(), { userId: 'u-three', sourceId: id, answer }));
  assert.equal((await one(w, id)).moneyOut.state, 'needs_owner');
  const again = await w.withPasskey('u-founder', (answer) => allowMoneyOut(w.saved(), { userId: 'u-founder', sourceId: id, answer }));
  assert.equal(new Date(again.source.moneyOut.from).getTime(), w.now().getTime() + WITHDRAW_WAIT_MS);
});

test('a request by someone who is no longer an owner counts for nothing', async () => {
  const w = await savedWorld();
  const { id } = await w.saveSui('u-three');
  await w.db.update(schema.memberships).set({ role: 'viewer' }).where(and(eq(schema.memberships.orgId, 'acme'), eq(schema.memberships.userId, 'u-three')));
  const press = await w.withPasskey('u-two', (answer) => allowMoneyOut(w.saved(), { userId: 'u-two', sourceId: id, answer }));
  assert.equal(press.source.moneyOut.state, 'needs_owner', 'the second owner’s press is a first request, not an approval');
  assert.equal(press.source.moneyOut.askedBy, 'u-two');
});

test('a wallet proven before this rule keeps working for money in, and starts its 24 hours only when an owner turns money out on', async () => {
  const w = await savedWorld({ owners: 1 });
  const key = w.newKey();
  const added = await addFundingSource(w.funding(), 'u-founder', { kind: 'wallet', chain: 'SUI', address: key.toSuiAddress() });
  const ch = await walletSourceChallenge(w.funding(), added.source.id);
  const { signature } = await key.signPersonalMessage(new TextEncoder().encode(ch.challenge.message));
  assert.equal((await verifyWalletSource(w.funding(), { userId: 'u-founder', sourceId: added.source.id, challengeId: ch.challenge.id, signature })).ok, true);
  assert.equal((await w.deliver({ sender: key.toSuiAddress() })).deposit.status, 'cleared');
  w.advance(48 * HOUR);
  assert.equal((await one(w, added.source.id)).moneyOut.state, 'off', 'time alone opens nothing');
  const on = await w.withPasskey('u-founder', (answer) => allowMoneyOut(w.saved(), { userId: 'u-founder', sourceId: added.source.id, answer }));
  assert.equal(on.source.moneyOut.state, 'waiting');
});

test('money out is for Sui wallets only, and never for one that is not proven or was removed', async () => {
  const w = await savedWorld({ owners: 1 });
  const address = w.newKey().toSuiAddress();
  const added = await w.withPasskey('u-founder', (answer) => addSavedWallet(w.saved(), { userId: 'u-founder', chain: 'SUI', address, answer }));
  assert.equal((await allowMoneyOut(w.saved(), { userId: 'u-founder', sourceId: added.source.id, answer: null })).code, 'wallet_not_proven');
  const { id } = await w.saveSui();
  await w.db.update(schema.fundingSources).set({ chain: 'EVM', canWithdraw: false, withdrawFrom: null }).where(eq(schema.fundingSources.id, id));
  assert.equal((await allowMoneyOut(w.saved(), { userId: 'u-founder', sourceId: id, answer: null })).code, 'network_not_supported');
  // Another business's wallet reads as absent.
  assert.equal((await allowMoneyOut(w.saved('northwind'), { userId: 'u-north', sourceId: id, answer: null })).code, 'not_found');
  assert.equal((await stopMoneyOut(w.saved('northwind'), { userId: 'u-north', sourceId: id })).code, 'not_found');
  assert.equal((await removeSavedWallet(w.saved('northwind'), { userId: 'u-north', sourceId: id, answer: null })).code, 'not_found');
});

test('the database itself refuses a wallet that may receive money without an approval and a later start', async () => {
  const w = await savedWorld();
  const { id } = await w.saveSui();
  await assert.rejects(w.db.update(schema.fundingSources).set({ canWithdraw: true }).where(eq(schema.fundingSources.id, id)));
  await assert.rejects(w.db.update(schema.fundingSources).set({ canWithdraw: true, approvedBy: 'u-two', approvedAt: w.now(), withdrawFrom: w.now() }).where(eq(schema.fundingSources.id, id)));
});

/* ── The setting ───────────────────────────────────────────────────────── */

test('the rule is on for every business, a business that cannot be read counts as on, and a change is written down', async () => {
  const w = await savedWorld();
  assert.equal(await savedWalletsOnly(w.db, 'acme'), true);
  assert.equal(await savedWalletsOnly(w.db, 'nobody'), true);
  await w.db.update(schema.organizations).set({ savedWalletsOnly: false }).where(eq(schema.organizations.id, 'acme'));
  assert.equal((await events(w, 'saved_wallets_only_off')).length, 1);
});

/* ── Money in ──────────────────────────────────────────────────────────── */

test('money in counts from the moment the wallet is proven; before that, and after removal, it is held', async () => {
  const w = await savedWorld();
  const key = w.newKey();
  const sender = key.toSuiAddress();
  const first = await w.deliver({ sender });
  assert.deepEqual([first.deposit.status, first.deposit.holdReasons], ['held', ['source_unknown']], 'before any wallet was saved');

  const added = await w.withPasskey('u-founder', (answer) => addSavedWallet(w.saved(), { userId: 'u-founder', chain: 'SUI', address: sender, answer }));
  assert.equal((await w.deliver({ sender })).deposit.status, 'held', 'saved but not proven');
  await w.prove('u-founder', added.source.id, key);
  const rows = await w.db.select().from(schema.walletDeposits).where(eq(schema.walletDeposits.orgId, 'acme'));
  assert.deepEqual(rows.map((r) => r.status), ['cleared', 'cleared'], 'proving releases what it already sent');
  assert.equal((await w.deliver({ sender })).deposit.status, 'cleared');

  // On its way when the wallet was removed: held, and it says so.
  const onTheWay = await w.deliver({ sender, record: false });
  w.advance(60_000);
  await w.withPasskey('u-two', (answer) => removeSavedWallet(w.saved(), { userId: 'u-two', sourceId: added.source.id, answer }));
  const { recordDeposit } = await import('../lib/server/wallet-funding.ts');
  const late = await recordDeposit(w.funding(), { digest: onTheWay.digest });
  assert.deepEqual([late.deposits[0].status, late.deposits[0].holdReasons], ['held', ['source_removed']]);
  w.advance(60_000);
  assert.deepEqual((await w.deliver({ sender })).deposit.holdReasons, ['source_unverified'], 'sent after the removal');

  // Saved and proven again: everything it sent is released.
  await w.saveSui('u-founder', key);
  const after = await w.db.select().from(schema.walletDeposits).where(eq(schema.walletDeposits.orgId, 'acme'));
  assert.ok(after.every((r) => r.status === 'cleared'), after.map((r) => r.status).join(', '));
});
