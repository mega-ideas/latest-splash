/**
 * A NEAR Intents top-up is credited in full or held for a person to review,
 * one origin transfer counts once, and a node that fails never credits
 * (BSC build spec 4.2 rules 3, 6 and 7, and the failure table in 4.3). Every
 * origin chain the route takes is read the same way; Tron stands in for them
 * where the decision is the same, and BNB Chain is read where its node is.
 *
 * PGlite with every migration (0097 included). The route's Tron quotes are
 * its real signed answers, saved. Nodes are models behind a fake fetch, and
 * wallet keys are made here and thrown away. Nothing reaches a network.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils';

import { savedWallet } from './helpers/saved-wallet.mjs';
import { migratedDb } from './helpers/store-db.mjs';
import { kytProviderFromEnv } from '../lib/compliance/kyt.ts';
import { SUI_CCTP_MAINNET } from '../lib/funding/cctp-sui-mint.ts';
import { decideDeposit, HOLD_REASON_TEXT } from '../lib/funding/wallet-funding.ts';
import { ONE_CLICK_ASSETS } from '../lib/funding/near-origins.ts';
import { hex20ToTronAddress, tronAddressToHex20 } from '../lib/funding/tron.ts';
import { depositLine } from '../lib/wallet-page/labels.ts';
import { openNearDeposit, usdcMinorForPeg } from '../lib/server/funding-near.ts';
import { ERC20_TRANSFER_TOPIC, chainSlowNotice, originReaderFromEnv, settleNearDelivery } from '../lib/server/funding-near-origin.ts';
import { claimOriginTransfers, getIntent, originTransfersOf, patchIntent } from '../lib/server/wallet-funding-store.ts';
import { parseRate } from '../lib/money.ts';
import { addFundingSource, createFundingIntent, listWalletDeposits, quoteFunding, recheckDeposit, recordDeposit, sofReviewThresholdMinor, verifyWalletSource, walletSourceChallenge } from '../lib/server/wallet-funding.ts';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const DRY_TRON = fixture('one-click-dry-quote-tron-usdt');
const FIRM_TRON = fixture('one-click-firm-quote-tron-usdt');
const TRON_RECEIPT = fixture('tron-usdt-transfer');

const WALLET = normalizeSuiAddress(DRY_TRON.quoteRequest.recipient);
const USDC = normalizeStructTag(SUI_CCTP_MAINNET.usdcType);
const DEPOSIT = FIRM_TRON.quote.depositAddress;
const T0 = new Date(new Date(FIRM_TRON.quote.deadline).getTime() - 20 * 60 * 1000);
const SOLVER = normalizeSuiAddress('0x50');
const DIGEST = '5'.repeat(44);
const DIGEST_2 = '6'.repeat(44);
const TRON_TX = TRON_RECEIPT.id;
/** What the firm quote promised as the least out: the amount sent less the quoted fee. */
const PROMISED = BigInt(FIRM_TRON.quote.minAmountOut);
const DELIVERED = BigInt(FIRM_TRON.quote.amountOut);
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const noWait = { sleep: async () => {} };

function tronWallet() {
  const secret = secp256k1.utils.randomSecretKey();
  const hex20 = hex(keccak_256(secp256k1.getPublicKey(secret, false).subarray(1)).subarray(12));
  const sign = (text) => {
    const message = new TextEncoder().encode(text);
    const lead = new TextEncoder().encode(`\x19TRON Signed Message:\n${message.length}`);
    const sig = secp256k1.sign(keccak_256(Buffer.concat([lead, message])), secret, { prehash: false, format: 'recovered' });
    return `0x${hex(sig.subarray(1))}${(27 + sig[0]).toString(16)}`;
  };
  return { tron: hex20ToTronAddress(hex20), sign };
}

/** The saved Tron receipt, changed so that `from` paid this top-up's address. */
function receiptPaying(from) {
  const copy = structuredClone(TRON_RECEIPT);
  const pad = (address) => `${'0'.repeat(24)}${tronAddressToHex20(address)}`;
  const log = copy.log.find((l) => l.topics.length === 3);
  log.topics[1] = pad(from);
  log.topics[2] = pad(DEPOSIT);
  return copy;
}

/** A model Tron solidity node holding one receipt. */
const tronNode = (receipt) => async (url, init) => answer(JSON.parse(init.body).value === TRON_TX ? receipt : {});

/**
 * A top-up of 1,000 USDT on Tron, its address opened, and the route saying it
 * delivered `delivered` USDC on Sui in `digest`. Both can be changed later
 * (`w.deliver`), as can the reader. Alerts are collected, not sent.
 */
async function world({ delivered = DELIVERED, env = {}, origin, db: shared } = {}) {
  const db = shared ?? (await migratedDb()).db;
  const sui = new Map([[DIGEST, delivered]]);
  const state = { digest: DIGEST, origin };
  const route = {
    quote: async (request) => [DRY_TRON, FIRM_TRON].find((a) => a.quoteRequest.dry === request.dry),
    status: async () => ({ status: 'SUCCESS', updatedAt: T0.toISOString(), swapDetails: { originChainTxHashes: [{ hash: TRON_TX }], destinationChainTxHashes: [{ hash: state.digest }], amountOut: String(sui.get(state.digest)) } }),
  };
  const alerts = [];
  const deps = {
    db, orgId: 'acme', env: { NODE_ENV: 'test', ...env }, now: () => T0, network: 'mainnet',
    readWallet: async () => WALLET,
    readTransaction: async (digest) => (sui.has(digest)
      ? { digest, success: true, sender: SOLVER, timestampMs: T0.getTime(), balanceChanges: [{ address: WALLET, coinType: USDC, amount: String(sui.get(digest)) }, { address: SOLVER, coinType: USDC, amount: `-${sui.get(digest)}` }], events: [] }
      : null),
    kyt: kytProviderFromEnv({ NODE_ENV: 'test' }, { now: () => T0 }),
    companyName: async () => 'Acme Trading Sdn. Bhd.', coinTypes: { USDC }, splashAddresses: [], signedPartners: new Set(),
    bookReader: async () => ({ pair: 'USDT_USDC', bid: parseRate('0.9998'), ask: parseRate('1.0002'), mid: parseRate('1'), deviationBps: 0n, source: 'deepbook', asOf: T0.toISOString() }),
    nearRoute: route,
    originReader: (input) => state.origin(input),
    alert: async (a) => { alerts.push(a); },
  };
  // The wallet unconverted money goes back to is one the business saved and proved first.
  if (!shared) await savedWallet(db, { chain: 'TRON', address: DRY_TRON.quoteRequest.refundTo });
  const ask = { channel: 'swap', route: 'near_intents', sourceChain: 'TRON', fromToken: 'USDT', amountIn: '1000000000', refundTo: DRY_TRON.quoteRequest.refundTo };
  let n = 0;
  const topUp = async ({ open = true } = {}) => {
    const q = await quoteFunding(deps, ask);
    assert.equal(q.ok, true, JSON.stringify(q));
    n += 1;
    const made = await createFundingIntent(deps, { ...ask, acceptedArrivesMinMinor: q.quote.arrivesMinMinor, declaration: { sourceOfFunds: 'business_revenue', ownFunds: true }, userId: 'u', clientKey: `k-review-${n}-0001` });
    assert.equal(made.ok, true, JSON.stringify(made));
    if (!open) return made.intent.id;
    const opened = await openNearDeposit({ db, orgId: 'acme', network: 'mainnet', now: () => T0, route }, made.intent.id);
    assert.equal(opened.ok, true, JSON.stringify(opened));
    return made.intent.id;
  };
  const id = await topUp();
  const prove = async (w) => {
    const added = await addFundingSource(deps, 'u', { kind: 'wallet', chain: 'TRON', address: w.tron });
    const challenge = await walletSourceChallenge(deps, added.source.id);
    const verified = await verifyWalletSource(deps, { userId: 'u', sourceId: added.source.id, challengeId: challenge.challenge.id, signature: w.sign(challenge.challenge.message) });
    assert.equal(verified.ok, true, JSON.stringify(verified));
  };
  const deliver = (digest, amount) => { sui.set(digest, amount); state.digest = digest; };
  const setOrigin = (reader) => { state.origin = reader; };
  return { db, deps, id, topUp, prove, deliver, setOrigin, alerts, settle: (intentId = id) => settleNearDelivery(deps, intentId, recordDeposit), deposits: () => listWalletDeposits(deps) };
}

/** A payer proven by the business, paying this top-up's address on Tron. */
async function provenWorld(options = {}) {
  const payer = tronWallet();
  const w = await world({ ...options, origin: originReaderFromEnv({}, tronNode(receiptPaying(payer.tron)), noWait) });
  await w.prove(payer);
  return { ...w, payer };
}

// ─── Rule 3: credited in full, or held for review ────────────────────────

test('a delivery below what the quote promised is held for review and raises one alert, never credited short', async () => {
  const w = await provenWorld({ delivered: PROMISED - 1n });
  const settled = await w.settle();
  assert.equal(settled.origin.state, 'confirmed');
  const [deposit] = await w.deposits();
  assert.equal(deposit.status, 'held', 'a proven payer and a clean screening do not credit a short delivery');
  assert.deepEqual(deposit.holdReasons, ['delivery_short']);
  assert.equal(deposit.amountMinor, String(PROMISED - 1n), 'what arrived is recorded as it is, never topped up or rounded');
  assert.equal(w.alerts.length, 1);
  assert.equal(w.alerts[0].kind, 'funding_deposit_review');
  assert.deepEqual(w.alerts[0].reasons, ['delivery_short']);
  assert.equal(w.alerts[0].promisedMinMinor, PROMISED.toString());
  assert.equal(w.alerts[0].amountMinor, (PROMISED - 1n).toString());
  assert.equal(w.alerts[0].depositId, deposit.id);
  // Looked at again, it stays held for the person: nothing on the business's side makes it whole.
  const again = await recheckDeposit(w.deps, deposit.id);
  assert.equal(again.deposit.status, 'held');
  assert.ok(again.deposit.holdReasons.includes('delivery_short'));
  // Asked again, no second alert and no second deposit.
  await w.settle();
  assert.equal(w.alerts.length, 1);
  assert.equal((await w.deposits()).length, 1);
  // The business sees "Under review".
  const shown = depositLine({ asset: 'USDC', amountMinor: deposit.amountMinor, status: deposit.status, holdReasons: deposit.holdReasons, arrivedAt: null });
  assert.equal(shown.state, 'Under review');
  assert.equal(shown.reasons[0], HOLD_REASON_TEXT.delivery_short);
});

test('a delivery of exactly what the quote promised clears, with no alert', async () => {
  const w = await provenWorld({ delivered: PROMISED });
  await w.settle();
  const [deposit] = await w.deposits();
  assert.equal(deposit.status, 'cleared');
  assert.deepEqual(deposit.holdReasons, []);
  assert.equal(w.alerts.length, 0);
});

test('short and unconfirmed at first: still held for review once the payer is confirmed', async () => {
  const payer = tronWallet();
  const w = await world({ delivered: PROMISED - 10n, origin: originReaderFromEnv({}, tronNode({}), noWait) });
  await w.prove(payer);
  await w.settle();
  let [deposit] = await w.deposits();
  // The top-up names its saved wallet, but naming one clears nothing: who paid is not confirmed yet.
  assert.deepEqual(deposit.holdReasons, ['origin_unconfirmed', 'delivery_short']);
  assert.equal(w.alerts.length, 1);
  w.setOrigin(originReaderFromEnv({}, tronNode(receiptPaying(payer.tron)), noWait));
  await w.settle();
  [deposit] = await w.deposits();
  assert.equal(deposit.status, 'held');
  assert.deepEqual(deposit.holdReasons, ['delivery_short']);
  assert.equal(w.alerts.length, 1, 'the same reason is not raised twice');
});

test('the decision itself: a short delivery or a review above the threshold always holds', () => {
  const clean = { source: { status: 'verified', firstUse: 'passed' }, screening: { verdict: 'CLEAR' } };
  assert.deepEqual(decideDeposit(clean), { status: 'cleared', reasons: [] });
  assert.deepEqual(decideDeposit({ ...clean, deliveryShort: true }), { status: 'held', reasons: ['delivery_short'] });
  assert.deepEqual(decideDeposit({ ...clean, fundsReview: true }), { status: 'held', reasons: ['funds_review'] });
  assert.deepEqual(decideDeposit({ ...clean, deliveryShort: true, screening: { verdict: 'BLOCK' } }), { status: 'blocked', reasons: [] });
});

// ─── Rule 6: source of funds above the threshold ─────────────────────────

test('the source-of-funds threshold: blank holds nothing for size; a number is USDC, up to six decimals', () => {
  assert.equal(sofReviewThresholdMinor({}), null);
  assert.equal(sofReviewThresholdMinor({ FUNDING_SOF_REVIEW_THRESHOLD_USDC: '' }), null);
  assert.equal(sofReviewThresholdMinor({ FUNDING_SOF_REVIEW_THRESHOLD_USDC: ' 500 ' }), 500_000_000n);
  assert.equal(sofReviewThresholdMinor({ FUNDING_SOF_REVIEW_THRESHOLD_USDC: '0.000001' }), 1n);
  assert.equal(sofReviewThresholdMinor({ FUNDING_SOF_REVIEW_THRESHOLD_USDC: '0' }), 0n);
  for (const bad of ['-1', '1e6', '1.0000001', 'ten']) assert.equal(sofReviewThresholdMinor({ FUNDING_SOF_REVIEW_THRESHOLD_USDC: bad }), null, bad);
});

test('a top-up above the threshold is held for review with its declaration; at or below it clears', async () => {
  const above = await provenWorld({ env: { FUNDING_SOF_REVIEW_THRESHOLD_USDC: '500' } });
  await above.settle();
  const [held] = await above.deposits();
  assert.equal(held.status, 'held');
  assert.deepEqual(held.holdReasons, ['funds_review']);
  assert.equal(above.alerts.length, 1);
  const raised = above.alerts[0];
  assert.deepEqual(raised.reasons, ['funds_review']);
  assert.equal(raised.thresholdMinor, '500000000');
  assert.equal(raised.declaration.sourceOfFunds, 'business_revenue');
  assert.equal(raised.declaration.declaredAt, T0.toISOString());
  assert.equal((await recheckDeposit(above.deps, held.id)).deposit.status, 'held', 'a person decides, not a recheck');
  assert.equal(depositLine({ ...held, arrivedAt: null }).state, 'Under review');

  const below = await provenWorld({ env: { FUNDING_SOF_REVIEW_THRESHOLD_USDC: '1000' } });
  await below.settle();
  const [cleared] = await below.deposits();
  assert.equal(cleared.status, 'cleared');
  assert.equal(below.alerts.length, 0);
});

// ─── Rule 7: one origin transfer credits at most once ───────────────────────

test('the same origin transaction, read twice for the same top-up, credits once and is claimed once', async () => {
  const w = await provenWorld();
  const first = await w.settle();
  assert.equal(first.recorded, 1);
  // The route reports it again (a retry, a second poll): nothing new.
  const second = await w.settle();
  assert.equal(second.recorded, 0);
  const deposits = await w.deposits();
  assert.equal(deposits.length, 1);
  assert.equal(deposits[0].status, 'cleared');
  const claims = await originTransfersOf(w.db, 'acme', w.id);
  const logIndex = receiptPaying(w.payer.tron).log.findIndex((l) => l.topics.length === 3);
  assert.deepEqual(claims.map((c) => [c.chain, c.txHash, c.logIndex, c.intentId]), [['TRON', TRON_TX.toLowerCase(), logIndex, w.id]]);
});

test('the same origin transaction named for a second top-up is refused there: its delivery stays held', async () => {
  const w = await provenWorld();
  await w.settle();
  // A second top-up with an address of its own (one address is one top-up's: provider_ref is unique). The
  // route says the same Tron transaction paid it, delivered in another Sui transaction, and the reader,
  // here a stand-in, confirms that transfer again: the database is what refuses it.
  const other = await w.topUp({ open: false });
  const first = await getIntent(w.db, 'acme', w.id);
  await patchIntent(w.db, 'acme', other, { providerRef: 'near:TOtherAddressForTheSecondTopUp1', instructions: { deposit: { ...first.instructions.deposit, address: 'TOtherAddressForTheSecondTopUp1' } } });
  const logIndex = receiptPaying(w.payer.tron).log.findIndex((l) => l.topics.length === 3);
  w.setOrigin(async () => ({ state: 'confirmed', chain: 'TRON', address: w.payer.tron, amountIn: 1_000_000_000n, txIds: [TRON_TX], transfers: [{ txId: TRON_TX.toLowerCase(), logIndex }] }));
  w.deliver(DIGEST_2, DELIVERED);
  const refused = await w.settle(other);
  assert.equal(refused.origin.state, 'unconfirmed');
  assert.match(refused.origin.reason, /already paid another top-up/);
  const second = (await w.deposits()).find((d) => d.intentId === other);
  assert.equal(second.status, 'held', 'the same transfer does not clear a second deposit');
  assert.ok(second.holdReasons.includes('origin_unconfirmed'));
  assert.equal(second.originChain, 'SUI', 'not attributed to the payer of the first top-up');
  assert.equal((await originTransfersOf(w.db, 'acme', other)).length, 0);
  // The first keeps its claim and its cleared deposit.
  assert.equal((await originTransfersOf(w.db, 'acme', w.id)).length, 1);
  assert.equal((await w.deposits()).find((d) => d.intentId === w.id).status, 'cleared');
});

test('the claim itself: once per (chain, hash, log index), all or none, across businesses, and safe under a race', async () => {
  const { db, client } = await migratedDb();
  const now = T0;
  const intent = async (id, orgId, status = 'arriving', instructions = {}) => {
    await client.exec(`INSERT INTO funding_intents (id, org_id, client_key, channel, asset, source_chain, amount_minor, wallet_address, quote, instructions, status, purpose, created_by, expires_at)
      VALUES ('${id}', '${orgId}', 'ck-${id}', 'swap', 'USDT', 'BSC', 1, '${WALLET}', '{}'::jsonb, '${JSON.stringify(instructions)}'::jsonb, '${status}', 'top_up', 'u', now() + interval '1 day')`);
  };
  await intent('fi_a', 'acme');
  await intent('fi_b', 'northwind');
  await intent('fi_c', 'acme');
  const tx = `0x${'cd'.repeat(32)}`;
  const claim = (orgId, intentId, transfers, chain = 'BSC') => claimOriginTransfers(db, { orgId, intentId, chain, transfers, now });

  assert.deepEqual(await claim('acme', 'fi_a', [{ txHash: tx, logIndex: 3 }]), { ok: true });
  assert.deepEqual(await claim('acme', 'fi_a', [{ txHash: tx, logIndex: 3 }]), { ok: true }, 'the same top-up again: a no-op');
  assert.deepEqual(await claim('northwind', 'fi_b', [{ txHash: tx, logIndex: 3 }]), { ok: false, heldBy: { orgId: 'acme', intentId: 'fi_a' } }, 'another business cannot take it');
  // Another log in the same transaction is another transfer; the same hash on another chain is another transaction.
  assert.deepEqual(await claim('northwind', 'fi_b', [{ txHash: tx, logIndex: 4 }]), { ok: true });
  assert.deepEqual(await claim('northwind', 'fi_b', [{ txHash: tx, logIndex: 3 }], 'ARBITRUM'), { ok: true });
  // All or none: one taken transfer refuses the lot, and nothing of it is kept.
  const refused = await claim('acme', 'fi_c', [{ txHash: `0x${'ef'.repeat(32)}`, logIndex: 0 }, { txHash: tx, logIndex: 4 }]);
  assert.equal(refused.ok, false);
  assert.equal((await originTransfersOf(db, 'acme', 'fi_c')).length, 0);

  // A move that ended without ever being sent lets go of its transfers; one that was sent keeps them.
  await intent('fi_unsent', 'acme', 'failed', { move: { payload: 'x' } });
  await intent('fi_sent', 'acme', 'failed', { move: { payload: 'x', sentAt: now.toISOString() } });
  const loose = `0x${'aa'.repeat(32)}`;
  const kept = `0x${'bb'.repeat(32)}`;
  assert.equal((await claim('acme', 'fi_unsent', [{ txHash: loose, logIndex: -1 }], 'TRON')).ok, true);
  assert.equal((await claim('acme', 'fi_sent', [{ txHash: kept, logIndex: -1 }], 'TRON')).ok, true);
  assert.equal((await claim('acme', 'fi_c', [{ txHash: loose, logIndex: -1 }], 'TRON')).ok, true, 'passes to the new one');
  assert.equal((await originTransfersOf(db, 'acme', 'fi_c'))[0].txHash, loose);
  assert.equal((await claim('acme', 'fi_c', [{ txHash: kept, logIndex: -1 }], 'TRON')).ok, false);

  // Two at once for the same transfer: exactly one wins.
  await intent('fi_x', 'acme');
  await intent('fi_y', 'northwind');
  const raced = `0x${'99'.repeat(32)}`;
  const results = await Promise.all([claim('acme', 'fi_x', [{ txHash: raced, logIndex: 0 }]), claim('northwind', 'fi_y', [{ txHash: raced, logIndex: 0 }])]);
  assert.equal(results.filter((r) => r.ok).length, 1);
});

// ─── The EVM reader names the Transfer it matched ───────────────────────

const PAYER = '0x2222222222222222222222222222222222222222';
const BSC_DEPOSIT = '0x1111111111111111111111111111111111111111';
const BSC_TX = `0x${'AB'.repeat(32)}`;
const ONE = 10n ** 18n;
const word = (address) => `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}`;
const transferLog = ({ contract = ONE_CLICK_ASSETS.BSC_USDT.contract, from = PAYER, to = BSC_DEPOSIT, amount = 1_000n * ONE } = {}) => ({ address: contract, topics: [ERC20_TRANSFER_TOPIC, word(from), word(to)], data: `0x${amount.toString(16).padStart(64, '0')}`, removed: false });

/** A model BNB Chain node. `fail` answers each call's first `fail` tries with `failWith` (a throw, or an HTTP status). */
function bscNode({ logs, fail = 0, failWith = 'throw' }) {
  const tries = new Map();
  const asked = [];
  const fetcher = async (url, init) => {
    const body = JSON.parse(init.body);
    asked.push(body.method);
    const n = (tries.get(body.method) ?? 0) + 1;
    tries.set(body.method, n);
    if (n <= fail) {
      if (failWith === 'throw') throw new Error('socket hang up');
      return answer({ error: 'busy' }, failWith);
    }
    const receipt = { transactionHash: BSC_TX.toLowerCase(), status: '0x1', blockNumber: '0x100', logs };
    const result = { eth_chainId: '0x38', eth_getTransactionReceipt: receipt, eth_getBlockByNumber: { number: '0x200' }, eth_blockNumber: '0x10e' }[body.method] ?? null;
    return answer({ jsonrpc: '2.0', id: 1, result });
  };
  return { fetcher, asked };
}
const readBsc = (node, options = noWait) => originReaderFromEnv({}, node.fetcher, options)({ origin: 'BSC_USDT', depositAddress: BSC_DEPOSIT, txIds: [BSC_TX] });

test('the EVM reader names the Transfer log it matched, by its place in the receipt', async () => {
  // Another coin's Transfer first, then the payment: the payment is log 1. The hash is kept in lower case.
  const reading = await readBsc(bscNode({ logs: [transferLog({ contract: ONE_CLICK_ASSETS.BSC_USDC.contract }), transferLog()] }));
  assert.equal(reading.state, 'confirmed');
  assert.deepEqual(reading.transfers, [{ txId: BSC_TX.toLowerCase(), logIndex: 1 }]);
  // Two payments by the same wallet in one transaction: two transfers, each claimed.
  const two = await readBsc(bscNode({ logs: [transferLog({ amount: ONE }), transferLog({ amount: 2n * ONE })] }));
  assert.equal(two.amountIn, 3n * ONE);
  assert.deepEqual(two.transfers.map((t) => t.logIndex), [0, 1]);
});

// ─── 4.3: the node is down ────────────────────────────────────────────

test('BNB Chain node down: asked again, then pending and slow, with the line the business sees; never confirmed', async () => {
  const down = bscNode({ logs: [transferLog()], fail: 99 });
  const slept = [];
  const reading = await readBsc(down, { sleep: async (ms) => { slept.push(ms); } });
  assert.equal(reading.state, 'pending');
  assert.equal(reading.slow, true);
  assert.equal(reading.notice, chainSlowNotice('BSC'));
  assert.match(reading.notice, /^BNB Chain is slow\./);
  assert.doesNotMatch(reading.notice, /[\u2013\u2014]/);
  assert.deepEqual(down.asked, ['eth_chainId', 'eth_chainId'], 'one retry, then it stops: nothing past a node that does not answer');
  assert.deepEqual(slept, [250]);
  // A 503 and a 429 are the same as no answer.
  for (const status of [503, 429]) {
    const busy = await readBsc(bscNode({ logs: [transferLog()], fail: 99, failWith: status }));
    assert.equal(busy.state, 'pending', String(status));
    assert.equal(busy.slow, true, String(status));
  }
  // One failure that the retry gets past: the payment is read as usual.
  const flaky = bscNode({ logs: [transferLog()], fail: 1 });
  const recovered = await readBsc(flaky);
  assert.equal(recovered.state, 'confirmed');
  assert.equal(recovered.slow, undefined);
  // Not final yet is not slow: nothing failed.
  const early = await originReaderFromEnv({ BSC_CONFIRMATIONS: '100' }, bscNode({ logs: [transferLog()] }).fetcher, noWait)({ origin: 'BSC_USDT', depositAddress: BSC_DEPOSIT, txIds: [BSC_TX] });
  assert.equal(early.state, 'pending');
  assert.equal(early.slow, undefined);
});

test('a node that is down while a delivery is recorded: held, never credited, no crash, and cleared once it answers', async () => {
  const payer = tronWallet();
  const w = await world({ origin: originReaderFromEnv({}, async () => { throw new Error('timeout'); }, noWait) });
  await w.prove(payer);
  const settled = await w.settle();
  assert.equal(settled.origin.state, 'pending');
  assert.equal(settled.origin.slow, true);
  assert.match(settled.origin.notice, /^Tron is slow\./);
  let [deposit] = await w.deposits();
  assert.equal(deposit.status, 'held');
  assert.ok(deposit.holdReasons.includes('origin_unconfirmed'));
  assert.equal(w.alerts.length, 0, 'a slow node is not a review');
  w.setOrigin(originReaderFromEnv({}, tronNode(receiptPaying(payer.tron)), noWait));
  await w.settle();
  [deposit] = await w.deposits();
  assert.equal(deposit.status, 'cleared');
});

// ─── The USDT peg guard is asked in USDC's units ───────────────────────────

test('the peg guard sizes an 18-decimal coin in USDC minor units, not its own', async () => {
  assert.equal(usdcMinorForPeg(2_000n * ONE, 18), 2_000_000_000n);
  assert.equal(usdcMinorForPeg(1n, 18), 0n, 'below one USDC minor unit rounds down for the guard; the quote itself refuses it');
  assert.equal(usdcMinorForPeg(1_000_000n, 6), 1_000_000n);
  assert.equal(usdcMinorForPeg(25n, 1), 2_500_000n);
});
