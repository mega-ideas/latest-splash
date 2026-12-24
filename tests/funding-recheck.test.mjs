/**
 * Held money looked at again by itself (lib/server/funding-recheck.ts, the
 * /api/cron/held-deposits job). PGlite with every migration. The route, the
 * Ethereum reading and the screening are models: nothing reaches a network,
 * nothing is signed or sent.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { eq } from 'drizzle-orm';

import * as schema from '../lib/db/schema.ts';
import { SUI_CCTP_MAINNET } from '../lib/funding/cctp-sui-mint.ts';
import { walletIdentity } from '../lib/funding/wallet-funding.ts';
import { recheckHeldMoneyForStaff } from '../lib/server/funding-recheck.ts';
import * as store from '../lib/server/wallet-funding-store.ts';
import { recheckDeposit, recordDeposit } from '../lib/server/wallet-funding.ts';
import { migratedDb } from './helpers/store-db.mjs';

const T0 = new Date('2026-12-24T04:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const USDC = SUI_CCTP_MAINNET.usdcType;
const WALLET = `0x${'a'.repeat(64)}`;
const SOLVER = `0x${'b'.repeat(64)}`;
const PAYER = `0x${'c'.repeat(40)}`;
const DIGEST = 'E'.repeat(44);

/** One business's top-up of 1 ETH, which the route says it delivered as 1,500 USDC. Every part can be changed as the test goes. */
async function world() {
  const { db } = await migratedDb();
  const s = { now: T0, final: false, delivered: true, verdict: () => 'CLEAR', routeDown: false, asked: [], statusCalls: 0, onScreen: null };
  const deps = (orgId = 'acme') => ({
    db, orgId, env: { NODE_ENV: 'test' }, now: () => s.now, network: 'mainnet', readWallet: async () => WALLET,
    readTransaction: async (digest) => ({ digest, success: true, sender: SOLVER, timestampMs: T0.getTime(), balanceChanges: [{ address: WALLET, coinType: USDC, amount: '1500000000' }, { address: SOLVER, coinType: USDC, amount: '-1500000000' }], events: [] }),
    kyt: {
      id: 'sandbox',
      async screen({ chain, address }) {
        s.asked.push(address);
        await s.onScreen?.(address);
        const verdict = s.verdict(address);
        return { provider: 'sandbox', verdict, reference: verdict ? `sandbox:${chain}:${address}:${s.asked.length}` : null, detail: 'model', screenedAt: verdict ? s.now.toISOString() : null };
      },
    },
    companyName: async () => 'Acme Trading Sdn. Bhd.', coinTypes: { USDC }, splashAddresses: [], signedPartners: new Set(), alert: async () => {},
    nearRoute: {
      quote: async () => assert.fail('no quote is asked here'),
      status: async () => {
        s.statusCalls += 1;
        if (s.routeDown) throw new Error('the route is down');
        return s.delivered ? { status: 'SUCCESS', updatedAt: T0.toISOString(), swapDetails: { originChainTxHashes: [{ hash: `0x${'1'.repeat(64)}` }], destinationChainTxHashes: [{ hash: DIGEST }], amountOut: '1500000000' } } : null;
      },
    },
    originReader: async ({ txIds }) => (s.final ? { state: 'confirmed', chain: 'ETHEREUM', address: PAYER, amountIn: 10n ** 18n, txIds, transfers: txIds.map((txId) => ({ txId, logIndex: -1 })) } : { state: 'pending', reason: 'not final yet' }),
  });
  const run = (over = {}) => recheckHeldMoneyForStaff({ db, depsFor: async (orgId) => deps(orgId), now: () => s.now, ...over });
  /** When a row was made and last looked at. The database's own clock is not the test's. */
  const aged = async (created = 5 * MIN, looked = created) => {
    const at = { createdAt: new Date(s.now.getTime() - created), updatedAt: new Date(s.now.getTime() - looked) };
    await db.update(schema.walletDeposits).set(at);
    await db.update(schema.fundingIntents).set(at);
  };
  const prove = async (orgId = 'acme') => db.insert(schema.fundingSources).values({ id: `fs_${orgId}`, orgId, kind: 'wallet', chain: 'EVM', address: PAYER, label: 'Treasury', fingerprint: walletIdentity('EVM', PAYER).fingerprint, status: 'verified', createdBy: 'u', verifiedAt: T0 });
  const topUp = async (orgId = 'acme', over = {}) => (await store.insertIntent(db, {
    id: `fi_${orgId}`, orgId, clientKey: `k_${over.id ?? orgId}`, channel: 'swap', provider: 'near_intents', asset: 'ETH', amountMinor: 10n ** 18n, walletAddress: WALLET, status: 'awaiting_funds', purpose: 'top_up', createdBy: 'u', expiresAt: new Date(T0.getTime() + 96 * HOUR),
    quote: { arrivesMinMinor: '1490000000', detail: { route: 'near_intents', origin: 'ETH_ETH', refundTo: PAYER, slippageBps: 50 } },
    instructions: { deposit: { address: `0x${'d'.repeat(40)}`, deadline: new Date(T0.getTime() + HOUR).toISOString(), minOutMinor: '1490000000', estimatedOutMinor: '1500000000', refundFeeIn: null, signature: 's', timestamp: 't', correlationId: 'c' } },
    ...over,
  })).row.id;
  const deposits = () => db.select().from(schema.walletDeposits);
  const held = async (over = {}) => (await store.insertDeposit(db, {
    id: `dep_${over.id ?? 'x'}`, orgId: 'acme', walletAddress: WALLET, suiDigest: String(over.id ?? 'x').padEnd(44, 'F'), coinType: USDC, asset: 'USDC', amountMinor: 5_000_000n, channel: 'swap', intentId: null, sourceId: null, sender: SOLVER,
    originChain: 'ETHEREUM', originAddress: PAYER, status: 'held', holdReasons: ['source_unknown'], screening: { provider: 'sandbox', verdict: 'CLEAR', reference: 'sandbox:kept', detail: 'kept', screenedAt: T0.toISOString() }, firstUse: false, arrivedAt: T0, part: 'arrival',
    ...over, ...(over.id ? { id: `dep_${over.id}` } : {}),
  })).row;
  return { db, s, deps, run, aged, prove, topUp, deposits, held };
}

test('a payer that was not final when the page was closed: held, then cleared by itself once it is', async () => {
  const w = await world();
  await w.prove();
  const intentId = await w.topUp();
  await recordDeposit(w.deps(), { digest: DIGEST, intentId });
  await w.aged();
  const early = await w.run();
  assert.deepEqual([early.deposits, early.errors, early.complete], [{ looked: 1, cleared: 0, blocked: 0, stillHeld: 1 }, 0, true]);
  assert.deepEqual((await w.deposits()).map((d) => [d.status, d.originChain]), [['held', 'SUI']]);
  w.s.final = true;
  w.s.now = new Date(T0.getTime() + 5 * MIN);
  assert.equal((await w.run()).deposits.cleared, 1);
  const [deposit] = await w.deposits();
  assert.deepEqual([deposit.status, deposit.originChain, deposit.originAddress, deposit.intentId], ['cleared', 'ETHEREUM', PAYER, intentId]);
  assert.equal((await store.getIntent(w.db, 'acme', intentId)).status, 'arrived');
  // Done: nothing is due, nobody is asked again.
  w.s.now = new Date(T0.getTime() + 10 * MIN);
  const calls = w.s.statusCalls;
  assert.deepEqual([(await w.run()).deposits.looked, w.s.statusCalls], [0, calls]);
});

test('a page closed before the USDC landed: the top-up is followed, recorded and cleared, and a cancelled one too', async () => {
  for (const status of ['awaiting_funds', 'cancelled']) {
    const w = await world();
    await w.prove();
    const intentId = await w.topUp('acme', { status });
    w.s.delivered = false;
    await w.aged();
    assert.deepEqual((await w.run()).topUps, { looked: 1, recorded: 0 });
    assert.equal((await w.deposits()).length, 0);
    w.s.delivered = true;
    w.s.final = true;
    w.s.now = new Date(T0.getTime() + 5 * MIN);
    assert.deepEqual((await w.run()).topUps, { looked: 1, recorded: 1 });
    assert.deepEqual((await w.deposits()).map((d) => [d.status, d.intentId, d.amountMinor]), [['cleared', intentId, 1_500_000_000n]]);
  }
});

test('a payer nobody has proven stays held; a payer on a sanctions list is blocked', async () => {
  for (const [verdict, status] of [['CLEAR', 'held'], ['BLOCK', 'blocked']]) {
    const w = await world();
    w.s.final = true;
    w.s.verdict = (address) => (address === PAYER ? verdict : 'CLEAR');
    await w.topUp();
    await w.aged();
    await w.run();
    assert.deepEqual((await w.deposits()).map((d) => d.status), [status], verdict);
  }
});

test('a wallet proven later clears the money it sent, with nobody pressing anything', async () => {
  const w = await world();
  await w.held();
  await w.aged();
  assert.equal((await w.run()).deposits.stillHeld, 1);
  await w.prove();
  w.s.now = new Date(T0.getTime() + 5 * MIN);
  assert.equal((await w.run()).deposits.cleared, 1);
});

test('screening that gave no answer is asked again; one that asked for a closer look is not asked until it says yes', async () => {
  const w = await world();
  await w.prove();
  const none = { provider: 'sandbox', verdict: null, reference: null, detail: 'down', screenedAt: null };
  await w.held({ id: 'a', holdReasons: ['not_screened'], screening: none });
  await w.aged();
  w.s.verdict = () => null;
  assert.equal((await w.run()).deposits.stillHeld, 1, 'still down');
  w.s.now = new Date(T0.getTime() + 5 * MIN);
  w.s.verdict = (address) => (address === PAYER ? 'REVIEW' : 'CLEAR');
  await w.run();
  let [deposit] = await w.deposits();
  assert.equal(deposit.status, 'held');
  assert.ok(deposit.holdReasons.includes('screening_review'), JSON.stringify(deposit.holdReasons));

  // The provider would say CLEAR now. The job does not ask: a person looks at it.
  w.s.verdict = () => 'CLEAR';
  await w.db.update(schema.walletDeposits).set({ holdReasons: ['source_unknown', 'screening_review'] });
  await w.aged();
  const asked = w.s.asked.filter((a) => a === PAYER).length;
  await w.run();
  [deposit] = await w.deposits();
  assert.deepEqual([deposit.status, deposit.screening.verdict, w.s.asked.filter((a) => a === PAYER).length - asked <= 1], ['held', 'REVIEW', true]);
});

test('holds for a person are left alone, and stay when another hold beside them ends', async () => {
  const w = await world();
  await w.prove();
  const alone = ['delivery_short', 'funds_review', 'payer_mismatch', 'mint_unattributable', 'first_use_failed', 'screening_review'];
  for (const reason of alone) await w.held({ id: reason.replaceAll('_', ''), holdReasons: [reason] });
  await w.held({ id: 'both', holdReasons: ['source_unknown', 'funds_review'] });
  await w.aged();
  const r = await w.run();
  assert.deepEqual(r.deposits, { looked: 1, cleared: 0, blocked: 0, stillHeld: 1 });
  const rows = await w.deposits();
  assert.ok(rows.every((d) => d.status === 'held'));
  assert.deepEqual(rows.find((d) => d.id === 'dep_both').holdReasons, ['funds_review']);
});

test('how often: every run for an hour, then half-hourly for a day, six-hourly for a month, then daily', async () => {
  const w = await world();
  await w.held();
  const due = async (created, looked) => {
    await w.aged(created, looked);
    return (await store.heldDepositsDueForStaff(w.db, { now: w.s.now })).length === 1;
  };
  const DAY = 24 * HOUR;
  for (const [created, wait] of [[30 * MIN, 2 * MIN], [5 * HOUR, 30 * MIN], [5 * DAY, 6 * HOUR], [60 * DAY, DAY]]) {
    assert.equal(await due(created, wait), true, `${created} after ${wait}`);
    assert.equal(await due(created, wait - 1000), false, `${created} before ${wait}`);
  }
});

test('top-ups that are over, never opened, on another route or past their last day are not asked about', async () => {
  const w = await world();
  await w.topUp('acme', { id: 'done', status: 'arrived' });
  await w.topUp('acme', { id: 'failed', status: 'failed' });
  await w.topUp('acme', { id: 'unopened', instructions: {} });
  await w.topUp('acme', { id: 'other', provider: 'cetus' });
  await w.topUp('acme', { id: 'past', expiresAt: new Date(T0.getTime() - 1) });
  await w.topUp('acme', { id: 'open' });
  await w.aged();
  assert.deepEqual((await store.routeIntentsDueForStaff(w.db, { provider: 'near_intents', now: T0 })).map((r) => r.id), ['open']);
});

test('one business that cannot be read, or a route that is down, counts as an error and never stops another business', async () => {
  const w = await world();
  await w.prove('northwind');
  await w.held({ id: 'a' });
  await w.held({ id: 'z', orgId: 'northwind' });
  await w.aged();
  const r = await w.run({ depsFor: async (orgId) => { if (orgId === 'acme') throw new Error('unreadable'); return w.deps(orgId); } });
  assert.deepEqual([r.errors, r.deposits.cleared], [1, 1]);
  assert.deepEqual((await w.deposits()).map((d) => [d.orgId, d.status]).sort(), [['acme', 'held'], ['northwind', 'cleared']]);

  const refused = await world();
  await refused.held();
  await refused.aged();
  assert.equal((await refused.run({ depsFor: async () => ({ ok: false, status: 409, code: 'wallet_unavailable', error: 'no wallet' }) })).errors, 1);
  assert.equal((await refused.deposits())[0].status, 'held');

  const down = await world();
  await down.topUp();
  await down.aged();
  down.s.routeDown = true;
  assert.equal((await down.run()).errors, 1);
  assert.equal((await down.deposits()).length, 0, 'nothing is credited');
});

test('a business acts only within its own: another business\'s proven wallet clears nothing here', async () => {
  const w = await world();
  await w.prove('northwind');
  await w.held({ id: 'a', orgId: 'acme' });
  await w.aged();
  await w.run();
  assert.equal((await w.deposits())[0].status, 'held');
});

test('a wallet sent many tiny deposits does not keep another business waiting', async () => {
  const w = await world();
  for (let i = 0; i < 30; i += 1) await w.held({ id: `flood${i}` });
  await w.aged(10 * MIN);
  await w.held({ id: 'late', orgId: 'northwind' });
  await w.db.update(schema.walletDeposits).set({ createdAt: new Date(T0.getTime() - 5 * MIN), updatedAt: new Date(T0.getTime() - 5 * MIN) }).where(eq(schema.walletDeposits.orgId, 'northwind'));
  const due = await store.heldDepositsDueForStaff(w.db, { now: T0 });
  assert.deepEqual([due.filter((d) => d.orgId === 'acme').length, due.filter((d) => d.orgId === 'northwind').length], [20, 1]);
});

test('two runs at once work on each row once; a run out of time leaves the rest for the next', async () => {
  const w = await world();
  for (const id of ['a', 'b', 'c']) await w.held({ id });
  await w.aged();
  const [one, two] = await Promise.all([w.run(), w.run()]);
  assert.equal(one.deposits.looked + two.deposits.looked, 3);

  await w.aged();
  let t = 0;
  const short = await w.run({ budgetMs: 2, tick: () => t++ });
  assert.deepEqual([short.complete, short.deposits.looked < 3], [false, true]);
  assert.equal((await w.run()).deposits.looked, 3 - short.deposits.looked);
});

test('a payer confirmed while the route\'s own address was being screened keeps the payer\'s own answer', async () => {
  const w = await world();
  const intentId = await w.topUp();
  w.s.verdict = (address) => (address === SOLVER ? null : 'REVIEW');
  await recordDeposit(w.deps(), { digest: DIGEST, intentId });
  const [before] = await w.deposits();
  assert.equal(before.originAddress, SOLVER);
  // "Check again" is screening the route's address when the open page confirms the payer, whose screening asks for a closer look.
  w.s.verdict = (address) => (address === SOLVER ? 'CLEAR' : 'REVIEW');
  w.s.onScreen = async (address) => {
    if (address !== SOLVER) return;
    w.s.onScreen = null;
    await recordDeposit(w.deps(), { digest: DIGEST, intentId, routeOrigin: { chain: 'ETHEREUM', address: PAYER } });
  };
  const answer = await recheckDeposit(w.deps(), before.id);
  const [after] = await w.deposits();
  assert.deepEqual([after.originAddress, after.screening.verdict, after.holdReasons.includes('screening_review')], [PAYER, 'REVIEW', true]);
  assert.deepEqual([answer.deposit.originAddress, answer.deposit.status], [PAYER, 'held']);
});

test('the job is closed without the schedule\'s secret, and has nothing that signs or sends', () => {
  const route = fs.readFileSync(new URL('../app/api/cron/held-deposits/route.ts', import.meta.url), 'utf8');
  assert.match(route, /if \(!secret\) return false;/);
  assert.match(route, /timingSafeEqual\(provided, expected\)/);
  const handle = route.slice(route.indexOf('async function handle'));
  assert.ok(handle.indexOf('!isAuthorized(request)') < handle.indexOf('recheckHeldMoneyForStaff'), 'the secret is checked before anything is read');
  assert.match(handle, /checked\.errors > 0\) return NextResponse\.json\([\s\S]*status: 502/);
  const job = fs.readFileSync(new URL('../lib/server/funding-recheck.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(route + job, /signTransaction|executeTransaction|operator-signer|openNearDeposit|sponsor/);
});
