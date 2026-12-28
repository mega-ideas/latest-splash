import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

import { PGlite } from '@electric-sql/pglite';
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import { drizzle } from 'drizzle-orm/pglite';

import * as schema from '../lib/db/schema.ts';
import { parseUsdcMinor, SUI_USDC_COIN_TYPE } from '../lib/payments/stablecoin-lane.ts';
import { explainGaslessRefusal, isTransientChainError } from '../lib/server/stablecoin-chain.ts';
import { readAllowance, RESERVATION_MS } from '../lib/server/stablecoin-outflows.ts';
import { quoteWalletTransfer, submitWalletTransfer } from '../lib/server/stablecoin-send.ts';

/**
 * A wallet transfer end to end — quote, sign, submit — against real
 * migrations and a scripted chain. The chain double computes balance changes
 * from the bytes it is given, so a wallet that alters the transaction is
 * caught by the same arithmetic that would catch it on Sui.
 */

const usdc = (s) => parseUsdcMinor(s);
const SENDER = `0x${'11'.repeat(32)}`;
const OTHER = `0x${'99'.repeat(32)}`;
const RECIPIENT = `0x${'22'.repeat(32)}`;
const FEE = `0x${'33'.repeat(32)}`;
const T0 = Date.UTC(2026, 8, 24, 12, 0, 0);

async function migratedDb() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const files = (await readdir(new URL('../drizzle', import.meta.url))).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const sqlText = await readFile(new URL(`../drizzle/${file}`, import.meta.url), 'utf8');
    for (const statement of sqlText.split('--> statement-breakpoint')) {
      const trimmed = statement.trim();
      if (trimmed) await client.exec(trimmed);
    }
  }
  return { client, db };
}

/** A chain double. Bytes are JSON {sender, coinType, legs, gas}; "signing" is
 *  the identity; balance changes are derived from the legs. A SENDER_PAYS
 *  transaction also costs the sender SUI, whether or not it succeeds; a
 *  GASLESS one costs nothing. */
function scriptedChain({ buildError, gaslessBuildError, senderPaysBuildError, simulateThrows, executeThrows = false, executeLost = false, executeFails = false } = {}) {
  const landed = new Map();
  const calls = { execute: 0, simulate: 0, builds: [] };
  const decode = (bytes) => JSON.parse(new TextDecoder().decode(bytes));
  const observe = (bytes, success = true) => {
    const tx = decode(bytes);
    const total = tx.legs.reduce((s, l) => s + BigInt(l.amountMinor), 0n);
    const gas = tx.gas === 'SENDER_PAYS' ? [{ coinType: '0x2::sui::SUI', address: tx.sender, amount: '-2000000' }] : [];
    return {
      digest: createHash('sha256').update(bytes).digest('hex'),
      success,
      error: success ? null : 'MoveAbort in command 0',
      sender: tx.sender,
      balanceChanges: success
        ? [{ coinType: tx.coinType, address: tx.sender, amount: (-total).toString() },
          ...tx.legs.map((l) => ({ coinType: tx.coinType, address: l.address, amount: String(l.amountMinor) })),
          ...gas]
        : gas,
    };
  };
  return {
    calls,
    landed,
    encode: (tx) => new TextEncoder().encode(JSON.stringify(tx, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))),
    deps: {
      async build(input) {
        calls.builds.push(input.gas);
        if (buildError) throw new Error(buildError);
        if (gaslessBuildError && input.gas === 'GASLESS') throw new Error(gaslessBuildError);
        if (senderPaysBuildError && input.gas === 'SENDER_PAYS') throw new Error(senderPaysBuildError);
        return new TextEncoder().encode(JSON.stringify({ ...input, legs: input.legs.map((l) => ({ ...l, amountMinor: l.amountMinor.toString() })) }));
      },
      async simulate(bytes) {
        calls.simulate += 1;
        if (simulateThrows) throw new Error(simulateThrows);
        return observe(bytes);
      },
      async execute(bytes) {
        calls.execute += 1;
        // Sent, and nothing came back: not on chain (yet) as far as Splash can tell.
        if (executeLost) throw new Error('socket hang up');
        const o = observe(bytes, !executeFails);
        landed.set(o.digest, o);
        if (executeThrows) throw new Error('socket hang up');
        return o;
      },
      async read(digest) { return landed.get(digest) ?? null; },
      digestOf: (bytes) => createHash('sha256').update(bytes).digest('hex'),
      senderOf: (bytes) => decode(bytes).sender,
      describeBuildError: (e) => `described: ${e.message}`,
      explainGaslessRefusal,
      isTransient: isTransientChainError,
    },
  };
}

async function setup({ kyb = 'ACTIVE', verdict = 'CLEAR', payoutMethod = 'WALLET', fee = FEE, approved = true, chainOpts, anchorFee = false, splashWallet = false, gasless = true, delivery = { deliveryKind: 'SELF_CUSTODY', ownershipStatus: 'proven' } } = {}) {
  const { client, db } = await migratedDb();
  await client.exec(`INSERT INTO organizations (id, name, kyb_lifecycle) VALUES ('org_s', 'S Co', '${kyb}')`);
  await client.exec(`INSERT INTO users (id, email, name) VALUES ('u_owner', 'owner@s.test', 'Owner')`);
  // The saved row the server's own gate reads (v2 §4.7), as the record below describes it.
  if (payoutMethod === 'WALLET' && delivery?.deliveryKind === 'SELF_CUSTODY') {
    await client.exec(`INSERT INTO suppliers (id, org_id, name, country, payout_method, wallet_address, wallet_provider, delivery_kind, ownership_status, legal_name, registration_number, address_line1, address_city, created_by, approved_by, approved_at)
      VALUES ('rcpt_w', 'org_s', 'Maria', 'PH', 'WALLET', '${RECIPIENT}', 'SLUSH', 'SELF_CUSTODY', '${delivery.ownershipStatus}', 'Maria Trading', 'R-1', '1 Rizal St', 'Manila', 'u_owner', 'u_owner', now())`);
    if (delivery.ownershipStatus === 'proven') {
      await client.exec(`INSERT INTO wallet_ownership_proofs (org_id, address, method, evidence_sha256, verified_at) VALUES ('org_s', '${RECIPIENT}', 'test', '${'0'.repeat(64)}', now())`);
    }
  } else {
    await client.exec(`INSERT INTO suppliers (id, org_id, name, country, payout_method, wallet_address, wallet_provider)
      VALUES ('rcpt_w', 'org_s', 'Maria', 'PH', 'WALLET', '${RECIPIENT}', 'SLUSH')`);
  }
  const recipient = {
    id: 'rcpt_w', orgId: 'org_s', name: 'Maria', country: 'PH', bank: '', swift: '', account: '', tier: 'PAYOUT_ONLY',
    kybStatus: 'none', createdVia: 'manual', createdAt: new Date(T0).toISOString(),
    payoutMethod, walletAddress: payoutMethod === 'WALLET' ? RECIPIENT : undefined, walletProvider: 'SLUSH', screeningVerdict: verdict, delivery,
  };
  const chain = scriptedChain(chainOpts);
  let now = T0;
  // The approval double: step-up itself is tested in step-up.test.mjs.
  const approvals = { allow: approved, consumed: 0, released: 0 };
  const deps = {
    db,
    chain: chain.deps,
    approval: {
      consume: async () => { if (approvals.allow) approvals.consumed += 1; return approvals.allow; },
      release: async () => { approvals.released += 1; },
    },
    readRecipient: async (orgId, id) => (orgId === 'org_s' && id === 'rcpt_w' ? recipient : null),
    feeAddress: () => fee ?? undefined,
    isSplashWallet: async () => splashWallet,
    anchorFeeOn: () => anchorFee,
    gaslessOn: () => gasless,
    now: () => now,
  };
  return { client, db, deps, chain, approvals, advance: (ms) => { now += ms; } };
}

const quote = (deps, amount = '1000', extra = {}) =>
  quoteWalletTransfer(deps, { orgId: 'org_s', userId: 'u_owner', role: 'OWNER', recipientId: 'rcpt_w', amount, senderAddress: SENDER, ...extra });
const submit = (deps, q, bytes = q.transactionBytes) =>
  submitWalletTransfer(deps, { orgId: 'org_s', role: 'OWNER', outflowId: q.outflowId, transactionBytes: bytes, signature: 'sig' });

test('the happy path: 1,000 USDC to the recipient, no Splash fee, one leg, recorded with its audit hash', async () => {
  const { client, db, deps, chain } = await setup();
  const q = await quote(deps, '1000');
  assert.equal(q.ok, true);
  assert.equal(q.network, 'mainnet');
  assert.equal(q.chain, 'sui:mainnet');
  assert.equal(q.coinType, SUI_USDC_COIN_TYPE.mainnet);
  assert.equal(q.principalMinor, usdc('1000').toString());
  assert.equal(q.feeMinor, '0', 'stablecoin transfers are free');
  assert.equal(q.totalDebitMinor, usdc('1000').toString());
  assert.equal(q.feeKind, 'FREE');
  assert.equal(q.feeAddress, null, 'no fee, no fee leg, no fee address');
  assert.deepEqual(JSON.parse(new TextDecoder().decode(fromBase64(q.transactionBytes))).legs.map((l) => l.address), [RECIPIENT]);
  assert.equal(q.gas, 'GASLESS', 'a wallet transfer carries no network fee');
  assert.deepEqual(chain.calls.builds, ['GASLESS']);

  const done = await submit(deps, q);
  assert.equal(done.ok, true);
  assert.equal(done.status, 'CONFIRMED');
  assert.match(done.auditHash, /^[0-9a-f]{64}$/);
  assert.equal(done.anchorStatus, 'PENDING_MAINNET_PUBLISH', 'recorded now, anchored once the contracts are on mainnet');
  assert.match(done.explorerUrl, /^https:\/\/suiscan\.xyz\/mainnet\/tx\//);
  assert.equal(chain.calls.simulate, 1, 'dry-run before submitting');
  assert.equal(chain.calls.execute, 1);

  const { allowance } = await readAllowance(db, 'org_s', T0);
  assert.equal(allowance.usedMinor, usdc('1000'), 'the principal counts; the fee does not');
  await client.close();
});

test('a retry after success is answered from the record, never submitted twice', async () => {
  const { client, deps, chain } = await setup();
  const q = await quote(deps);
  await submit(deps, q);
  const again = await submit(deps, q);
  assert.equal(again.status, 'CONFIRMED');
  assert.equal(chain.calls.execute, 1);
  await client.close();
});

test('a lost response: the chain has the transaction, so it is recorded, not re-sent', async () => {
  const { client, deps, chain } = await setup({ chainOpts: { executeThrows: true } });
  const q = await quote(deps);
  const done = await submit(deps, q);
  assert.equal(done.status, 'CONFIRMED');
  assert.equal(chain.calls.execute, 1);
  await client.close();
});

test('a wallet that changed the transaction is caught on the dry run, and nothing moves', async () => {
  const { client, deps, chain } = await setup();
  const q = await quote(deps, '1000');
  const tampered = chain.encode({
    sender: SENDER,
    coinType: SUI_USDC_COIN_TYPE.mainnet,
    legs: [{ address: OTHER, amountMinor: usdc('1000') }],
  });
  const r = await submit(deps, q, toBase64(tampered));
  assert.equal(r.ok, false);
  assert.equal(r.code, 'preflight_mismatch');
  assert.equal(chain.calls.execute, 0, 'never submitted');
  // The honest bytes still go through afterwards: the quote stayed open.
  assert.equal((await submit(deps, q)).status, 'CONFIRMED');
  await client.close();
});

test('bytes signed by a different wallet are refused before anything else', async () => {
  const { client, deps, chain } = await setup();
  const q = await quote(deps);
  const other = chain.encode({ sender: OTHER, coinType: SUI_USDC_COIN_TYPE.mainnet, legs: [] });
  const r = await submit(deps, q, toBase64(other));
  assert.equal(r.code, 'wrong_sender');
  await client.close();
});

test('a quote that lapsed before submission is closed, and nothing is sent', async () => {
  const { client, db, deps, chain, advance } = await setup();
  const q = await quote(deps, '5000');
  advance(RESERVATION_MS + 1);
  const r = await submit(deps, q);
  assert.equal(r.status, 410);
  assert.equal(chain.calls.execute, 0);
  const { allowance } = await readAllowance(db, 'org_s', T0 + RESERVATION_MS + 1);
  assert.equal(allowance.usedMinor, 0n, 'the lapsed reservation no longer counts');
  await client.close();
});

test('a transaction that fails on chain is recorded FAILED and releases the allowance', async () => {
  const { client, db, deps } = await setup({ chainOpts: { executeFails: true } });
  const q = await quote(deps, '5000');
  assert.equal(q.gas, 'GASLESS');
  const r = await submit(deps, q);
  assert.equal(r.code, 'failed_on_chain');
  assert.match(r.error, /no network fee was charged/, 'a failed gasless transfer cost nothing');
  const row = (await client.query(`SELECT status, tx_digest FROM stablecoin_outflows WHERE id = '${q.outflowId}'`)).rows[0];
  assert.equal(row.status, 'FAILED');
  assert.ok(row.tx_digest, 'the digest is kept so it can be looked up');
  assert.equal((await readAllowance(db, 'org_s', T0)).allowance.usedMinor, 0n);
  await client.close();
});

test('a failed transfer that paid gas says the gas was still charged — read from the chain', async () => {
  const { client, deps } = await setup({ gasless: false, chainOpts: { executeFails: true } });
  const q = await quote(deps, '50');
  assert.equal(q.gas, 'SENDER_PAYS');
  const r = await submit(deps, q);
  assert.equal(r.code, 'failed_on_chain');
  assert.match(r.error, /gas\) was still charged/);
  await client.close();
});

test('gas: gasless by default; the switch off, or a network that refuses gasless, means the wallet pays — and the quote says so', async () => {
  let s = await setup({ gasless: false });
  let q = await quote(s.deps, '20');
  assert.equal(q.gas, 'SENDER_PAYS');
  assert.deepEqual(s.chain.calls.builds, ['SENDER_PAYS'], 'switched off: gasless is never tried');
  await s.client.close();

  s = await setup({ chainOpts: { gaslessBuildError: 'Transaction is not eligible for gasless execution' } });
  q = await quote(s.deps, '20');
  assert.equal(q.ok, true);
  assert.equal(q.gas, 'SENDER_PAYS');
  assert.deepEqual(s.chain.calls.builds, ['GASLESS', 'SENDER_PAYS']);
  assert.equal(JSON.parse(new TextDecoder().decode(fromBase64(q.transactionBytes))).gas, 'SENDER_PAYS', 'the bytes are the fallback build');
  // …and it still goes through: gas in SUI is not a USDC movement.
  const done = await submit(s.deps, q);
  assert.equal(done.status, 'CONFIRMED');
  await s.client.close();

  // The fee leg counts too: every leg must clear Sui's 0.01 floor. The
  // smallest fee, 1% of the 1 USDC minimum transfer, is exactly 0.01.
  s = await setup({ anchorFee: true });
  q = await quote(s.deps, '10');
  assert.equal(q.feeMinor, '100000');
  assert.equal(q.gas, 'GASLESS');
  q = await quote(s.deps, '1');
  assert.equal(q.feeMinor, '10000');
  assert.equal(q.gas, 'GASLESS');
  await s.client.close();
});

test('a wallet that would not sign gasless: re-quote with gas in SUI, releasing the first quote', async () => {
  const { client, db, deps, chain } = await setup();
  const first = await quote(deps, '3000');
  assert.equal(first.gas, 'GASLESS');
  assert.equal((await readAllowance(db, 'org_s', T0)).allowance.usedMinor, usdc('3000'));

  const second = await quote(deps, '3000', { payGasInSui: true, replaces: first.outflowId });
  assert.equal(second.ok, true);
  assert.equal(second.gas, 'SENDER_PAYS');
  assert.deepEqual(chain.calls.builds, ['GASLESS', 'SENDER_PAYS'], 'asked for SUI gas: gasless is not tried');
  const old = (await client.query(`SELECT status, failure_reason FROM stablecoin_outflows WHERE id = '${first.outflowId}'`)).rows[0];
  assert.deepEqual(old, { status: 'EXPIRED', failure_reason: 'replaced by a new quote' });
  assert.equal((await readAllowance(db, 'org_s', T0)).allowance.usedMinor, usdc('3000'), 'the allowance counts once, not twice');

  // The replaced quote cannot be sent any more; the new one can.
  assert.equal((await submit(deps, first)).status, 409);
  assert.equal((await submit(deps, second)).status, 'CONFIRMED');
  await client.close();
});

test('a quote already signed and sent is never released by a re-quote', async () => {
  const { client, deps } = await setup({ chainOpts: { executeLost: true } });
  const first = await quote(deps, '100');
  const sent = await submit(deps, first);
  assert.equal(sent.ok, false, 'no answer from the network');
  const row = (await client.query(`SELECT status, tx_digest FROM stablecoin_outflows WHERE id = '${first.outflowId}'`)).rows[0];
  assert.equal(row.status, 'PENDING');
  assert.ok(row.tx_digest, 'bound before it was sent, so it may still land');
  const again = await quote(deps, '100', { payGasInSui: true, replaces: first.outflowId });
  assert.equal(again.code, 'quote_already_sent');
  assert.equal((await client.query(`SELECT status FROM stablecoin_outflows WHERE id = '${first.outflowId}'`)).rows[0].status, 'PENDING');
  await client.close();
});

test('a re-quote releases only the asker’s own unsent quote', async () => {
  const { client, deps } = await setup();
  await client.exec(`INSERT INTO users (id, email, name) VALUES ('u_other', 'other@s.test', 'Other')`);
  const theirs = await quote(deps, '200', { userId: 'u_other' });
  const mine = await quote(deps, '200', { replaces: theirs.outflowId });
  assert.equal(mine.ok, true);
  const row = (await client.query(`SELECT status FROM stablecoin_outflows WHERE id = '${theirs.outflowId}'`)).rows[0];
  assert.equal(row.status, 'PENDING', 'someone else’s quote is left alone');
  await client.close();
});

test('change under 0.01 USDC: Sui refuses it gasless, and with no SUI either, the sender is told how to fix the amount', async () => {
  // The node's own words, from a mainnet dry run (2026-09-26).
  const dust = 'Error checking transaction input objects: Invalid withdraw reservation: Invalid gasless withdrawal of coin type USDC from address 0x9f63. Gasless transactions must either use the entire address balance, or leave at least 10000. Remaining amount would be 5000';
  let s = await setup({ chainOpts: { gaslessBuildError: dust, senderPaysBuildError: 'No valid gas coins found for the transaction.' } });
  const r = await quote(s.deps, '100');
  assert.equal(r.code, 'cannot_build');
  assert.match(r.error, /no USDC or with at least 0\.01 USDC/);
  assert.equal((await readAllowance(s.db, 'org_s', T0)).allowance.usedMinor, 0n);
  await s.client.close();

  // With SUI in the wallet it simply goes with gas paid — the quote says so.
  s = await setup({ chainOpts: { gaslessBuildError: dust } });
  assert.equal((await quote(s.deps, '100')).gas, 'SENDER_PAYS');
  await s.client.close();

  // A refusal the amount cannot fix is described as the fallback's own error.
  s = await setup({ chainOpts: { gaslessBuildError: 'network unreachable', senderPaysBuildError: 'No valid gas coins found for the transaction.' } });
  assert.match((await quote(s.deps, '100')).error, /described: No valid gas coins/);
  await s.client.close();
});

test('a busy node is not a refusal: nothing falls back to paid gas, nothing stays reserved', async () => {
  const { client, db, deps, chain } = await setup({ chainOpts: { gaslessBuildError: 'Too Many Requests' } });
  const r = await quote(deps, '100');
  assert.equal(r.status, 503);
  assert.equal(r.code, 'chain_busy');
  assert.deepEqual(chain.calls.builds, ['GASLESS'], 'the sender is not quietly made to pay gas');
  assert.equal((await readAllowance(db, 'org_s', T0)).allowance.usedMinor, 0n);
  await client.close();
});

test('Sui refusing the signed transaction at the check before sending: nothing sent, the approval handed back, and why', async () => {
  // The wallet changed between quote and submit, so the change would now be dust.
  const dust = 'Error checking transaction input objects: Invalid withdraw reservation: Gasless transactions must either use the entire address balance, or leave at least 10000. Remaining amount would be 5000';
  let s = await setup({ chainOpts: { simulateThrows: dust } });
  let q = await quote(s.deps, '100');
  let r = await submit(s.deps, q);
  assert.equal(r.code, 'preflight_refused');
  assert.match(r.error, /Not sent/);
  assert.match(r.error, /at least 0\.01 USDC/);
  assert.equal(s.approvals.consumed, 1);
  assert.equal(s.approvals.released, 1, 'the approval goes back: nothing moved');
  assert.equal(s.chain.calls.execute, 0);
  assert.equal((await s.client.query(`SELECT status, tx_digest FROM stablecoin_outflows WHERE id = '${q.outflowId}'`)).rows[0].tx_digest, null);
  await s.client.close();

  s = await setup({ chainOpts: { simulateThrows: 'Too Many Requests' } });
  q = await quote(s.deps, '100');
  r = await submit(s.deps, q);
  assert.equal(r.code, 'chain_busy');
  assert.equal(r.status, 503);
  assert.equal(s.approvals.released, 1);
  assert.equal(s.chain.calls.execute, 0);
  await s.client.close();
});

test('a business that has not finished verification is refused at the quote, whatever the amount', async () => {
  const { client, db, deps } = await setup({ kyb: 'REGISTERED' });
  const refused = await quote(deps, '1');
  assert.equal(refused.ok, false);
  assert.equal(refused.status, 409);
  assert.match(refused.error, /Finish setting up your account/);
  assert.equal((await readAllowance(db, 'org_s', T0)).allowance.usedMinor, 0n, 'nothing was reserved');
  await client.close();
});

test('a quote made while verified is not sent once the business is not', async () => {
  const { client, db, deps, chain } = await setup();
  const q = await quote(deps, '1');
  assert.equal(q.ok, true);
  const { organizations } = await import('../lib/db/schema.ts');
  await db.update(organizations).set({ kybLifecycle: 'SUSPENDED' });
  const refused = await submit(deps, q);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'business_not_verified');
  assert.equal(chain.calls.execute, 0, 'nothing went on chain');
  await client.close();
});

test('a build failure (no USDC, no gas) releases the reservation it made', async () => {
  const { client, db, deps, chain } = await setup({ chainOpts: { buildError: 'Insufficient balance of USDC' } });
  const r = await quote(deps, '4000');
  assert.equal(r.status, 422);
  assert.match(r.error, /described: Insufficient balance/);
  assert.deepEqual(chain.calls.builds, ['GASLESS', 'SENDER_PAYS'], 'the reason given is the last attempt');
  assert.equal((await readAllowance(db, 'org_s', T0)).allowance.usedMinor, 0n);
  await client.close();
});

test('refusals before any reservation: role, bank recipient, unscreened on mainnet, listed, no fee address, minimum', async () => {
  let s = await setup();
  assert.equal((await quote(s.deps, '10', { role: 'VIEWER' })).code, 'role_cannot_send');
  assert.equal((await quote(s.deps, '10', { role: 'APPROVER' })).code, 'role_cannot_send');
  assert.equal((await quote(s.deps, '0.99')).code, 'below_minimum');
  assert.equal((await quote(s.deps, '10', { senderAddress: RECIPIENT })).code, 'self_transfer');
  assert.equal((await quote(s.deps, '10', { senderAddress: '0x209693Bc6afc0C5328bA36FaF03C514EF312287C' })).code, 'invalid_input');
  await s.client.close();

  s = await setup({ payoutMethod: 'BANK' });
  assert.equal((await quote(s.deps)).code, 'not_a_wallet_recipient');
  await s.client.close();

  s = await setup({ verdict: null });
  assert.equal((await quote(s.deps)).code, 'recipient_not_sendable', 'mainnet wants CLEAR or ATTESTED');
  await s.client.close();

  // v2 §4.7: a wallet the supplier holds only once proven; an exchange account only from the business wallet.
  for (const [delivery, code] of [
    [{ deliveryKind: 'SELF_CUSTODY', ownershipStatus: 'unproven' }, 'ownership_not_proven'],
    [{ deliveryKind: 'SELF_CUSTODY', ownershipStatus: 'revoked' }, 'ownership_not_proven'],
    [null, 'ownership_not_proven'],
    [{ deliveryKind: 'EXCHANGE', exchangeId: 'pdax', depositNetwork: 'SUI' }, 'exchange_from_business_wallet'],
  ]) {
    s = await setup({ delivery });
    assert.equal((await quote(s.deps)).code, code, JSON.stringify(delivery));
    await s.client.close();
  }

  s = await setup({ verdict: 'ATTESTED' });
  assert.equal((await quote(s.deps)).ok, true);
  await s.client.close();

  s = await setup({ verdict: 'BLOCK' });
  assert.equal((await quote(s.deps)).code, 'recipient_not_sendable', 'a listed wallet is refused everywhere');
  await s.client.close();

  // Free transfers need no fee address at all.
  s = await setup({ fee: null });
  assert.equal((await quote(s.deps)).ok, true);
  await s.client.close();

  // With Splash's wallet fee on, a transfer out of Splash needs a recipient.
  s = await setup({ fee: null, anchorFee: true });
  const noFee = await quote(s.deps);
  assert.equal(noFee.code, 'fee_address_missing');
  assert.equal((await readAllowance(s.db, 'org_s', T0)).allowance.usedMinor, 0n, 'nothing reserved');
  await s.client.close();

  s = await setup({ fee: RECIPIENT, anchorFee: true });
  assert.equal((await quote(s.deps)).code, 'fee_address_conflict');
  await s.client.close();
});

test('no approval, no chain: an unapproved transfer is refused before the dry run', async () => {
  const { client, deps, chain } = await setup({ approved: false });
  const q = await quote(deps);
  const r = await submit(deps, q);
  assert.equal(r.status, 428);
  assert.equal(r.code, 'approval_required');
  assert.equal(chain.calls.simulate, 0);
  assert.equal(chain.calls.execute, 0);
  await client.close();
});

test('an approval is handed back when nothing moved, and the quote records who asked', async () => {
  const { client, deps, chain, approvals } = await setup();
  const q = await quote(deps, '1000');
  const row = (await client.query(`SELECT requested_by FROM stablecoin_outflows WHERE id = '${q.outflowId}'`)).rows[0];
  assert.equal(row.requested_by, 'u_owner');
  const tampered = chain.encode({
    sender: SENDER,
    coinType: SUI_USDC_COIN_TYPE.mainnet,
    legs: [{ address: OTHER, amountMinor: usdc('1000') }],
  });
  await submit(deps, q, toBase64(tampered));
  assert.equal(approvals.consumed, 1);
  assert.equal(approvals.released, 1, 'the preflight refused, so the approval is still good');
  await client.close();
});

test("with Splash's wallet fee on, a transfer out of Splash pays the WALLET schedule on top, in the same transaction", async () => {
  const { client, deps } = await setup({ anchorFee: true });
  const q = await quote(deps, '1000');
  assert.equal(q.feeMinor, usdc('0.25').toString(), '0.02% of 1,000 is 0.20: the 0.25 minimum');
  assert.equal(q.totalDebitMinor, usdc('1000.25').toString());
  assert.equal(q.feeKind, 'WALLET_FEE');
  assert.equal(q.feeAddress, FEE);
  const legs = JSON.parse(new TextDecoder().decode(fromBase64(q.transactionBytes))).legs;
  assert.deepEqual(legs.map((l) => [l.address, l.amountMinor]), [[RECIPIENT, usdc('1000').toString()], [FEE, usdc('0.25').toString()]]);
  assert.equal((await submit(deps, q)).status, 'CONFIRMED', 'the dry run and the chain check the fee leg too');

  const small = await quote(deps, '10');
  assert.equal(small.feeMinor, usdc('0.1').toString(), 'the 1% ceiling beats the minimum');
  await client.close();
});

test("to a Splash user wallet it stays free, even with Splash's wallet fee on", async () => {
  const { client, deps } = await setup({ anchorFee: true, splashWallet: true });
  const q = await quote(deps, '1000');
  assert.equal(q.feeMinor, '0');
  assert.equal(q.destination, 'SPLASH');
  assert.equal(q.feeAddress, null);
  assert.equal((await submit(deps, q)).status, 'CONFIRMED');
  await client.close();
});

test('a suspended business cannot quote at all', async () => {
  const s = await setup({ kyb: 'SUSPENDED' });
  const r = await quote(s.deps);
  assert.equal(r.status, 409);
  assert.match(r.error, /suspended/);
  await s.client.close();
});

test('the chain reader takes the digest from effects when a dry run has none at the top level', async () => {
  const { observe } = await import('../lib/server/stablecoin-chain.ts');
  const status = { success: true, error: null };
  // Shapes seen on Sui mainnet on 2026-09-25 (scripts/rehearse-usdc-send.mjs).
  const simulated = observe({ $kind: 'Transaction', Transaction: { effects: { transactionDigest: 'DryRunDigest' }, status, balanceChanges: [], transaction: { sender: '0xabc' } } });
  assert.equal(simulated.digest, 'DryRunDigest');
  const executed = observe({ $kind: 'Transaction', Transaction: { digest: 'RealDigest', effects: { transactionDigest: 'RealDigest' }, status, balanceChanges: [] } });
  assert.equal(executed.digest, 'RealDigest');
  const failed = observe({ $kind: 'FailedTransaction', FailedTransaction: { digest: 'F', status: { success: false, error: { message: 'InsufficientCoinBalance' } } } });
  assert.deepEqual([failed.success, failed.error], [false, 'InsufficientCoinBalance']);
});

test('a proof withdrawn between the quote and the submission stops the transfer before its approval is spent (v2 §4.7)', async () => {
  const s = await setup();
  const q = await quote(s.deps);
  assert.equal(q.ok, true, JSON.stringify(q));
  await s.client.exec(`UPDATE wallet_ownership_proofs SET revoked_at = now()`);
  await s.client.exec(`UPDATE suppliers SET ownership_status = 'revoked'`);
  const r = await submit(s.deps, q);
  assert.deepEqual([r.ok, r.code], [false, 'ownership_not_proven']);
  assert.equal(s.approvals.consumed, 0, 'the approval is not spent');
  assert.equal(s.chain.calls.execute, 0, 'nothing reached the chain');
  await s.client.close();
});
