/**
 * Continue setup (20 Dec 2026): a wallet step executed and the step after it
 * was never opened (the founder's nomination landed, the registration was
 * refused unseen). An owner opens it again from the Wallet page.
 *
 * Driven end to end on the wallet test world (PGlite, software passkeys, a
 * model chain). Nothing reaches a network, and nothing is signed for any
 * network.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { fromBase64 } from '@mysten/sui/utils';

import { startBusinessWallet } from '../lib/server/business-wallet.ts';
import { resumeWalletSteps, stalledStepOf } from '../lib/server/wallet-continue.ts';
import { stalledWalletStep } from '../lib/wallet/wallet-steps.ts';
import { cancelSigningRequest, signingInbox, submitPartialSignature } from '../lib/server/wallet-signing.ts';
import { world } from './fixtures/wallet-world.mjs';

async function sign(passkey, view) {
  return (await passkey.keypair.signTransaction(fromBase64(view.transactionBytes))).signature;
}

/** The founder nominates the wallet, and the step after it is NOT opened (as when it was refused). */
async function nominatedWithoutRegistration() {
  const w = await world();
  w.signing.onExecuted = async () => {};
  const started = await startBusinessWallet(w.ctx, { orgId: 'acme', requestedBy: 'u-founder', founder: { userId: 'u-founder', passkeyPublicKey: w.keys.founder.publicKey }, owners: w.owners });
  assert.equal(started.ok, true, JSON.stringify(started));
  const done = await submitPartialSignature(w.signing, { orgId: 'acme', userId: 'u-founder', id: started.request.id, signature: await sign(w.keys.founder, started.request), digest: started.request.digest });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(done.request.status, 'executed');
  return w;
}

test('a nomination that executed with no registration after it is stalled, and Continue setup opens the registration for the owners', async () => {
  const w = await nominatedWithoutRegistration();
  assert.deepEqual(await signingInbox(w.signing, { orgId: 'acme', userId: 'u-two' }), [], 'nothing waits: the business is stuck between steps');
  const stalled = await stalledStepOf(w.db, 'acme');
  assert.equal(stalled?.purpose, 'nominate_wallet');
  assert.equal(stalled?.next, 'register_wallet');

  const resumed = await resumeWalletSteps(w.ctx, w.db, 'acme');
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.request.purpose, 'register_wallet');
  assert.equal(resumed.request.threshold, 2, 'the owners still sign it, two of three');
  const inbox = await signingInbox(w.signing, { orgId: 'acme', userId: 'u-two' });
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].id, resumed.request.id);
  assert.equal(await stalledStepOf(w.db, 'acme'), null, 'once it is open, nothing is stalled');
  await w.client.close();
});

test('Continue setup is idempotent: run twice, it opens one registration and refuses the second', async () => {
  const w = await nominatedWithoutRegistration();
  const first = await resumeWalletSteps(w.ctx, w.db, 'acme');
  assert.equal(first.ok, true, JSON.stringify(first));
  const second = await resumeWalletSteps(w.ctx, w.db, 'acme');
  assert.equal(second.ok, false);
  assert.equal(second.status, 409);
  assert.equal((await signingInbox(w.signing, { orgId: 'acme', userId: 'u-three' })).length, 1, 'one request, never two');
  await w.client.close();
});

test('a registration that was withdrawn leaves the step stalled again, so setup can continue', async () => {
  const w = await nominatedWithoutRegistration();
  const opened = await resumeWalletSteps(w.ctx, w.db, 'acme');
  assert.equal(opened.ok, true);
  const cancelled = await cancelSigningRequest(w.signing, { orgId: 'acme', userId: 'u-founder', id: opened.request.id });
  assert.equal(cancelled.ok, true, JSON.stringify(cancelled));
  assert.equal((await stalledStepOf(w.db, 'acme'))?.next, 'register_wallet');
  const again = await resumeWalletSteps(w.ctx, w.db, 'acme');
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.notEqual(again.request.id, opened.request.id);
  await w.client.close();
});

test('with nothing executed, or with every step followed, there is nothing to continue', async () => {
  const w = await world();
  assert.equal(await stalledStepOf(w.db, 'acme'), null);
  const refused = await resumeWalletSteps(w.ctx, w.db, 'acme');
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'nothing_to_continue');
  await w.client.close();
});

test('another business is never continued: the steps read are the org’s own', async () => {
  const w = await nominatedWithoutRegistration();
  assert.equal(await stalledStepOf(w.db, 'northwind'), null);
  const refused = await resumeWalletSteps(w.ctx, w.db, 'northwind');
  assert.equal(refused.ok, false);
  await w.client.close();
});

test('the selector: the newest executed step decides, a closed follow-up does not count, a cancelled rotation is not stalled', () => {
  const at = (m) => new Date(Date.UTC(2026, 11, 20, 8, m));
  const nominate = { id: 'a', purpose: 'nominate_wallet', status: 'executed', nextStep: { purpose: 'register_wallet' }, createdAt: at(0) };
  assert.equal(stalledWalletStep([nominate])?.request.id, 'a');
  assert.equal(stalledWalletStep([nominate, { id: 'b', purpose: 'register_wallet', status: 'collecting', nextStep: null, createdAt: at(1) }]), null);
  assert.equal(stalledWalletStep([nominate, { id: 'b', purpose: 'register_wallet', status: 'executed', nextStep: null, createdAt: at(1) }]), null);
  assert.equal(stalledWalletStep([nominate, { id: 'b', purpose: 'register_wallet', status: 'expired', nextStep: null, createdAt: at(1) }])?.next, 'register_wallet');
  const rotate = { id: 'r', purpose: 'rotate_wallet', status: 'executed', nextStep: { purpose: 'confirm_wallet_rotation' }, createdAt: at(5) };
  assert.equal(stalledWalletStep([nominate, rotate])?.request.id, 'r', 'the newest executed step is the one followed up');
  assert.equal(stalledWalletStep([rotate, { id: 'c', purpose: 'cancel_wallet_rotation', status: 'executed', nextStep: null, createdAt: at(6) }]), null);
  assert.equal(stalledWalletStep([{ ...nominate, nextStep: { purpose: 'spend_reissue' } }]), null, 'a follow-up that is not the wallet’s is not continued here');
});

test('the route takes the org from the session, only an owner continues, and it is rate limited', () => {
  const route = readFileSync(new URL('../app/api/wallet/business/continue/route.ts', import.meta.url), 'utf8');
  assert.match(route, /walletRoute\(request\)/);
  assert.match(route, /requireOwner\(route, /);
  assert.match(route, /limitWalletRequests\(route\)/);
  assert.doesNotMatch(route, /request\.json|readJsonBody|searchParams/, 'nothing about the step is read from the request');
});
