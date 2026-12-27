/**
 * Opening the business's account on Sui (v2 §4.1, step zero;
 * lib/server/business-account-opening.ts).
 *
 * The founder signs `business_account::submit_application` with their own
 * passkey, so the account's owner is the founder; Splash only sponsors the
 * gas. The server records the account the transaction created, once, and
 * then asks Splash's AdminCap to mark it verified; if that fails, the id is
 * kept and the owners can retry.
 *
 * PGlite with every migration, real SIP-9 passkey signatures from software
 * keys, and the model chain (tests/fixtures/wallet-world.mjs). Nothing
 * reaches a network, and nothing is signed for any network.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { Transaction, TransactionDataBuilder } from '@mysten/sui/transactions';
import { fromBase64, normalizeSuiAddress } from '@mysten/sui/utils';
import { eq } from 'drizzle-orm';

import * as schema from '../lib/db/schema.ts';
import {
  accountOpeningView,
  finishAccountOpening,
  NO_ACCOUNT_ID,
  openBusinessAccount,
  openedAccountId,
  VERIFY_PENDING,
  verifyOpenedAccount,
} from '../lib/server/business-account-opening.ts';
import { fromHex, registrationCommitment, toHex } from '../lib/evidence/commitment.ts';
import { nominateWalletTx, submitApplicationTx } from '../lib/server/sui-v2-builders.ts';
import { buildWalletOverview, overviewWithoutAccount } from '../lib/server/wallet-overview.ts';
import { openSigningRequest, submitPartialSignature } from '../lib/server/wallet-signing.ts';
import { listSigningRequests } from '../lib/server/wallet-signing-store.ts';
import { describeWalletTransaction } from '../lib/wallet/wallet-tx-describe.ts';

import { ACCOUNT, chainCfg, CORE, expect, world } from './fixtures/wallet-world.mjs';
import { passkeySuiKey } from '../lib/server/business-wallet.ts';

const OPENED = '0x' + 'ab'.repeat(32);
const OTHER = '0x' + 'ba'.repeat(32);
const REG = '202301234567 (1234567-X)';
const REF = `splash-registration:${'a1'.repeat(32)}`;
const KYB = `splash-ref:${'b2'.repeat(16)}`;
const openingExpect = { ...expect, accountId: NO_ACCOUNT_ID };

async function sign(passkey, view) {
  return (await passkey.keypair.signTransaction(fromBase64(view.transactionBytes))).signature;
}

/**
 * The acme world, before it has an account: founder (first owner) with a
 * passkey on file, a registration number, KYB ACTIVE unless told otherwise,
 * and a model chain that records the account `submit_application` creates.
 */
async function opening({ kyb = 'ACTIVE', founderPasskey = true, registration = REG, verifyFails = 0, approvedCase = true } = {}) {
  const w = await world();
  await w.db.update(schema.organizations).set({ registrationNumber: registration, suiBusinessAccountId: null }).where(eq(schema.organizations.id, 'acme'));
  if (founderPasskey) {
    await w.db.insert(schema.passkeyCredentials).values({ id: 'pk-founder', userId: 'u-founder', credentialId: 'cred-founder', publicKey: w.keys.founder.publicKey, suiAddress: w.keys.founder.address, rpId: 'localhost' });
  }
  await w.db.insert(schema.passkeyCredentials).values({ id: 'pk-two', userId: 'u-two', credentialId: 'cred-two', publicKey: w.keys.two.publicKey, suiAddress: w.keys.two.address, rpId: 'localhost' });
  if (approvedCase) {
    await w.db.insert(schema.kybCases).values({ id: 'kyb-acme', orgId: 'acme', businessName: 'Acme Trading', registrationNumber: REG, state: 'APPROVED', riskTier: 'TIER_2' });
  }
  const accounts = new Map();
  const verifyCalls = [];
  let failures = verifyFails;
  const state = { kyb };
  const signing = { ...w.signing, expect: openingExpect };
  const deps = {
    db: w.db,
    signing,
    corePackageId: CORE,
    corePackageOriginalId: CORE,
    rpId: 'localhost',
    kybState: async () => state.kyb,
    activateKyb: async () => {
      if (state.kyb !== 'KYB_ADMIN_APPROVED') throw new Error('the business changed state while this was decided');
      state.kyb = 'ACTIVE';
      state.activations = (state.activations ?? 0) + 1;
    },
    // What the chain saw: one ApplicationReceived per submit_application that landed, the founder as owner.
    readEvents: async (digest) => {
      const landed = w.executed.find((e) => TransactionDataBuilder.getDigestFromBytes(e.bytes) === digest);
      if (!landed) return null;
      const d = describeWalletTransaction(landed.bytes, openingExpect);
      if (!d.actions.some((a) => a.type === 'submit_application')) return [];
      accounts.set(OPENED, accounts.get(OPENED) ?? { owner: d.sender, verified: false });
      return [{ eventType: `${CORE}::business_account::ApplicationReceived`, json: { business_account_id: OPENED, owner: d.sender } }];
    },
    readAccount: async (id) => accounts.get(normalizeSuiAddress(id)) ?? null,
    verifyOnChain: async (input) => {
      verifyCalls.push(input);
      if (failures > 0) {
        failures -= 1;
        throw new Error('the operator holds no AdminCap here');
      }
      const a = accounts.get(normalizeSuiAddress(input.businessAccountId));
      if (a.verified) throw new Error('MoveAbort(E_ALREADY_VERIFIED)');
      a.verified = true;
      return { digest: 'verify-digest' };
    },
    log: () => {},
  };
  signing.onExecuted = async (request) => {
    if (request.purpose === 'open_business_account') await finishAccountOpening(deps, request);
  };
  const orgAccountId = async () => (await w.db.select({ id: schema.organizations.suiBusinessAccountId }).from(schema.organizations).where(eq(schema.organizations.id, 'acme')))[0].id;
  return { w, deps, accounts, verifyCalls, state, orgAccountId };
}

const founder = { orgId: 'acme', userId: 'u-founder', role: 'OWNER' };

/* ── The bytes ────────────────────────────────────────────────────────── */

test('the builder calls submit_application with the company commitment, the random reference and the clock, sent by the founder, gas by the sponsor', async () => {
  const { w } = await opening();
  const gas = await w.sponsor.gasFor();
  const bytes = await submitApplicationTx({ corePackageId: CORE }, { founder: w.keys.founder.address, registrationRef: REF, kybRef: KYB, gas });
  const d = describeWalletTransaction(bytes, openingExpect);
  assert.equal(d.sender, normalizeSuiAddress(w.keys.founder.address), 'the founder sends it, so the founder becomes the owner');
  assert.deepEqual(d.actions, [{ type: 'submit_application', registrationRef: REF, kybRef: KYB }]);
  const data = Transaction.from(bytes).getData();
  assert.equal(normalizeSuiAddress(data.gasData.owner), normalizeSuiAddress(w.sponsor.address), 'Splash pays the gas from its own balance');
  const call = data.commands[0].MoveCall;
  assert.equal(`${normalizeSuiAddress(call.package)}::${call.module}::${call.function}`, `${normalizeSuiAddress(CORE)}::business_account::submit_application`);
  assert.equal(call.arguments.length, 3);
  for (const registrationRef of ['', '  ', REG, `splash-registration:${REG}`, `${REF}0`]) {
    await assert.rejects(async () => submitApplicationTx({ corePackageId: CORE }, { founder: w.keys.founder.address, registrationRef, kybRef: KYB, gas }), /never the registration number/, registrationRef);
  }
  for (const kybRef of ['', 'splash-kyb:org-acme-com', 'splash-kyb-case:kyb-acme', `${KYB}0`]) {
    await assert.rejects(async () => submitApplicationTx({ corePackageId: CORE }, { founder: w.keys.founder.address, registrationRef: REF, kybRef, gas }), /random reference/, kybRef);
  }
  await w.client.close();
});

test('a request to open an account carries exactly the business’s two references, and nothing else', async () => {
  const { w } = await opening();
  const signing = { ...w.signing, expect: openingExpect };
  const bytes = await submitApplicationTx({ corePackageId: CORE }, { founder: w.keys.founder.address, registrationRef: `splash-registration:${'cc'.repeat(32)}`, kybRef: KYB, gas: await w.sponsor.gasFor() });
  const refused = await openSigningRequest(signing, {
    orgId: 'acme', requestedBy: 'u-founder', purpose: 'open_business_account', dedupeKey: 'account:open', transactionBytes: bytes,
    signer: { kind: 'single', userId: 'u-founder', publicKey: passkeySuiKey(w.keys.founder.publicKey).suiKey },
    gasMode: 'sponsored', application: { registrationRef: REF, kybRef: KYB },
  });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /company reference/);
  // A wallet command built for a real account cannot be read through the opening path: it names an account the opening deps do not.
  const nominate = await nominateWalletTx(chainCfg, { founder: w.keys.founder.address, account: { objectId: ACCOUNT, initialSharedVersion: 9 }, wallet: w.keys.two.address, singleSigner: false, gas: await w.sponsor.gasFor() });
  assert.throws(() => describeWalletTransaction(nominate, openingExpect));
  await w.client.close();
});

/* ── Nothing on chain names the company ───────────────────────────────── */

const references = async (w) => (await w.db.select().from(schema.businessAccountReferences))[0];

test('the transaction never holds the registration number, the business id or the case id; Splash can still prove which company it is', async () => {
  const { w, deps } = await opening();
  const opened = await openBusinessAccount(deps, founder);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const bytes = fromBase64(opened.request.transactionBytes);
  const text = Buffer.from(bytes).toString('latin1').toLowerCase();
  for (const secret of [REG, '202301234567', '1234567-x', 'acme', 'kyb-case', 'kyb-acme']) assert.ok(!text.includes(secret.toLowerCase()), secret);
  // Nor does what the founder is shown, or what the request keeps.
  const stored = (await listSigningRequests(w.db, 'acme'))[0];
  assert.ok(!JSON.stringify(stored.summary).includes('202301234567'));

  const [action] = describeWalletTransaction(bytes, openingExpect).actions;
  const kept = await references(w);
  assert.equal(action.registrationRef, kept.registrationRef);
  assert.equal(action.kybRef, kept.kybRef);
  const again = registrationCommitment({ orgId: 'acme', registrationNumber: REG, kybRecord: 'kyb-case:kyb-acme' }, fromHex(kept.salt));
  assert.equal(action.registrationRef, `splash-registration:${toHex(again)}`, 'the kept salt and number reproduce it');
  assert.notEqual(toHex(registrationCommitment({ orgId: 'acme', registrationNumber: '202301234568', kybRecord: 'kyb-case:kyb-acme' }, fromHex(kept.salt))), toHex(again), 'another number does not');
  assert.ok(!text.includes(kept.salt), 'the salt stays with Splash');
  await w.client.close();
});

test('a retry carries the same references; a corrected number before the account exists gets a fresh pair and salt', async () => {
  const { w, deps } = await opening();
  const execute = deps.signing.chain.execute;
  deps.signing.chain = { ...deps.signing.chain, execute: async () => { throw new Error('Transaction validator signing failed: Invalid user signature'); } };
  const failOnce = async () => {
    const opened = await openBusinessAccount(deps, founder);
    assert.equal(opened.ok, true, JSON.stringify(opened));
    await submitPartialSignature(deps.signing, { orgId: 'acme', userId: 'u-founder', id: opened.request.id, signature: await sign(w.keys.founder, opened.request), digest: opened.request.digest });
    return references(w);
  };
  const first = await failOnce();
  const second = await failOnce();
  assert.deepEqual([second.registrationRef, second.kybRef, second.salt], [first.registrationRef, first.kybRef, first.salt]);
  await w.db.update(schema.organizations).set({ registrationNumber: '202309999999' }).where(eq(schema.organizations.id, 'acme'));
  const third = await failOnce();
  assert.equal(third.registrationNumber, '202309999999');
  for (const k of ['registrationRef', 'kybRef', 'salt']) assert.notEqual(third[k], first[k], k);
  deps.signing.chain = { ...deps.signing.chain, execute };
  await w.client.close();
});

test('two opens at once end on one pair of references', async () => {
  const { w, deps } = await opening();
  const [a, b] = await Promise.all([openBusinessAccount(deps, founder), openBusinessAccount(deps, founder)]);
  assert.equal(a.ok && b.ok, true, JSON.stringify([a, b]));
  assert.equal(a.request.id, b.request.id);
  const [action] = describeWalletTransaction(fromBase64(a.request.transactionBytes), openingExpect).actions;
  assert.equal(action.registrationRef, (await references(w)).registrationRef);
  await w.client.close();
});

test('migration 0099 closes a request that still waits with the real number in it, and touches no other', async () => {
  const { w, deps } = await opening();
  const opened = await openBusinessAccount(deps, founder);
  const [row] = await w.db.select().from(schema.walletSigningRequests);
  await w.db.insert(schema.walletSigningRequests).values({ ...row, id: 'other', purpose: 'wallet_payment', dedupeKey: 'other', txDigest: 'other' });
  const sql = await readFile(new URL('../drizzle/0099_business_account_references.sql', import.meta.url), 'utf8');
  await w.client.exec(sql.split('--> statement-breakpoint').at(-1));
  const after = Object.fromEntries((await w.db.select().from(schema.walletSigningRequests)).map((r) => [r.id, r.status]));
  assert.deepEqual(after, { [opened.request.id]: 'expired', other: 'collecting' });
  const again = await openBusinessAccount(deps, founder);
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.notEqual(again.request.id, opened.request.id);
  await w.client.close();
});

/* ── Who may open it ──────────────────────────────────────────────────── */

test('only an owner, and of the owners only the founder, opens the account', async () => {
  const { w, deps } = await opening();
  const member = await openBusinessAccount(deps, { orgId: 'acme', userId: 'u-two', role: 'MEMBER' });
  assert.equal(member.code, 'not_owner');
  assert.equal(member.status, 403);
  const otherOwner = await openBusinessAccount(deps, { orgId: 'acme', userId: 'u-two', role: 'OWNER' });
  assert.equal(otherOwner.code, 'not_the_founder');
  assert.match(otherOwner.error, /u-founder/, 'it names who opens it');
  assert.equal((await listSigningRequests(w.db, 'acme')).length, 0, 'nothing was opened');
  await w.client.close();
});

test('the founder needs a passkey on this site, a registration number, and a complete business check', async () => {
  for (const [opts, code] of [[{ founderPasskey: false }, 'no_founder_passkey'], [{ registration: null, approvedCase: false }, 'no_registration_number'], [{ kyb: 'KYB_SUBMITTED' }, 'kyb_not_active']]) {
    const { w, deps } = await opening(opts);
    const r = await openBusinessAccount(deps, founder);
    assert.equal(r.ok, false, code);
    assert.equal(r.code, code);
    assert.equal((await listSigningRequests(w.db, 'acme')).length, 0);
    await w.client.close();
  }
});

test('the founder’s passkey is the only signer: another owner’s signature is refused', async () => {
  const { w, deps, orgAccountId } = await opening();
  const opened = await openBusinessAccount(deps, founder);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const view = opened.request;
  assert.equal(normalizeSuiAddress(describeWalletTransaction(fromBase64(view.transactionBytes), openingExpect).sender), normalizeSuiAddress(w.keys.founder.address));
  const wrong = await submitPartialSignature(deps.signing, { orgId: 'acme', userId: 'u-two', id: view.id, signature: await sign(w.keys.two, view), digest: view.digest });
  assert.equal(wrong.ok, false);
  const forged = await submitPartialSignature(deps.signing, { orgId: 'acme', userId: 'u-founder', id: view.id, signature: await sign(w.keys.two, view), digest: view.digest });
  assert.equal(forged.ok, false, 'a key that is not the founder’s is refused even under the founder’s session');
  assert.equal(w.executed.length, 0, 'nothing was sent');
  assert.equal(await orgAccountId(), null);
  await w.client.close();
});

/* ── Open, record, verify ─────────────────────────────────────────────── */

test('the founder signs; the server records the account it created, marks it verified with the case’s risk score, and the page moves on', async () => {
  const { w, deps, accounts, verifyCalls, orgAccountId } = await opening();
  assert.equal((await accountOpeningView(deps, founder)).stage, 'none');
  const opened = await openBusinessAccount(deps, founder);
  assert.equal(opened.stage, 'opening');
  const view = await accountOpeningView(deps, founder);
  assert.equal(view.stage, 'opening');
  assert.equal(view.requestId, opened.request.id);
  const done = await submitPartialSignature(deps.signing, { orgId: 'acme', userId: 'u-founder', id: opened.request.id, signature: await sign(w.keys.founder, opened.request), digest: opened.request.digest });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(done.request.status, 'executed');
  assert.equal(await orgAccountId(), OPENED, 'the account the transaction created is the one recorded');
  assert.deepEqual(verifyCalls, [{ businessAccountId: OPENED, riskScore: 2 }], 'TIER_2 → 2, as the admin approval maps it');
  assert.equal(accounts.get(OPENED).verified, true);
  assert.equal((await accountOpeningView(deps, founder)).stage, 'ready');
  await w.client.close();
});

test('opening twice opens one account: the waiting request is returned, and once open nothing new is built', async () => {
  const { w, deps } = await opening();
  const first = await openBusinessAccount(deps, founder);
  const again = await openBusinessAccount(deps, founder);
  assert.equal(again.ok, true);
  assert.equal(again.request.id, first.request.id, 'the same request, not a second');
  assert.equal((await listSigningRequests(w.db, 'acme')).filter((r) => r.purpose === 'open_business_account').length, 1);
  await submitPartialSignature(deps.signing, { orgId: 'acme', userId: 'u-founder', id: first.request.id, signature: await sign(w.keys.founder, first.request), digest: first.request.digest });
  const after = await openBusinessAccount(deps, founder);
  assert.deepEqual(after, { ok: true, stage: 'ready', accountId: OPENED });
  assert.equal((await listSigningRequests(w.db, 'acme')).length, 1, 'no second request');
  assert.equal(w.executed.length, 1, 'one transaction');
  await w.client.close();
});

test('an executed opening whose account was never recorded is finished, never opened again', async () => {
  const { w, deps, orgAccountId } = await opening();
  const opened = await openBusinessAccount(deps, founder);
  deps.signing.onExecuted = async () => {}; // the follow-up did not run (a crash after submit)
  await submitPartialSignature(deps.signing, { orgId: 'acme', userId: 'u-founder', id: opened.request.id, signature: await sign(w.keys.founder, opened.request), digest: opened.request.digest });
  assert.equal(await orgAccountId(), null);
  const r = await openBusinessAccount(deps, founder);
  assert.deepEqual(r, { ok: true, stage: 'ready', accountId: OPENED });
  assert.equal(await orgAccountId(), OPENED);
  assert.equal(w.executed.length, 1, 'nothing sent a second time');
  await w.client.close();
});

test('an account already recorded is never replaced by another', async () => {
  const { w, deps, accounts, orgAccountId } = await opening();
  await w.db.update(schema.organizations).set({ suiBusinessAccountId: OTHER }).where(eq(schema.organizations.id, 'acme'));
  accounts.set(OTHER, { owner: w.keys.founder.address, verified: true });
  const r = await openBusinessAccount(deps, founder);
  assert.deepEqual(r, { ok: true, stage: 'ready', accountId: OTHER });
  assert.equal((await listSigningRequests(w.db, 'acme')).length, 0);
  assert.equal(await orgAccountId(), OTHER);
  await w.client.close();
});

test('when Splash cannot mark it verified, the account id is kept, the owners are told in plain words, and a retry finishes it once', async () => {
  const { w, deps, accounts, verifyCalls, orgAccountId, state } = await opening({ verifyFails: 1 });
  const opened = await openBusinessAccount(deps, founder);
  await submitPartialSignature(deps.signing, { orgId: 'acme', userId: 'u-founder', id: opened.request.id, signature: await sign(w.keys.founder, opened.request), digest: opened.request.digest });
  assert.equal(await orgAccountId(), OPENED, 'kept');
  assert.equal(accounts.get(OPENED).verified, false);
  assert.equal((await accountOpeningView(deps, founder)).stage, 'pending_verify');
  // The overview holds the wallet back until the chain says verified.
  const held = await buildWalletOverview({ userId: 'u-founder', role: 'OWNER', readAccount: async () => ({ wallet: null, pendingWallet: null, nominatedWallet: null, verified: false }), readUsdc: async () => ({ coinMinor: 0n, addressBalanceMinor: 0n }), heldUsdc: async () => 0n, signers: async () => null, namesOf: async () => new Map() });
  assert.equal(held.businessAccount, 'pending_verify');
  assert.equal(held.walletState, 'none');

  // The business check was reopened meanwhile: no verify is attempted.
  state.kyb = 'KYB_SUBMITTED';
  assert.equal((await verifyOpenedAccount(deps, { orgId: 'acme' })).code, 'kyb_not_active');
  state.kyb = 'ACTIVE';

  const retried = await verifyOpenedAccount(deps, { orgId: 'acme' });
  assert.equal(retried.ok, true, JSON.stringify(retried));
  assert.equal(retried.digest, 'verify-digest');
  const again = await verifyOpenedAccount(deps, { orgId: 'acme' });
  assert.deepEqual(again, { ok: true, stage: 'ready', accountId: OPENED, digest: null }, 'already verified: nothing is sent');
  assert.equal(verifyCalls.length, 2, 'one failed attempt, one that landed, none after');
  await w.client.close();
});

test('a failed verify answers the owners’ sentence, not the operator’s reason', async () => {
  const { w, deps, accounts } = await opening({ verifyFails: 5 });
  await w.db.update(schema.organizations).set({ suiBusinessAccountId: OPENED }).where(eq(schema.organizations.id, 'acme'));
  accounts.set(OPENED, { owner: w.keys.founder.address, verified: false });
  const r = await verifyOpenedAccount(deps, { orgId: 'acme' });
  assert.equal(r.ok, false);
  assert.equal(r.status, 502);
  assert.equal(r.error, VERIFY_PENDING);
  assert.doesNotMatch(r.error, /AdminCap|operator/);
  assert.equal(r.stage, 'pending_verify');
  await w.client.close();
});

test('a business staff approved but could not activate without an account opens it, and becomes ACTIVE once, only after it is verified', async () => {
  const { w, deps, state, accounts } = await opening({ kyb: 'KYB_ADMIN_APPROVED', verifyFails: 1 });
  assert.equal((await accountOpeningView(deps, founder)).locked, null, 'staff approval is enough to open it');
  const opened = await openBusinessAccount(deps, founder);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  await submitPartialSignature(deps.signing, { orgId: 'acme', userId: 'u-founder', id: opened.request.id, signature: await sign(w.keys.founder, opened.request), digest: opened.request.digest });
  assert.equal(accounts.get(OPENED).verified, false);
  assert.equal(state.kyb, 'KYB_ADMIN_APPROVED', 'not ACTIVE while the account is not verified: no money opens');
  assert.equal((await verifyOpenedAccount(deps, { orgId: 'acme' })).ok, true);
  assert.equal(state.kyb, 'ACTIVE');
  assert.equal((await verifyOpenedAccount(deps, { orgId: 'acme' })).ok, true);
  assert.equal(state.activations, 1, 'ACTIVE is set once');
  await w.client.close();
});

test('a business whose check is not approved by staff cannot open or verify', async () => {
  for (const kyb of ['REGISTERED', 'KYB_SUBMITTED', 'KYB_PROVIDER_APPROVED', 'SUSPENDED', 'REJECTED']) {
    const { w, deps } = await opening({ kyb });
    assert.equal((await openBusinessAccount(deps, founder)).code, 'kyb_not_active', kyb);
    assert.notEqual((await accountOpeningView(deps, founder)).locked, null, kyb);
    await w.client.close();
  }
});

/* ── When the network does not take it ───────────────────────────────── */

test('a definite refusal by the network closes the request as failed, and the founder can open it again', async () => {
  const { w, deps } = await opening();
  const refuse = async () => {
    throw new Error('Transaction validator signing failed: Invalid user signature');
  };
  deps.signing.chain = { ...deps.signing.chain, execute: refuse };
  const opened = await openBusinessAccount(deps, founder);
  const signed = await submitPartialSignature(deps.signing, { orgId: 'acme', userId: 'u-founder', id: opened.request.id, signature: await sign(w.keys.founder, opened.request), digest: opened.request.digest });
  assert.equal(signed.ok, true);
  assert.equal(signed.request.status, 'failed', 'not unknown: the network said no');
  const stored = (await listSigningRequests(w.db, 'acme')).find((r) => r.id === opened.request.id);
  assert.match(stored.error ?? '', /Sui refused the transaction: .*Invalid user signature.*Nothing moved/);
  const again = await openBusinessAccount(deps, founder);
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.notEqual(again.request.id, opened.request.id, 'a fresh request');
  await w.client.close();
});

test('a timeout stays unknown; once its validity window has passed and the chain never saw it, opening again closes it and starts over', async () => {
  const { w, deps } = await opening();
  let epoch = 900n;
  deps.signing.chain = {
    ...deps.signing.chain,
    execute: async () => {
      throw new Error('request timed out');
    },
    read: async () => null,
    currentEpoch: async () => epoch,
  };
  const opened = await openBusinessAccount(deps, founder);
  const signed = await submitPartialSignature(deps.signing, { orgId: 'acme', userId: 'u-founder', id: opened.request.id, signature: await sign(w.keys.founder, opened.request), digest: opened.request.digest });
  assert.equal(signed.request.status, 'unknown');
  const early = await openBusinessAccount(deps, founder);
  assert.equal(early.code, 'opening_in_flight', 'inside its window it may still land: nothing new');
  epoch = 902n;
  const later = await openBusinessAccount(deps, founder);
  assert.equal(later.ok, true, JSON.stringify(later));
  assert.notEqual(later.request.id, opened.request.id);
  const old = (await listSigningRequests(w.db, 'acme')).find((r) => r.id === opened.request.id);
  assert.equal(old.status, 'failed');
  await w.client.close();
});

test('only an answer that names a validation failure is a definite refusal', async () => {
  const { isDefiniteRejection, executeErrorText } = await import('../lib/server/wallet-signing.ts');
  for (const m of ['Invalid user signature', 'Transaction validator signing failed', 'UserInputError: insufficient balance for gas', 'transaction expired: epoch'] ) assert.equal(isDefiniteRejection(new Error(m)), true, m);
  for (const m of ['request timed out', 'fetch failed', 'ECONNRESET', '503 Service Unavailable', 'The operation was aborted']) assert.equal(isDefiniteRejection(new Error(m)), false, m);
  assert.doesNotMatch(executeErrorText(new Error('POST https://user:key@fullnode.example/v1 failed')), /https?:|key@/);
});

/* ── Reading the event ────────────────────────────────────────────────── */

test('only the one ApplicationReceived of this package, owned by the founder, names the account', () => {
  const founderAddr = '0x' + '11'.repeat(32);
  const ev = (pkg, owner, id = OPENED) => ({ eventType: `${pkg}::business_account::ApplicationReceived`, json: { business_account_id: id, owner } });
  assert.equal(openedAccountId([ev(CORE, founderAddr)], CORE, founderAddr), OPENED);
  assert.equal(openedAccountId([ev('0x' + '99'.repeat(32), founderAddr)], CORE, founderAddr), null, 'another package');
  assert.equal(openedAccountId([ev(CORE, '0x' + '22'.repeat(32))], CORE, founderAddr), null, 'another owner');
  assert.equal(openedAccountId([ev(CORE, founderAddr), ev(CORE, founderAddr, OTHER)], CORE, founderAddr), null, 'two accounts is not this transaction');
  assert.equal(openedAccountId([], CORE, founderAddr), null);
});

/* ── The overview ─────────────────────────────────────────────────────── */

test('the overview walks none → pending_verify → ready, and only then is a wallet offered', async () => {
  assert.deepEqual(overviewWithoutAccount('OWNER'), { role: 'OWNER', canManage: true, walletState: 'none', businessAccount: 'none', wallet: null, balance: null, balanceError: null, signers: null });
  const base = { userId: 'u', role: 'OWNER', readUsdc: async () => ({ coinMinor: 0n, addressBalanceMinor: 0n }), heldUsdc: async () => 0n, signers: async () => null, namesOf: async () => new Map() };
  const pending = await buildWalletOverview({ ...base, readAccount: async () => ({ wallet: null, pendingWallet: null, nominatedWallet: null, verified: false }) });
  assert.equal(pending.businessAccount, 'pending_verify');
  const ready = await buildWalletOverview({ ...base, readAccount: async () => ({ wallet: null, pendingWallet: null, nominatedWallet: null, verified: true }) });
  assert.equal(ready.businessAccount, 'ready');
  assert.equal(ready.walletState, 'none', 'ready for the business wallet to be created');
});

/* ── The wiring ───────────────────────────────────────────────────────── */

test('the routes take the org from the session, only owners write, and the page shows the step in place of the wallet', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
  for (const p of ['app/api/wallet/business-account/route.ts', 'app/api/wallet/business-account/verify/route.ts']) {
    const s = await read(p);
    assert.match(s, /walletSession\(request\)/, p);
    assert.match(s, /authority\.role !== 'OWNER'/, p);
    assert.match(s, /enforceRateLimit\(/, p);
    assert.doesNotMatch(s, /searchParams|request\.json|body\./, `${p} reads nothing from the request`);
  }
  const cron = await read('app/api/cron/wallet-signing/route.ts');
  assert.match(cron, /executed\.purpose === 'open_business_account'[\s\S]*?finishAccountOpening\(/, 'the reconcile finishes an opening too');
  const page = await read('components/wallet/WalletPage.tsx');
  assert.match(page, /<OpenBusinessAccount /);
  assert.match(page, /<VerifyBusinessAccount /);
  const ui = await read('components/wallet/OpenBusinessAccount.tsx');
  assert.doesNotMatch(ui, /#[0-9a-fA-F]{3,8}\b/, 'Jade variables, no raw colours');
  assert.doesNotMatch(ui, /on-chain/i);
  const deps = await read('lib/server/business-account-deps.ts');
  assert.doesNotMatch(deps, /PRIVATE_KEY|secretKey|fromSecretKey/, 'no key is read here');
});
