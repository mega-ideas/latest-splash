/**
 * Withdraw to a saved wallet (migration 0106, lib/server/own-wallet-withdrawals.ts).
 *
 * PGlite with every migration, a model chain and software passkeys
 * (tests/fixtures/saved-wallet-world.mjs). Nothing reaches a network and
 * nothing is signed for any network.
 *
 * What must hold:
 *   - the money goes to the saved wallet the request names by id, and to
 *     nothing else, for exactly the amount that was shown;
 *   - a double press, a second tab and a retry make one withdrawal;
 *   - the server asks everything again before every signature: hours can pass
 *     between asking and signing, and a wallet can be removed, a sender
 *     blocked, a limit lowered or money put on hold in between.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { and, eq } from 'drizzle-orm';
import { normalizeSuiAddress } from '@mysten/sui/utils';

import * as schema from '../lib/db/schema.ts';
import { removeSavedWallet, stopMoneyOut } from '../lib/server/saved-wallets.ts';
import { createOwnWithdrawal, listOwnWithdrawals, ownWithdrawalBeforeSign, quoteOwnWithdrawal, spendableNow } from '../lib/server/own-wallet-withdrawals.ts';
import { sentBy } from '../lib/server/transfer-out-checks.ts';
import { submitPartialSignature } from '../lib/server/wallet-signing.ts';
import { readSigningRequest } from '../lib/server/wallet-signing-store.ts';
import { deadAddr, HOUR, savedWorld } from './fixtures/saved-wallet-world.mjs';

const USD = (n) => String(BigInt(Math.round(n * 1_000_000)));
const rows = (w) => w.db.select().from(schema.ownWalletWithdrawals);
const requests = (w) => w.db.select().from(schema.walletSigningRequests).where(eq(schema.walletSigningRequests.purpose, 'own_wallet_withdrawal'));
let n = 0;
const key = () => `wd-test-key-${String(++n).padStart(6, '0')}`;

/** A business with one saved wallet money can go out to, and `usdc` that came from it. */
async function ready(usdc = 1_000, options) {
  const w = await savedWorld(options);
  const to = await w.savedOut('Treasury');
  await w.deliver({ sender: to.address, amount: BigInt(USD(usdc)) });
  const ask = (over = {}, orgId) => createOwnWithdrawal(w.out(orgId), { userId: 'u-founder', clientKey: key(), sourceId: to.id, amountMinor: USD(100), ...over });
  return { w, to, ask };
}

test('two owners sign, and the money goes to the saved wallet for exactly the amount shown', async () => {
  const { w, to, ask } = await ready();
  const { quote } = await quoteOwnWithdrawal(w.out(), { sourceId: to.id, amountMinor: USD(100) });
  assert.deepEqual(quote, { sourceId: to.id, label: 'Treasury', destination: to.address, amountMinor: USD(100), receiveMinor: USD(100), networkFee: { paidBy: 'splashz' }, spendableMinor: USD(1_000) });
  assert.equal((await rows(w)).length, 0, 'a quote makes nothing');

  const made = await ask();
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.equal(made.created, true);
  assert.equal(made.withdrawal.status, 'awaiting_signatures');
  assert.match(made.request.summaryText.headline, /Send 100(\.00)? USDC to your saved wallet Treasury/);
  const stored = await readSigningRequest(w.db, 'acme', made.request.id);
  assert.deepEqual(sentBy(stored), { recipient: to.address, amountMinor: 100_000_000n }, 'the bytes themselves pay the saved wallet');

  const first = await w.sign('u-founder', made.request);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal((await listOwnWithdrawals(w.out()))[0].status, 'awaiting_signatures', 'one signature is not enough');
  const second = await w.sign('u-two', made.request);
  assert.equal(second.ok, true, JSON.stringify(second));
  const [done] = await listOwnWithdrawals(w.out());
  assert.equal(done.status, 'sent');
  assert.ok(done.digest);
  assert.equal(BigInt((await spendableNow(w.out())).minor), 900_000_000n);
});

test('a double press, two tabs and a retry make one withdrawal; the same key for another amount is refused', async () => {
  const { w, to, ask } = await ready();
  const clientKey = key();
  const two = await Promise.all([ask({ clientKey }), ask({ clientKey })]);
  assert.ok(two.every((r) => r.ok), JSON.stringify(two));
  assert.equal(two[0].withdrawal.id, two[1].withdrawal.id);
  assert.equal(two[0].request.id, two[1].request.id);
  assert.equal((await rows(w)).length, 1);
  assert.equal((await requests(w)).length, 1);
  assert.equal((await ask({ clientKey, amountMinor: USD(101) })).code, 'client_key_reused');
  assert.equal((await ask({ clientKey, sourceId: 'fsrc_other' })).code, 'client_key_reused');

  for (const u of ['u-founder', 'u-two']) assert.equal((await w.sign(u, two[0].request)).ok, true);
  const again = await ask({ clientKey });
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(again.created, false);
  assert.equal(again.withdrawal.status, 'sent', 'pressing again after it was sent shows what was sent');
  assert.equal((await requests(w)).length, 1, 'and makes nothing new');
  assert.equal(w.executed.filter((e) => e.signatures).length, new Set(w.executed.map((e) => Buffer.from(e.bytes).toString('hex'))).size, 'no bytes went to the chain twice');
  assert.equal(to.address, again.withdrawal.destination);
});

test('what is refused before anything is made', async () => {
  const { w, to, ask } = await ready();
  assert.equal((await ask({ clientKey: undefined })).code, 'bad_client_key');
  for (const amountMinor of [undefined, '', '1.5', '-1', 'abc', 100]) assert.equal((await ask({ amountMinor })).code, 'bad_amount', String(amountMinor));
  assert.equal((await ask({ amountMinor: '999999' })).code, 'amount_too_small', 'dust');
  assert.equal((await ask({ amountMinor: '0' })).code, 'amount_too_small');
  assert.equal((await ask({ sourceId: to.address })).code, 'not_found', 'an address is not a saved wallet');
  assert.equal((await createOwnWithdrawal(w.out('northwind'), { userId: 'u-north', clientKey: key(), sourceId: to.id, amountMinor: USD(100) })).code, 'not_found', 'another business’s wallet reads as absent');
  assert.equal((await ask({ amountMinor: USD(1_001) })).code, 'not_enough', 'more than the wallet holds');
  assert.equal((await ask({ amountMinor: USD(5_001) })).ok, false, 'more than one payment may be');

  // Saved and proven a moment ago: money in only, until a second owner says yes and 24 hours pass.
  const fresh = await w.saveSui('u-founder', w.newKey(), 'New one');
  assert.equal((await ask({ sourceId: fresh.id })).code, 'money_out_off');
  assert.equal((await requests(w)).length, 0);
  assert.equal((await rows(w)).length, 0);

  w.settings.company = { ok: false, reason: 'Your company check is not finished.' };
  assert.equal((await ask()).code, 'kyb_not_active');
  assert.equal((await quoteOwnWithdrawal(w.out(), { sourceId: to.id, amountMinor: USD(100) })).code, 'kyb_not_active');
  w.settings.company = { ok: true };
  w.verdicts.set(to.address.toLowerCase(), 'down');
  assert.equal((await ask()).code, 'screening_unavailable', 'no answer is not a yes');
  w.verdicts.set(to.address.toLowerCase(), 'REVIEW');
  assert.equal((await ask()).code, 'address_in_review');
  w.verdicts.set(to.address.toLowerCase(), 'BLOCK');
  assert.equal((await ask()).code, 'address_blocked');
  assert.equal((await requests(w)).length, 0);
});

test('the 24 hours: refused with the time it starts, and allowed from that moment', async () => {
  const w = await savedWorld({ owners: 1 });
  const to = await w.saveSui('u-founder', w.newKey(), 'Treasury');
  await w.deliver({ sender: to.address, amount: 500_000_000n });
  const ask = () => createOwnWithdrawal(w.out(), { userId: 'u-founder', clientKey: key(), sourceId: to.id, amountMinor: USD(100) });
  w.advance(24 * HOUR - 1_000);
  const early = await ask();
  assert.equal(early.code, 'wallet_waiting');
  assert.ok(early.from);
  w.advance(1_000);
  assert.equal((await ask()).ok, true);
});

test('money on hold is not sent out, whichever way it is asked', async () => {
  const { w, to, ask } = await ready(200);
  // A stranger's money lands. It is in the wallet, and it is not the business's to send.
  await w.deliver({ amount: 500_000_000n });
  assert.equal((await ask({ amountMinor: USD(201) })).code, 'funds_on_hold');
  const quote = await quoteOwnWithdrawal(w.out(), { sourceId: to.id, amountMinor: USD(201) });
  assert.equal(quote.code, 'not_enough');
  assert.equal(quote.spendableMinor, USD(200));
  assert.equal((await ask({ amountMinor: USD(200) })).ok, true);
  // A server that cannot say what is on hold sends nothing.
  const blind = { ...w.out(), ctx: { ...w.ctx, heldUsdc: undefined } };
  assert.equal((await createOwnWithdrawal(blind, { userId: 'u-founder', clientKey: key(), sourceId: to.id, amountMinor: USD(1) })).code, 'holds_unreadable');
  assert.equal((await quoteOwnWithdrawal(blind, { sourceId: to.id, amountMinor: USD(1) })).code, 'balance_unreadable');
});

test('limits: two at once never both fit under one day, and a cancelled one gives its room back', async () => {
  const { w, ask } = await ready(20_000);
  w.settings.limits = { ...w.settings.limits, per_payment: 5_000_000_000n, daily: 8_000_000_000n, monthly: 20_000_000_000n };
  const both = await Promise.all([ask({ amountMinor: USD(5_000) }), ask({ amountMinor: USD(5_000) })]);
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true], JSON.stringify(both.map((r) => r.code ?? 'ok')));
  assert.equal(both.find((r) => !r.ok).code, 'over_limit');
  const open = both.find((r) => r.ok);
  w.advance(60_000);
  assert.equal((await ask({ amountMinor: USD(3_001) })).code, 'over_limit');
  await w.db.update(schema.walletSigningRequests).set({ status: 'cancelled' }).where(eq(schema.walletSigningRequests.id, open.request.id));
  assert.equal((await ask({ amountMinor: USD(5_000) })).ok, true);
});

/* ── Between asking and signing ────────────────────────────────────────── */

const CHANGES = [
  ['the wallet was removed', async ({ w, to }) => {
    const gone = await w.withPasskey('u-two', (answer) => removeSavedWallet(w.saved(), { userId: 'u-two', sourceId: to.id, answer }));
    assert.equal(gone.cancelledWithdrawals, 1, 'and the request itself was cancelled');
  }, 'closed'],
  ['an owner stopped money out', async ({ w, to }) => {
    assert.equal((await stopMoneyOut(w.saved(), { userId: 'u-two', sourceId: to.id })).cancelledWithdrawals, 1);
  }, 'closed'],
  ['the row says removed, and nothing cancelled the request', ({ w, to }) => w.db.update(schema.fundingSources).set({ status: 'revoked', canWithdraw: false, withdrawFrom: null }).where(eq(schema.fundingSources.id, to.id)), 'saved_wallet_required'],
  ['the saved wallet is another address now', ({ w, to }) => w.db.update(schema.fundingSources).set({ address: w.newKey().toSuiAddress() }).where(eq(schema.fundingSources.id, to.id)), 'withdrawal_changed'],
  ['screening turned on the wallet', async ({ w, to, ask }) => {
    // Any newer answer on file counts: here the next withdrawal asks, and is refused.
    w.verdicts.set(to.address.toLowerCase(), 'BLOCK');
    w.advance(1_000);
    assert.equal((await ask()).code, 'address_blocked');
  }, 'address_blocked'],
  ['the company was paused', ({ w }) => { w.settings.company = { ok: false, reason: 'Splashz paused your account.' }; }, 'kyb_not_active'],
  ['the limit was lowered', ({ w }) => { w.settings.limits = { ...w.settings.limits, per_payment: 50_000_000n }; }, 'over_limit'],
  ['the money was put on hold', ({ w }) => w.db.update(schema.walletDeposits).set({ status: 'held', holdReasons: ['screening_review'] }).where(eq(schema.walletDeposits.orgId, 'acme')), 'funds_on_hold'],
  ['the Splashz wallet itself changed', ({ w }) => { w.model.state.wallet = normalizeSuiAddress(`0x${'12'.repeat(32)}`); }, 'wallet_changed'],
  ['the record says another amount', ({ w }) => w.db.update(schema.ownWalletWithdrawals).set({ amountMinor: 99_000_000n }), 'withdrawal_changed'],
];

for (const [what, change, code] of CHANGES) {
  test(`before every signature it is all asked again: ${what}`, async () => {
    const one = await ready();
    const { w, ask } = one;
    const made = await ask();
    assert.equal(made.ok, true, JSON.stringify(made));
    assert.equal((await w.sign('u-founder', made.request)).ok, true, 'the first signature was fine');
    const before = w.executed.length;
    await change(one);
    const late = await w.sign('u-two', made.request);
    assert.equal(late.ok, false, 'the last signature is refused');
    assert.equal(late.code, code, JSON.stringify(late));
    assert.equal(w.executed.length, before, 'nothing went to the network');
  });
}

test('a signature for one withdrawal does not sign another, and one that was sent is not sent again', async () => {
  const { w, ask } = await ready();
  const a = await ask({ amountMinor: USD(100) });
  const b = await ask({ amountMinor: USD(100) });
  assert.notEqual(a.request.digest, b.request.digest);
  const signature = await w.signTx('u-founder', a.request);
  assert.equal((await submitPartialSignature(w.signing, { orgId: 'acme', userId: 'u-founder', id: b.request.id, signature, digest: b.request.digest })).code, 'bad_signature');
  assert.equal((await submitPartialSignature(w.signing, { orgId: 'acme', userId: 'u-founder', id: b.request.id, signature, digest: a.request.digest })).code, 'digest_mismatch');

  for (const u of ['u-founder', 'u-two']) assert.equal((await w.sign(u, a.request)).ok, true);
  assert.equal((await w.sign('u-founder', a.request)).ok, false, 'a replayed signature on a finished request');

  // A second request for the very same withdrawal, put there by hand: refused before anybody signs it.
  const [sent] = await w.db.select().from(schema.walletSigningRequests).where(eq(schema.walletSigningRequests.id, a.request.id));
  const copy = await readSigningRequest(w.db, 'acme', b.request.id);
  const own = await ownWithdrawalBeforeSign(w.out(), { ...copy, dedupeKey: sent.dedupeKey });
  assert.equal(own.code, 'already_sent');
});

test('a request that says something else than its own record is never signed', async () => {
  const { w, to, ask } = await ready();
  const made = await ask();
  const stored = await readSigningRequest(w.db, 'acme', made.request.id);
  assert.equal(await ownWithdrawalBeforeSign(w.out(), stored), null, 'as made, it is fine');
  const paying = (recipient, amountMinor) => ({
    ...stored,
    summary: { ...stored.summary, description: { ...stored.summary.description, actions: stored.summary.description.actions.map((a) => (a.type === 'send_funds' && a.recipient === to.address ? { ...a, recipient, amountMinor } : a)) } },
  });
  assert.equal((await ownWithdrawalBeforeSign(w.out(), paying(deadAddr(), USD(100)))).code, 'withdrawal_changed');
  assert.equal((await ownWithdrawalBeforeSign(w.out(), paying(to.address, USD(101)))).code, 'withdrawal_changed');
  assert.equal((await ownWithdrawalBeforeSign(w.out(), { ...stored, dedupeKey: 'own:oww_other' })).code, 'withdrawal_changed');
  assert.equal((await ownWithdrawalBeforeSign(w.out('northwind'), stored)).code, 'withdrawal_changed');
  const [log] = await w.db.select().from(schema.fundingSourceEvents).where(and(eq(schema.fundingSourceEvents.sourceId, to.id), eq(schema.fundingSourceEvents.action, 'withdraw_approved')));
  assert.ok(log, 'who allowed money out to it is on record');
});

test('a stopped business account sends nothing out: not quoted, not made, and not signed when the stop comes in between', async () => {
  const { w, to, ask } = await ready();
  const made = await ask();
  assert.equal(made.ok, true, JSON.stringify(made));
  const stored = await readSigningRequest(w.db, 'acme', made.request.id);
  assert.equal((await w.sign('u-founder', made.request)).ok, true);
  const sentBefore = w.executed.length;
  const read = w.ctx.readAccount;
  const as = (over) => { w.ctx.readAccount = async () => ({ ...(await read()), ...over }); };
  for (const [over, code] of [[{ frozen: true }, 'account_stopped'], [{ adminFrozen: true }, 'held_by_splashz'], [{ frozen: undefined }, 'account_unreadable']]) {
    as(over);
    assert.equal((await quoteOwnWithdrawal(w.out(), { sourceId: to.id, amountMinor: USD(100) })).code, code);
    assert.equal((await ask()).code, code);
    assert.equal((await ownWithdrawalBeforeSign(w.out(), stored)).code, code);
    assert.equal((await w.sign('u-two', made.request)).code, code, 'the last signature is not taken');
  }
  assert.equal(w.executed.length, sentBefore, 'nothing went to the network');
  assert.equal((await rows(w)).length, 1);
  w.ctx.readAccount = read;
  assert.equal((await w.sign('u-two', made.request)).ok, true, 'once the stop is lifted it goes on');
});

test('USDC that arrived as coins is sent too: the rest goes back to the wallet, and too many small parts is said', async () => {
  const { w, to, ask } = await ready();
  w.balances.set(w.wallet, { coinMinor: 1_000_000_000n, addressBalanceMinor: 0n });
  const coin = (c, balanceMinor) => ({ objectId: normalizeSuiAddress(`0x${c.repeat(64)}`), version: '3', digest: '11111111111111111111111111111111', balanceMinor });
  w.ctx.listUsdcCoins = async () => ({ coins: [coin('6', 70_000_000n), coin('7', 60_000_000n)], more: true });
  assert.equal((await quoteOwnWithdrawal(w.out(), { sourceId: to.id, amountMinor: USD(100) })).quote.spendableMinor, USD(1_000));
  const many = await ask({ amountMinor: USD(900) });
  assert.equal(many.code, 'too_many_coins', JSON.stringify(many));
  assert.equal((await requests(w)).length, 0);

  const made = await ask();
  assert.equal(made.ok, true, JSON.stringify(made));
  const stored = await readSigningRequest(w.db, 'acme', made.request.id);
  const sends = stored.summary.description.actions.filter((a) => a.type === 'send_funds');
  assert.deepEqual(sends.map((s) => [s.recipient, s.amountMinor]), [[to.address, USD(100)], [w.wallet, null]]);
  assert.deepEqual(sentBy(stored), { recipient: to.address, amountMinor: 100_000_000n });
});
