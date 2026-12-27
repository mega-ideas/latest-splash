import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { fromBase64 } from '@mysten/sui/utils';

import { ACCOUNT, expect, world } from './fixtures/wallet-world.mjs';
import { askToLift, askToStop, stopView } from '../lib/server/account-stop.ts';
import { startBusinessWallet } from '../lib/server/business-wallet.ts';
import { MONEY_PURPOSES } from '../lib/server/company-gate.ts';
import { accountFreezeTx } from '../lib/server/sui-v2-builders.ts';
import { signingInbox, submitPartialSignature } from '../lib/server/wallet-signing.ts';
import { describeWalletTransaction } from '../lib/wallet/wallet-tx-describe.ts';

const sign = async (key, view) => (await key.keypair.signTransaction(fromBase64(view.transactionBytes))).signature;
const by = async (w, who, view) =>
  submitPartialSignature(w.signing, { orgId: 'acme', userId: `u-${who}`, id: view.id, signature: await sign(w.keys[who], view), digest: view.digest });
const owner = (w, who) => ({ userId: `u-${who}`, publicKey: w.keys[who].publicKey, address: w.keys[who].address, founder: who === 'founder' });
const ask = async (w, who) => ({ orgId: 'acme', userId: `u-${who}`, account: await w.ctx.readAccount(), me: owner(w, who) });

async function withWallet() {
  const w = await world();
  const started = await startBusinessWallet(w.ctx, { orgId: 'acme', requestedBy: 'u-founder', founder: { userId: 'u-founder', passkeyPublicKey: w.keys.founder.publicKey }, owners: w.owners });
  await by(w, 'founder', started.request);
  const [register] = await signingInbox(w.signing, { orgId: 'acme', userId: 'u-two' });
  await by(w, 'two', register);
  assert.equal((await by(w, 'three', register)).request.status, 'executed');
  return w;
}

test('one owner stops the account alone, and one owner alone cannot lift it', async () => {
  const w = await withWallet();
  const stop = await askToStop(w.ctx, await ask(w, 'two'));
  assert.equal(stop.ok, true, JSON.stringify(stop));
  assert.equal(stop.request.purpose, 'freeze_account');
  assert.equal((await by(w, 'two', stop.request)).request.status, 'executed');
  assert.equal(w.model.state.frozen, true);
  assert.equal(stopView(await w.ctx.readAccount(), owner(w, 'two'), true).state, 'stopped');
  assert.equal((await askToStop(w.ctx, await ask(w, 'three'))).code, 'already_stopped');

  const lift = await askToLift(w.ctx, w.db, await ask(w, 'three'));
  assert.equal(lift.ok, true, JSON.stringify(lift));
  assert.equal((await by(w, 'three', lift.request)).request.status, 'collecting');
  assert.equal(w.model.state.frozen, true, 'one signature is not enough');
  assert.equal((await by(w, 'founder', lift.request)).request.status, 'executed');
  assert.equal(w.model.state.frozen, false);
  assert.equal((await askToLift(w.ctx, w.db, await ask(w, 'three'))).code, 'not_stopped');
});

test('another owner asking first, or a spent network-fee allowance, never keeps an owner from stopping', async () => {
  const w = await withWallet();
  w.signing.sponsorDailyBudgetMist = 1n;
  const first = await askToStop(w.ctx, await ask(w, 'two'));
  const second = await askToStop(w.ctx, await ask(w, 'three'));
  assert.equal(first.ok && second.ok, true, JSON.stringify([first, second]));
  assert.notEqual(first.request.id, second.request.id);
  assert.equal((await by(w, 'two', second.request)).ok, false, 'a stop is signed by the owner who asked for it');
  assert.equal((await by(w, 'three', second.request)).request.status, 'executed');
});

test('somebody who is not an owner on Sui, or has no passkey, is told why', async () => {
  const w = await withWallet();
  const account = await w.ctx.readAccount();
  assert.deepEqual(stopView(account, undefined, true).canStop, false);
  assert.match(stopView(account, undefined, true).whyNot, /passkey/);
  assert.match(stopView(account, owner(w, 'north'), true).whyNot, /not an owner/);
  assert.equal(stopView(account, owner(w, 'two'), false).canStop, false);
  assert.equal((await askToStop(w.ctx, { ...(await ask(w, 'two')), me: owner(w, 'north') })).code, 'cannot_stop');
});

test('a stop by Splashz is shown as one, and no owner is offered to lift it', async () => {
  const w = await withWallet();
  w.model.state.adminFrozen = true;
  assert.equal(stopView(await w.ctx.readAccount(), owner(w, 'two'), true).state, 'held');
  assert.equal((await askToLift(w.ctx, w.db, await ask(w, 'two'))).code, 'held_by_splashz');
  assert.equal(stopView({ ...(await w.ctx.readAccount()), adminFrozen: undefined, frozen: undefined }, owner(w, 'two'), true).state, 'unknown');
});

test('before there is a wallet, an owner stops and lifts alone', async () => {
  const w = await world();
  const stop = await askToStop(w.ctx, await ask(w, 'founder'));
  assert.equal((await by(w, 'founder', stop.request)).request.status, 'executed');
  const lift = await askToLift(w.ctx, w.db, await ask(w, 'founder'));
  assert.equal((await by(w, 'founder', lift.request)).request.status, 'executed');
  assert.equal(w.model.state.frozen, false);
});

test('the bytes are one command on this account and nothing else, and a business that may not pay can still stop', async () => {
  const w = await world();
  for (const change of ['freeze_account', 'unfreeze_account']) {
    const bytes = await accountFreezeTx(w.ctx.chain, { sender: w.keys.founder.address, account: w.ctx.account, change, gas: await w.sponsor.gasFor() });
    assert.deepEqual(describeWalletTransaction(bytes, expect).actions, [{ type: change }]);
    const other = await accountFreezeTx(w.ctx.chain, { sender: w.keys.founder.address, account: { ...w.ctx.account, objectId: ACCOUNT.replace(/.$/, (c) => (c === '1' ? '2' : '1')) }, change, gas: await w.sponsor.gasFor() });
    assert.throws(() => describeWalletTransaction(other, expect));
    assert.equal(MONEY_PURPOSES.has(change), false);
  }
  const route = await readFile(new URL('../app/api/wallet/business/stop/route.ts', import.meta.url), 'utf8');
  assert.match(route, /requireOwner\(route/);
  assert.doesNotMatch(route, /body\.orgId|refuseUnlessCompanyApproved/);
});
