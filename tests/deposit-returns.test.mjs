/**
 * Held money sent back to where it came from (migration 0106,
 * lib/server/deposit-returns.ts).
 *
 * PGlite with every migration, a model chain and software passkeys
 * (tests/fixtures/saved-wallet-world.mjs). Nothing reaches a network and
 * nothing is signed for any network.
 *
 * What must hold:
 *   - it goes to the address the chain names, for exactly that deposit;
 *   - money from a blocked wallet is never sent back, whenever screening says
 *     so: before asking, between asking and signing, or after a signature;
 *   - an exchange, or what a swap route delivered, is not sent back;
 *   - while it is being sent back it cannot be released, so the same money is
 *     never spent twice;
 *   - two owners, or two presses, make one request.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { eq } from 'drizzle-orm';

import * as schema from '../lib/db/schema.ts';
import { depositReturnBeforeSign, listDepositsWithReturns, returnDeposit, settleReturnedDeposits } from '../lib/server/deposit-returns.ts';
import { screenRecipient } from '../lib/server/kyt-screenings.ts';
import { spendableNow } from '../lib/server/own-wallet-withdrawals.ts';
import { sentBy } from '../lib/server/transfer-out-checks.ts';
import { recheckDeposit } from '../lib/server/wallet-funding.ts';
import { readSigningRequest } from '../lib/server/wallet-signing-store.ts';
import { beefAddr, clearAddr, deadAddr, savedWorld } from './fixtures/saved-wallet-world.mjs';

const deposits = (w) => w.db.select().from(schema.walletDeposits);
const requests = (w) => w.db.select().from(schema.walletSigningRequests).where(eq(schema.walletSigningRequests.purpose, 'deposit_return'));
const back = (w, depositId, over = {}, orgId) => returnDeposit(w.out(orgId), { userId: 'u-founder', depositId, notAnExchange: true, ...over });

/** A stranger's 250 USDC, held. */
async function held(options) {
  const w = await savedWorld(options);
  const { deposit, sender } = await w.deliver({ amount: 250_000_000n });
  assert.equal(deposit.status, 'held');
  return { w, deposit, sender };
}

test('two owners sign, the money goes to the wallet it came from, and it no longer counts as held', async () => {
  const { w, deposit, sender } = await held();
  assert.equal((await spendableNow(w.out())).heldMinor, 250_000_000n);
  const [before] = await listDepositsWithReturns(w.funding());
  assert.deepEqual(before.back, { can: true, why: null, open: null });

  const made = await back(w, deposit.id);
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.equal(made.created, true);
  assert.match(made.request.summaryText.headline, /Send 250(\.00)? USDC back to where it came from/);
  assert.deepEqual(sentBy(await readSigningRequest(w.db, 'acme', made.request.id)), { recipient: sender, amountMinor: 250_000_000n });
  const [open] = await listDepositsWithReturns(w.funding());
  assert.equal(open.back.can, false);
  assert.deepEqual(open.back.open, { id: made.request.id, status: 'awaiting_signatures' });

  assert.equal((await w.sign('u-founder', made.request)).ok, true);
  assert.equal((await deposits(w))[0].status, 'held', 'one signature is not enough');
  const last = await w.sign('u-two', made.request);
  assert.equal(last.ok, true, JSON.stringify(last));
  const [row] = await deposits(w);
  assert.equal(row.status, 'returned');
  assert.ok(row.returnedDigest);
  assert.ok(row.returnedAt);
  assert.deepEqual(await spendableNow(w.out()), { ok: true, minor: 0n, heldMinor: 0n });

  // Asking again shows what was done, and sends nothing.
  const again = await back(w, deposit.id);
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(again.created, false);
  assert.equal(again.deposit.status, 'returned');
  assert.equal((await requests(w)).length, 1);
});

test('the owner says it is not at an exchange, and a known exchange address is refused even then', async () => {
  const { w, deposit, sender } = await held();
  for (const notAnExchange of [undefined, false, 'true', 1]) assert.equal((await back(w, deposit.id, { notAnExchange })).code, 'confirm_not_exchange');
  assert.equal((await requests(w)).length, 0);
  await w.db.insert(schema.suppliers).values({ id: 'sup-ex', orgId: 'acme', name: 'Kedai Kopi', country: 'MY', deliveryKind: 'EXCHANGE', exchangeId: 'hata', depositNetwork: 'SUI', walletAddress: sender.toUpperCase().replace('0X', '0x') });
  assert.equal((await back(w, deposit.id)).code, 'exchange_address');
  assert.equal((await requests(w)).length, 0);
});

test('money from a blocked wallet is never sent back: not when it lands, not when screening turns later', async () => {
  const w = await savedWorld();
  const { deposit } = await w.deliver({ sender: deadAddr(), amount: 250_000_000n });
  assert.equal(deposit.status, 'blocked');
  assert.equal((await back(w, deposit.id)).code, 'blocked');
  const [view] = await listDepositsWithReturns(w.funding());
  assert.equal(view.back.can, false);
  assert.match(view.back.why, /never sent back/);

  // Clear when it landed, blocked when the owner asks: it becomes blocked and stays.
  const turned = await w.deliver({ amount: 300_000_000n });
  w.verdicts.set(turned.sender.toLowerCase(), 'BLOCK');
  assert.equal((await back(w, turned.deposit.id)).code, 'blocked');
  assert.equal((await deposits(w)).find((d) => d.id === turned.deposit.id).status, 'blocked');
  assert.equal((await requests(w)).length, 0);
});

test('screening that turns after the first signature stops the last one', async () => {
  const { w, deposit, sender } = await held();
  const made = await back(w, deposit.id);
  assert.equal((await w.sign('u-founder', made.request)).ok, true);
  w.verdicts.set(sender.toLowerCase(), 'BLOCK');
  // The address is screened again before the second owner signs, as it is for any payment to it.
  w.advance(1_000);
  await screenRecipient({ db: w.db, kyt: w.out().kyt, orgId: 'acme', now: w.now }, { kind: 'wallet_recipient', chain: 'SUI', address: sender, requestedBy: 'u-founder' });
  const late = await w.sign('u-two', made.request);
  assert.equal(late.ok, false);
  assert.equal(late.code, 'address_blocked');
  assert.equal((await deposits(w))[0].status, 'held');
  assert.equal((await deposits(w))[0].returnedDigest, null);
});

test('what cannot be sent back says why: dust, a check by a person, another coin, another business', async () => {
  const w = await savedWorld();
  const dust = await w.deliver({ amount: 999_999n });
  assert.equal((await back(w, dust.deposit.id)).code, 'amount_too_small');
  const looked = await w.deliver({ sender: beefAddr(), amount: 5_000_000n });
  assert.equal((await back(w, looked.deposit.id)).code, 'under_review');
  const other = await w.deliver({ amount: 5_000_000n, coinType: w.funding().coinTypes.USDT });
  assert.equal((await back(w, other.deposit.id)).code, 'not_usdc');
  const fine = await w.deliver({ amount: 5_000_000n });
  assert.equal((await back(w, fine.deposit.id, { userId: 'u-north' }, 'northwind')).code, 'not_found');
  w.settings.company = { ok: false, reason: 'Splashz paused your account.' };
  assert.equal((await back(w, fine.deposit.id)).code, 'kyb_not_active');
  w.settings.company = { ok: true };
  w.verdicts.set(fine.sender.toLowerCase(), 'down');
  assert.equal((await back(w, fine.deposit.id)).ok, false, 'no answer from screening is not a yes');
  assert.equal((await requests(w)).length, 0);
});

test('money that may be a swap route’s delivery is not handed back to the route', async () => {
  const w = await savedWorld();
  const at = w.now();
  await w.db.insert(schema.fundingIntents).values({
    id: 'fint_route', orgId: 'acme', clientKey: 'near-key-0000000001', channel: 'swap', provider: 'near_intents', asset: 'USDC', purpose: 'top_up', status: 'awaiting_funds', amountMinor: 250_000_000n,
    walletAddress: w.wallet, quote: { arrivesMinMinor: '248000000' }, createdBy: 'u-founder', expiresAt: new Date(at.getTime() + 3_600_000), createdAt: new Date(at.getTime() - 60_000), updatedAt: at,
  });
  const { deposit } = await w.deliver({ amount: 249_000_000n });
  assert.equal(deposit.status, 'held');
  assert.equal((await back(w, deposit.id)).code, 'maybe_route_delivery');
  // A deposit of quite another size is not that delivery.
  const small = await w.deliver({ amount: 20_000_000n });
  assert.equal((await back(w, small.deposit.id)).ok, true);
});

test('while it is being sent back, proving the wallet it came from does not release it', async () => {
  const w = await savedWorld();
  const k = w.newKey();
  const { deposit } = await w.deliver({ sender: k.toSuiAddress(), amount: 250_000_000n });
  const made = await back(w, deposit.id);
  assert.equal(made.ok, true, JSON.stringify(made));
  await w.saveSui('u-two', k, 'Our own wallet after all');
  await recheckDeposit(w.funding(), deposit.id);
  assert.equal((await deposits(w))[0].status, 'held', 'or the same money could be spent and sent back');
  assert.equal((await spendableNow(w.out())).minor, 0n);
  // The request is given up: the wallet is proven, so the money is the business's to use.
  await w.db.update(schema.walletSigningRequests).set({ status: 'cancelled' }).where(eq(schema.walletSigningRequests.id, made.request.id));
  await recheckDeposit(w.funding(), deposit.id);
  assert.equal((await deposits(w))[0].status, 'cleared');
  assert.equal((await back(w, deposit.id)).code, 'not_held');
});

test('two owners at once make one request, and a deposit is sent back once', async () => {
  const { w, deposit } = await held();
  const both = await Promise.all([back(w, deposit.id), back(w, deposit.id, { userId: 'u-two' })]);
  assert.ok(both.every((r) => r.ok), JSON.stringify(both.map((r) => r.code ?? 'ok')));
  assert.equal(both[0].request.id, both[1].request.id);
  assert.equal((await requests(w)).length, 1);
  for (const u of ['u-founder', 'u-two']) assert.equal((await w.sign(u, both[0].request)).ok, true);
  assert.equal((await w.sign('u-three', both[0].request)).ok, false, 'finished');
  const stored = await readSigningRequest(w.db, 'acme', both[0].request.id);
  assert.equal((await depositReturnBeforeSign(w.out(), { ...stored, id: 'another' })).code, 'already_sent');
  assert.equal(await settleReturnedDeposits(w.db, { now: w.now() }), 0, 'settling again changes nothing');
});

test('a request that pays someone else, or another amount, is never signed; nor one that would use other money', async () => {
  const { w, deposit, sender } = await held();
  const made = await back(w, deposit.id);
  const stored = await readSigningRequest(w.db, 'acme', made.request.id);
  assert.equal(await depositReturnBeforeSign(w.out(), stored), null, 'as made, it is fine');
  const paying = (recipient, amountMinor) => ({
    ...stored,
    summary: { ...stored.summary, description: { ...stored.summary.description, actions: stored.summary.description.actions.map((a) => (a.type === 'send_funds' && a.recipient === sender ? { ...a, recipient, amountMinor } : a)) } },
  });
  assert.equal((await depositReturnBeforeSign(w.out(), paying(clearAddr(), '250000000'))).code, 'return_changed');
  assert.equal((await depositReturnBeforeSign(w.out(), paying(sender, '250000001'))).code, 'return_changed');
  assert.equal((await depositReturnBeforeSign(w.out('northwind'), stored)).code, 'not_found');

  // Some of the held money is gone from the wallet: sending all of this back would use somebody else's.
  await w.deliver({ amount: 100_000_000n });
  const b = w.balances.get(w.wallet);
  w.balances.set(w.wallet, { ...b, addressBalanceMinor: b.addressBalanceMinor - 1n });
  assert.equal((await depositReturnBeforeSign(w.out(), stored)).code, 'held_money_short');
});

test('a stopped business account sends nothing back: not made, and not signed when the stop comes in between', async () => {
  const { w, deposit } = await held();
  const read = w.ctx.readAccount;
  const as = (over) => { w.ctx.readAccount = async () => ({ ...(await read()), ...over }); };
  as({ frozen: true });
  assert.equal((await back(w, deposit.id)).code, 'account_stopped');
  assert.equal((await requests(w)).length, 0);
  w.ctx.readAccount = read;
  const made = await back(w, deposit.id);
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.equal((await w.sign('u-founder', made.request)).ok, true);
  as({ frozen: true });
  assert.equal((await w.sign('u-two', made.request)).code, 'account_stopped');
  as({ adminFrozen: true });
  assert.equal((await w.sign('u-two', made.request)).code, 'held_by_splashz');
  assert.equal((await deposits(w))[0].status, 'held');
});
