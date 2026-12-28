/**
 * Paying a supplier on BNB Chain through NEAR Intents (BSC build spec section 5):
 * lib/payouts/near-bsc.ts, lib/payouts/bsc-delivery.ts, lib/server/bsc-payouts.ts.
 * Everything outside is a fake: the route answers from memory and signs with
 * a key made here, BNB Chain and Sui are models, the screening provider says
 * what each test tells it to, and no request leaves the process.
 */
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';

import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { normalizeSuiAddress, toBase58 } from '@mysten/sui/utils';
import { eq } from 'drizzle-orm';

import { migratedDb } from './helpers/store-db.mjs';
import { bscPayouts } from '../lib/db/schema.ts';
import { destinationKind, normalizeBscAddress, parseDestination } from '../lib/fees/destination.ts';
import { FEE_KIND, FeeKindMismatchError } from '../lib/fees/schedule.ts';
import { oneClickSignedText } from '../lib/funding/near-intents-signature.ts';
import { ONE_CLICK_ASSETS } from '../lib/funding/near-origins.ts';
import { bscReaderFromEnv } from '../lib/payouts/bsc-delivery.ts';
import { bscFollowEveryMs, bscPayoutLine, bscUnitsText } from '../lib/payouts/bsc-payout-words.ts';
import { buildPayoutQuoteRequest, checksumAddress, nearBscAdapter, quoteWindowMs, rateMicroOf, supplierAddress } from '../lib/payouts/near-bsc.ts';
import {
  addBscRecipient,
  bscPayoutBeforeSign,
  bscPayoutExecuted,
  bscProofChallenge,
  confirmBscRefund,
  createBscPayout,
  followBscPayouts,
  pollBscPayout,
  pollBscPayouts,
  previewBscPayout,
  proveBscRecipient,
  requoteBscPayout,
} from '../lib/server/bsc-payouts.ts';
import { V2_KIND } from '../lib/server/sui-v2-builders.ts';
import { assertPurposeShape } from '../lib/server/wallet-signing.ts';

const ORG = 'acme';
const WALLET = normalizeSuiAddress(`0x${'a1'.repeat(32)}`);
const USDC_TYPE = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC';
// EIP-55's own published example, and the same address with one letter's case changed.
const CHECKSUMMED = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const BAD_CHECKSUM = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD';
const SUPPLIER = CHECKSUMMED.toLowerCase();
const TX = `0x${'ab'.repeat(32)}`;
const T0 = new Date('2026-12-22T09:00:00.000Z');
const ENV = { NODE_ENV: 'test', PAYOUT_NEAR_BSC_ENABLED: 'true', PAYOUT_NEAR_BSC_QUOTE_WINDOW_MINUTES: '60', BSC_CONFIRMATIONS: '15' };

// The route's signing key, made here: the adapter is told to check against it.
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const SIGNING_KEY = `ed25519:${toBase58(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32))}`;
const signed = (body) => ({ ...body, signature: `ed25519:${toBase58(sign(null, Buffer.from(oneClickSignedText(body), 'utf8'), privateKey))}` });

/** The route as a model: each real quote gets a fresh Sui deposit address and a deadline two days after Splash's. */
function fakeRoute() {
  let n = 0;
  const route = {
    asked: [],
    statuses: new Map(),
    async quote(request) {
      route.asked.push(request);
      n += 1;
      const out = BigInt(request.amount) * 10n ** 12n * 999n / 1000n;
      const quote = { amountIn: request.amount, amountInFormatted: '0', amountInUsd: '0', minAmountIn: request.amount, amountOut: out.toString(), amountOutFormatted: '0', amountOutUsd: '0', minAmountOut: (out * 995n / 1000n).toString(), timeEstimate: 40 };
      if (!request.dry) Object.assign(quote, { depositAddress: normalizeSuiAddress(`0x${n.toString(16).padStart(4, '0')}${'d'.repeat(60)}`), deadline: new Date(Date.parse(request.deadline) + 2 * 86_400_000).toISOString() });
      return signed({ quote, quoteRequest: { ...request, depositMode: 'SIMPLE' }, timestamp: new Date().toISOString(), correlationId: `corr-${n}` });
    },
    async status(depositAddress) {
      return route.statuses.get(depositAddress) ?? null;
    },
  };
  return route;
}

/** A screening provider that answers what `verdicts` says for an address (CLEAR otherwise). */
function fakeKyt(verdicts = new Map(), clock = () => T0) {
  let n = 0;
  return { id: 'test-kyt', screen: async ({ address }) => ({ provider: 'test-kyt', verdict: verdicts.get(address) ?? 'CLEAR', reference: `ref-${(n += 1)}`, detail: '', screenedAt: clock().toISOString(), riskScore: null }) };
}

async function world(over = {}) {
  const { db } = await migratedDb();
  let now = T0;
  const clock = () => now;
  const route = fakeRoute();
  const verdicts = new Map();
  const opened = [];
  const closed = [];
  const alerts = [];
  const feeAsked = [];
  const env = { ...ENV, ...(over.env ?? {}) };
  const deps = {
    db,
    orgId: ORG,
    env,
    now: clock,
    partner: () => nearBscAdapter(over.route === null ? null : route, env, { signingKey: SIGNING_KEY }),
    laneConfirmed: async () => true,
    reader: { delivery: async () => ({ state: 'unreadable', reason: 'no model' }), isContract: async () => false, ...(over.reader ?? {}) },
    kyt: fakeKyt(verdicts, clock),
    maxAgeMs: 24 * 3_600_000,
    walletMembers: async () => ({ ok: true, address: WALLET, members: { quorum: 2 }, singleSigner: false }),
    payoutFee: async (principalMinor) => {
      feeAsked.push(principalMinor);
      return { feeMinor: 250_000n, feesOn: true };
    },
    registry: async () => ({ isBusinessWallet: false, isPartnerAddress: false }),
    limits: async () => ({ per_payment: 2_000_000_000n, daily: 5_000_000_000n, monthly: 20_000_000_000n, days: 1 }),
    originator: async () => ({ legalName: 'Acme Trading Sdn Bhd', registrationNumber: '202401234567', addressCountry: 'MY' }),
    paymentRecord: async () => ({ ok: true, contentHash: new Uint8Array(32).fill(7), walrusBlobId: new Uint8Array(8).fill(9) }),
    intentIdOf: (ref) => `0x${Buffer.from(keccak_256(ref)).toString('hex')}`,
    openPayment: async (input) => {
      opened.push(input);
      return { ok: true, request: { id: `req_${opened.length}`, status: 'collecting' } };
    },
    closeRequest: async (id) => {
      closed.push(id);
      return true;
    },
    alert: async (a) => {
      alerts.push(a);
    },
    ...(over.deps ?? {}),
  };
  const poll = {
    db,
    env,
    now: clock,
    partner: deps.partner,
    reader: deps.reader,
    readSuiTransaction: over.readSuiTransaction ?? (async () => null),
    usdcType: USDC_TYPE,
    alert: deps.alert,
  };
  return { db, deps, poll, route, verdicts, opened, closed, alerts, feeAsked, setNow: (d) => { now = d; } };
}

async function supplier(w, address = CHECKSUMMED) {
  const added = await addBscRecipient(w.deps, 'user_owner', { address, holderName: 'Shenzhen Parts Co', country: 'CN' });
  assert.equal(added.ok, true, JSON.stringify(added));
  return added.recipient;
}

async function payout(w, recipientId, key = 'key-00000001', amount = '500000000') {
  const preview = await previewBscPayout(w.deps, 'user_owner', { recipientId, token: 'USDT', amountMinor: amount });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  return createBscPayout(w.deps, 'user_owner', { clientKey: key, recipientId, token: 'USDT', amountMinor: amount, acceptedMinOutUnits: preview.quote.minAmountOutUnits, maxFeeMinor: preview.quote.maxFeeMinor });
}

const row = async (w, id) => (await w.db.select().from(bscPayouts).where(eq(bscPayouts.id, id)))[0];
const storedRequest = (r, over = {}) => ({
  id: r.signingRequestId,
  orgId: ORG,
  purpose: 'near_bsc_payout',
  requestedBy: 'user_owner',
  status: 'collecting',
  executedDigest: null,
  summary: { description: { actions: [{ type: 'withdraw' }, { type: 'open_intent', recipient: r.depositAddress, amountMinor: r.amountMinor.toString(), kind: r.feeKind }] } },
  ...over,
});

// ─── Pure parts ─────────────────────────────────────────────────────────────

test('6 and 18 decimals: USDC in, USDT out, round trip without loss', async () => {
  // 1 USDC (6 decimals) for 1 USDT (18 decimals) is a rate of exactly 1.000000.
  assert.equal(rateMicroOf(1_000_000n, 10n ** 18n), 1_000_000n);
  assert.equal(rateMicroOf(2_500_000n, 2_495_000_000_000_000_000n), 998_000n);
  assert.equal(bscUnitsText(1234n * 10n ** 18n + 5n * 10n ** 17n), '1,234.5');
  assert.equal(bscUnitsText(1n), '0', 'below the places shown, rounded down');
  // 50,000 tokens is above what a bigint column holds; it is kept as digits and read back exactly.
  const w = await world();
  const r = await supplier(w);
  const made = await payout(w, r.id, 'key-big-amount', '1900000000');
  assert.equal(made.ok, true);
  const stored = await row(w, made.payout.id);
  assert.equal(BigInt(stored.amountOutUnits), 1_900_000_000n * 10n ** 12n * 999n / 1000n);
  assert.equal(stored.amountMinor, 1_900_000_000n);
  assert.ok(BigInt(stored.amountOutUnits) > 2n ** 63n);
});

test('the address must be EIP-55 (lower case accepted, mixed case checked); a wrong chain id is never read as paid', async () => {
  assert.equal(supplierAddress(CHECKSUMMED), SUPPLIER);
  assert.equal(supplierAddress(SUPPLIER), SUPPLIER);
  assert.equal(supplierAddress(BAD_CHECKSUM), null);
  assert.equal(supplierAddress('0x1234'), null);
  assert.equal(checksumAddress(SUPPLIER), CHECKSUMMED);
  assert.equal(normalizeBscAddress(BAD_CHECKSUM), null);
  assert.equal(parseDestination({ type: 'near_intents_bsc', address: BAD_CHECKSUM, token: 'USDT' }), null);
  assert.deepEqual(parseDestination({ type: 'near_intents_bsc', address: CHECKSUMMED, token: 'USDT' }), { type: 'near_intents_bsc', address: SUPPLIER, token: 'USDT' });
  const w = await world();
  const refused = await addBscRecipient(w.deps, 'user_owner', { address: BAD_CHECKSUM, holderName: 'Shenzhen Parts Co' });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'bad_address');
  // A node on another chain (chain id 1) is not BNB Chain: unreadable, so the poll never pays on it.
  const rpc = (answers) => async (_url, init) => {
    const { method } = JSON.parse(init.body);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: answers[method] }), { status: 200 });
  };
  const reader = bscReaderFromEnv({ ...ENV, BSC_RPC_URL: 'https://bsc.example.test' }, rpc({ eth_chainId: '0x1', eth_getTransactionReceipt: { status: '0x1', blockNumber: '0x10', logs: [] }, eth_blockNumber: '0x100' }));
  const reading = await reader.delivery({ txHash: TX, token: 'USDT', supplier: SUPPLIER, minUnits: 1n });
  assert.equal(reading.state, 'unreadable');
});

test('the fee is the kind for money that leaves Sui, from the one fee source, and is kept with the payout; a deposit address held as a business wallet is refused', async () => {
  assert.equal(destinationKind({ type: 'near_intents_bsc', address: SUPPLIER, token: 'USDT' }), FEE_KIND.EXCHANGE);
  assert.throws(() => destinationKind({ type: 'near_intents_bsc', address: SUPPLIER, token: 'USDT' }, { isBusinessWallet: true, isPartnerAddress: false }), FeeKindMismatchError);
  const w = await world();
  const r = await supplier(w);
  const made = await payout(w, r.id);
  assert.equal(made.ok, true);
  assert.ok(w.feeAsked.every((p) => p === 500_000_000n), 'the fee is asked of FeeConfig for this principal');
  const pay = w.opened[0].payment;
  assert.equal(pay.kind, V2_KIND.EXCHANGE);
  assert.equal((await w.db.select().from(bscPayouts))[0].feeKind, FEE_KIND.EXCHANGE);
  assert.equal(pay.maxFeeMinor, 250_000n);
  assert.equal(pay.recipient, w.opened[0].depositAddress);
  assert.equal(pay.settleByMs, BigInt(T0.getTime() + quoteWindowMs(ENV)), "Splash's deadline is the chain's too");

  const w2 = await world({ deps: { registry: async () => ({ isBusinessWallet: true, isPartnerAddress: false }) } });
  const r2 = await supplier(w2);
  const refused = await payout(w2, r2.id);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'wrong_destination');
  assert.equal(w2.opened.length, 0);
});

test('the owners sign only the composed payment to this deposit address, as either kind of a plain address', () => {
  const dep = normalizeSuiAddress(`0x${'d'.repeat(64)}`);
  const d = (o = {}) => ({ actions: [{ type: 'withdraw', amountMinor: '1000250000' }, { type: 'open_intent', recipient: dep, amountMinor: '1000000000', kind: 2, expiresAtMs: '100', ...o }, { type: 'pay_intent', maxFeeMinor: '250000', settleByMs: '100' }, { type: 'anchor_receipt' }, { type: 'delete_intent' }] });
  for (const kind of [1, 2]) assertPurposeShape('near_bsc_payout', d({ kind }), { recipient: dep, amountMinor: 1_000_000_000n });
  for (const kind of [0, 3]) assert.throws(() => assertPurposeShape('near_bsc_payout', d({ kind }), { recipient: dep, amountMinor: 1_000_000_000n }));
  assert.throws(() => assertPurposeShape('near_bsc_payout', d({ kind: 4 }), { recipient: dep, amountMinor: 1_000_000_000n }));
  assert.throws(() => assertPurposeShape('near_bsc_payout', d({ recipient: WALLET }), { recipient: dep, amountMinor: 1_000_000_000n }));
  assert.throws(() => assertPurposeShape('near_bsc_payout', d(), { recipient: dep, amountMinor: 1n }));
});

test('a payout is signed as the kind it was prepared with: one from before the new price still is, a swapped kind never', async () => {
  const w = await world();
  const made = await payout(w, (await supplier(w)).id);
  assert.equal(made.ok, true);
  const sign = async (feeKind) => bscPayoutBeforeSign(w.deps, storedRequest({ ...(await row(w, made.payout.id)), feeKind }));
  assert.equal(await sign(2), null);
  assert.equal((await sign(1))?.code, 'payout_changed', 'a cheaper kind in the bytes is refused');
  await w.db.update(bscPayouts).set({ feeKind: 1 });
  assert.equal(await sign(1), null, 'prepared before 26 Dec 2026');
  assert.equal((await sign(2))?.code, 'payout_changed');
  await assert.rejects(w.db.update(bscPayouts).set({ feeKind: 4 }), 'the table takes no other kind');
});

// ─── The payout ─────────────────────────────────────────────────────────────

test('the same Idempotency-Key is one payout and one payment; the intent id is unique for life', async () => {
  const w = await world();
  const r = await supplier(w);
  const first = await payout(w, r.id, 'key-same-00001');
  assert.equal(first.ok, true);
  assert.equal(first.created, true);
  const again = await payout(w, r.id, 'key-same-00001');
  assert.equal(again.ok, true);
  assert.equal(again.created, false);
  assert.equal(again.payout.id, first.payout.id);
  assert.equal(w.opened.length, 1, 'one signing request');
  const rows = await w.db.select().from(bscPayouts);
  assert.equal(rows.length, 1);
  // The intent id is the payout's key in the database too.
  const dup = { ...rows[0], id: 'bsp_dup', clientKey: 'key-other-00001', paymentRef: 'ff'.repeat(32), depositAddress: normalizeSuiAddress('0x99') };
  await assert.rejects(w.db.insert(bscPayouts).values(dup));
  // Reused key, different payout: refused.
  const other = await createBscPayout(w.deps, 'user_owner', { clientKey: 'key-same-00001', recipientId: r.id, token: 'USDT', amountMinor: '7000000', acceptedMinOutUnits: '1', maxFeeMinor: '250000' });
  assert.equal(other.code, 'idempotency_key_reused');
});

test('above 1,000 USDC a second owner signs: a wallet one owner signs alone is refused', async () => {
  const w = await world({ deps: { walletMembers: async () => ({ ok: true, address: WALLET, members: {}, singleSigner: true }) } });
  const r = await supplier(w);
  const over = await previewBscPayout(w.deps, 'user_owner', { recipientId: r.id, token: 'USDT', amountMinor: '1000000001' });
  assert.equal(over.code, 'second_owner_required');
  const at = await previewBscPayout(w.deps, 'user_owner', { recipientId: r.id, token: 'USDT', amountMinor: '1000000000' });
  assert.equal(at.ok, true);
});

test('over the cap is refused: per payment, and the day', async () => {
  const w = await world({ deps: { limits: async () => ({ per_payment: 600_000_000n, daily: 900_000_000n, monthly: 20_000_000_000n, days: 1 }) } });
  const r = await supplier(w);
  const big = await previewBscPayout(w.deps, 'user_owner', { recipientId: r.id, token: 'USDT', amountMinor: '700000000' });
  assert.equal(big.code, 'over_limit');
  assert.equal((await payout(w, r.id, 'key-cap-000001', '500000000')).ok, true);
  const second = await previewBscPayout(w.deps, 'user_owner', { recipientId: r.id, token: 'USDT', amountMinor: '500000000' });
  assert.equal(second.code, 'over_limit');
  assert.equal(second.limit, 'daily');
});

test('a sanctioned supplier is refused when added and again immediately before the send; an unclear answer holds', async () => {
  const w = await world();
  w.verdicts.set(SUPPLIER, 'BLOCK');
  const refused = await addBscRecipient(w.deps, 'user_owner', { address: CHECKSUMMED, holderName: 'Shenzhen Parts Co' });
  assert.equal(refused.ok, false);
  assert.equal(refused.status, 403);
  assert.match(refused.error, /Cannot pay this address/);

  const w2 = await world();
  const r = await supplier(w2);
  const made = await payout(w2, r.id);
  const before = await row(w2, made.payout.id);
  assert.equal(await bscPayoutBeforeSign(w2.deps, storedRequest(before)), null, 'clear: signing goes on');
  w2.verdicts.set(SUPPLIER, 'BLOCK');
  const refusal = await bscPayoutBeforeSign(w2.deps, storedRequest(before));
  assert.equal(refusal.code, 'recipient_blocked');
  const after = await row(w2, made.payout.id);
  assert.equal(after.status, 'cancelled');
  assert.equal(bscPayoutLine(after).state, 'Cannot pay this address');

  const w3 = await world();
  const r3 = await supplier(w3);
  const m3 = await payout(w3, r3.id);
  w3.verdicts.set(SUPPLIER, 'REVIEW');
  const held = await bscPayoutBeforeSign(w3.deps, storedRequest(await row(w3, m3.payout.id)));
  assert.equal(held.code, 'screening_hold');
  assert.equal((await row(w3, m3.payout.id)).status, 'held');
  assert.equal(w3.alerts[0].reason, 'screening_hold');
});

test("after Splash's deadline the send is refused, and the payout is priced again to a new deposit address and signed again", async () => {
  const w = await world();
  const r = await supplier(w);
  const made = await payout(w, r.id);
  const first = await row(w, made.payout.id);
  assert.ok(first.routeDeadline > first.quoteDeadline, "the route's deadline is later; Splash's is the one kept");
  const early = await requoteBscPayout(w.deps, 'user_owner', first.id);
  assert.equal(early.code, 'price_still_stands');
  w.setNow(new Date(first.quoteDeadline.getTime() + 1));
  const late = await bscPayoutBeforeSign(w.deps, storedRequest(first));
  assert.equal(late.code, 'price_expired');
  assert.equal(bscPayoutLine(first, new Date(first.quoteDeadline.getTime() + 1)).state, 'Price passed');
  const again = await requoteBscPayout(w.deps, 'user_owner', first.id);
  assert.equal(again.ok, true, JSON.stringify(again));
  const second = await row(w, first.id);
  assert.notEqual(second.depositAddress, first.depositAddress);
  assert.equal(second.intentId, first.intentId, 'one payment for life');
  assert.equal(second.quoteCount, 2);
  assert.deepEqual(w.closed, [first.signingRequestId], 'the old request is closed first');
  assert.equal(w.opened.length, 2, 'the owners approve again');
  assert.equal(w.opened[1].payment.recipient, second.depositAddress);
  assert.equal(bscPayoutLine(second, new Date(first.quoteDeadline.getTime() + 2)).state, 'Price refreshed');
  assert.equal(await bscPayoutBeforeSign(w.deps, storedRequest(second)), null);
  // The old price is never sent: its bytes no longer match the payout.
  const stale = await bscPayoutBeforeSign(w.deps, storedRequest(second, { summary: storedRequest(first).summary }));
  assert.equal(stale.code, 'payout_changed');
});

test('the refund goes to the business Sui wallet only, and counts only once that wallet shows it', async () => {
  const req = buildPayoutQuoteRequest({ dry: false, token: 'USDC', amountMinor: 1_000_000n, supplier: SUPPLIER, refundTo: WALLET, deadline: new Date(T0.getTime() + 60_000), now: T0 });
  assert.equal(req.refundTo, WALLET);
  assert.equal(req.refundType, 'ORIGIN_CHAIN');
  assert.equal(req.originAsset, ONE_CLICK_ASSETS.SUI_USDC.assetId);
  assert.equal(req.destinationAsset, ONE_CLICK_ASSETS.BSC_USDC.assetId);
  assert.equal(req.recipientType, 'DESTINATION_CHAIN');
  assert.throws(() => buildPayoutQuoteRequest({ ...req, dry: false, token: 'USDC', amountMinor: 1n, supplier: SUPPLIER, refundTo: SUPPLIER, deadline: new Date(T0.getTime() + 60_000), now: T0 }));

  const credits = new Map([
    ['digest_other', { digest: 'digest_other', success: true, sender: normalizeSuiAddress('0x77'), balanceChanges: [{ coinType: USDC_TYPE, address: normalizeSuiAddress('0x55'), amount: '500000000' }] }],
    ['digest_wallet', { digest: 'digest_wallet', success: true, sender: normalizeSuiAddress('0x77'), balanceChanges: [{ coinType: USDC_TYPE, address: WALLET, amount: '499500000' }] }],
  ]);
  const w = await world({ readSuiTransaction: async (d) => credits.get(d) ?? null });
  const r = await supplier(w);
  const made = await payout(w, r.id);
  assert.ok(w.route.asked.every((q) => q.refundTo === WALLET && q.refundType === 'ORIGIN_CHAIN'), 'every quote refunds to the wallet that sends');
  const p = await row(w, made.payout.id);
  await bscPayoutExecuted(w.deps, storedRequest(p, { executedDigest: 'digest_payment' }));
  w.route.statuses.set(p.depositAddress, { status: 'REFUNDED', swapDetails: { originChainTxHashes: [{ hash: 'digest_other' }], destinationChainTxHashes: [] } });
  assert.equal(await pollBscPayout(w.poll, await row(w, p.id)), 'delayed', 'a refund to another address is not this refund');
  assert.equal(w.alerts.at(-1).reason, 'refund_unseen');
  assert.equal((await confirmBscRefund(w.poll, await row(w, p.id), 'digest_payment')).ok, false, 'the payment itself is not a refund');
  w.route.statuses.set(p.depositAddress, { status: 'REFUNDED', swapDetails: { originChainTxHashes: [{ hash: 'digest_wallet' }], destinationChainTxHashes: [] } });
  assert.equal(await pollBscPayout(w.poll, await row(w, p.id)), 'refunded');
  const done = await row(w, p.id);
  assert.equal(done.refundDigest, 'digest_wallet');
  assert.equal(done.refundedMinor, 499_500_000n);
});

test('paid only on a confirmed BNB Chain delivery; a mismatch holds, a node that is down never pays, a route-only SUCCESS is not paid', async () => {
  let reading = { state: 'unreadable', reason: 'node down' };
  const w = await world({ reader: { delivery: async () => reading } });
  const r = await supplier(w);
  const made = await payout(w, r.id);
  let p = await row(w, made.payout.id);
  await bscPayoutExecuted(w.deps, storedRequest(p, { executedDigest: 'digest_payment' }));
  p = await row(w, p.id);
  assert.equal(p.status, 'sent');
  assert.equal(p.suiDigest, 'digest_payment');

  // The route says SUCCESS and names no BNB Chain transaction: a claim, not a delivery.
  w.route.statuses.set(p.depositAddress, { status: 'SUCCESS', swapDetails: { originChainTxHashes: [], destinationChainTxHashes: [] } });
  assert.equal(await pollBscPayout(w.poll, await row(w, p.id)), 'confirming');
  // It names one, and the node does not answer: read again next time, never paid.
  w.route.statuses.set(p.depositAddress, { status: 'SUCCESS', swapDetails: { originChainTxHashes: [], destinationChainTxHashes: [{ hash: TX }] } });
  assert.equal(await pollBscPayout(w.poll, await row(w, p.id)), 'confirming');
  reading = { state: 'pending', txHash: TX, confirmations: 3 };
  assert.equal(await pollBscPayout(w.poll, await row(w, p.id)), 'confirming');
  assert.notEqual((await row(w, p.id)).status, 'paid');
  assert.equal(bscPayoutLine(await row(w, p.id)).state, 'Confirming');

  // What arrived is not this payout: held and alerted.
  reading = { state: 'mismatch', txHash: TX, reason: 'delivered less than the least amount quoted' };
  assert.equal(await pollBscPayout(w.poll, await row(w, p.id)), 'under_review');
  assert.equal(w.alerts.at(-1).reason, 'delivery_mismatch');
  assert.equal(w.alerts.at(-1).severity, 'critical');
  assert.equal(bscPayoutLine(await row(w, p.id)).state, 'Under review');

  // A clean payout, confirmed on BNB Chain: paid.
  const w2 = await world({ reader: { delivery: async ({ minUnits }) => ({ state: 'confirmed', txHash: TX, deliveredUnits: minUnits + 5n, confirmations: 20 }) } });
  const r2 = await supplier(w2);
  const m2 = await payout(w2, r2.id);
  const q = await row(w2, m2.payout.id);
  await bscPayoutExecuted(w2.deps, storedRequest(q, { executedDigest: 'digest_payment_2' }));
  w2.route.statuses.set(q.depositAddress, { status: 'SUCCESS', swapDetails: { originChainTxHashes: [], destinationChainTxHashes: [{ hash: TX }] } });
  assert.equal(await pollBscPayout(w2.poll, await row(w2, q.id)), 'paid');
  const paid = await row(w2, q.id);
  assert.equal(paid.deliveryTxHash, TX);
  assert.equal(bscPayoutLine(paid).state, 'Paid');
});

test("NEAR never delivers by Splash's deadline: delayed, alerted once", async () => {
  const w = await world();
  const r = await supplier(w);
  const made = await payout(w, r.id);
  const p = await row(w, made.payout.id);
  await bscPayoutExecuted(w.deps, storedRequest(p, { executedDigest: 'digest_payment' }));
  w.route.statuses.set(p.depositAddress, { status: 'PROCESSING', swapDetails: {} });
  assert.equal(await pollBscPayout(w.poll, await row(w, p.id)), 'sent');
  w.setNow(new Date(p.quoteDeadline.getTime() + 1));
  assert.equal(await pollBscPayout(w.poll, await row(w, p.id)), 'delayed');
  assert.equal(await pollBscPayout(w.poll, await row(w, p.id)), 'delayed');
  assert.equal(w.alerts.filter((a) => a.reason === 'delayed').length, 1);
  assert.equal(bscPayoutLine(await row(w, p.id)).state, 'Delayed, we are checking');
});

test('an open page follows its own payouts: paid within seconds, one ask per payout, no other business', async () => {
  const w = await world({ reader: { delivery: async ({ minUnits }) => ({ state: 'confirmed', txHash: TX, deliveredUnits: minUnits, confirmations: 20 }) } });
  const r = await supplier(w);
  const made = await payout(w, r.id);
  assert.deepEqual(await followBscPayouts(w.poll, ORG), { checked: 0 }, 'nothing has left the wallet yet');
  const p = await row(w, made.payout.id);
  await bscPayoutExecuted(w.deps, storedRequest(p, { executedDigest: 'digest_payment' }));
  w.route.statuses.set(p.depositAddress, { status: 'PROCESSING', swapDetails: {} });
  assert.deepEqual(await followBscPayouts(w.poll, 'other'), { checked: 0 }, 'another business cannot make it ask');
  const both = await Promise.all([followBscPayouts(w.poll, ORG), followBscPayouts(w.poll, ORG)]);
  assert.equal(both[0].checked + both[1].checked, 1, 'two pages at once ask once');
  assert.equal((await row(w, p.id)).status, 'sent');

  w.route.statuses.set(p.depositAddress, { status: 'SUCCESS', swapDetails: { originChainTxHashes: [], destinationChainTxHashes: [{ hash: TX }] } });
  assert.equal((await followBscPayouts(w.poll, ORG)).checked, 0, 'asked a moment ago');
  w.setNow(new Date(T0.getTime() + 5_000));
  assert.equal((await followBscPayouts(w.poll, ORG)).checked, 1);
  assert.equal((await row(w, p.id)).status, 'paid');
  w.setNow(new Date(T0.getTime() + 60_000));
  assert.equal((await followBscPayouts(w.poll, ORG)).checked, 0, 'a paid one is not asked about again');
});

test('an open page does not alert on a refund Sui does not show yet; the cron does. A delivery that is wrong alerts from either', async () => {
  const w = await world({ reader: { delivery: async () => ({ state: 'mismatch', txHash: TX, reason: 'another token' }) } });
  const r = await supplier(w);
  const made = await payout(w, r.id);
  const p = await row(w, made.payout.id);
  await bscPayoutExecuted(w.deps, storedRequest(p, { executedDigest: 'digest_payment' }));
  w.route.statuses.set(p.depositAddress, { status: 'REFUNDED', swapDetails: { originChainTxHashes: [{ hash: 'digest_unseen' }], destinationChainTxHashes: [] } });
  await followBscPayouts(w.poll, ORG);
  assert.equal((await row(w, p.id)).status, 'delayed');
  assert.equal(w.alerts.length, 0);
  await pollBscPayouts(w.poll);
  assert.deepEqual(w.alerts.map((a) => a.reason), ['refund_unseen']);

  const w2 = await world({ reader: { delivery: async () => ({ state: 'mismatch', txHash: TX, reason: 'another token' }) } });
  const r2 = await supplier(w2);
  const m2 = await payout(w2, r2.id);
  const q = await row(w2, m2.payout.id);
  await bscPayoutExecuted(w2.deps, storedRequest(q, { executedDigest: 'digest_payment' }));
  w2.route.statuses.set(q.depositAddress, { status: 'SUCCESS', swapDetails: { originChainTxHashes: [], destinationChainTxHashes: [{ hash: TX }] } });
  await followBscPayouts(w2.poll, ORG);
  assert.equal((await row(w2, q.id)).status, 'under_review');
  assert.deepEqual(w2.alerts.map((a) => a.reason), ['delivery_mismatch']);
});

test('an earlier alert never silences a later, different one: late, then failed, then a refund not seen, then a wrong delivery', async () => {
  const w = await world({ reader: { delivery: async () => ({ state: 'mismatch', txHash: TX, reason: 'another token' }) } });
  const r = await supplier(w);
  const made = await payout(w, r.id);
  const p = await row(w, made.payout.id);
  await bscPayoutExecuted(w.deps, storedRequest(p, { executedDigest: 'digest_payment' }));
  const says = async (answer) => {
    w.route.statuses.set(p.depositAddress, answer);
    const before = w.alerts.length;
    // Twice, and by the cron and an open page at once: each thing is said one time.
    await Promise.all([pollBscPayouts(w.poll), pollBscPayouts(w.poll)]);
    await pollBscPayouts(w.poll);
    return w.alerts.slice(before).map((x) => [x.severity, x.reason]);
  };
  w.setNow(new Date(p.quoteDeadline.getTime() + 1));
  assert.deepEqual(await says({ status: 'PROCESSING', swapDetails: {} }), [['warning', 'delayed']]);
  assert.deepEqual(await says({ status: 'FAILED', swapDetails: {} }), [['warning', 'delayed']]);
  assert.match(w.alerts.at(-1).detail, /swap failed/);
  assert.deepEqual(await says({ status: 'REFUNDED', swapDetails: { originChainTxHashes: [{ hash: 'digest_unseen' }], destinationChainTxHashes: [] } }), [['warning', 'refund_unseen']]);
  // Going back to something already said is not said again.
  assert.deepEqual(await says({ status: 'PROCESSING', swapDetails: {} }), []);
  assert.deepEqual(await says({ status: 'SUCCESS', swapDetails: { originChainTxHashes: [], destinationChainTxHashes: [{ hash: TX }] } }), [['critical', 'delivery_mismatch']]);
  assert.deepEqual([w.alerts.at(-1).payoutId, w.alerts.at(-1).deliveryTxHash], [p.id, TX]);
  assert.equal((await row(w, p.id)).status, 'under_review');
});

test('a page asks often only while something is on its way', () => {
  const of = (...statuses) => bscFollowEveryMs(statuses.map((status) => ({ status })));
  assert.equal(of(), null);
  assert.equal(of('paid', 'refunded', 'awaiting_signatures', 'under_review', 'held', 'cancelled'), null);
  assert.equal(of('paid', 'sent'), 8_000);
  assert.equal(of('delayed', 'confirming'), 8_000);
  assert.equal(of('delayed', 'paid'), 30_000);
});

test('a supplier contract is paid only once proven or confirmed as an exchange deposit address; the proof is the address signing', async () => {
  const secret = secp256k1.utils.randomSecretKey();
  const address = `0x${Buffer.from(keccak_256(secp256k1.getPublicKey(secret, false).subarray(1))).subarray(-20).toString('hex')}`;
  const w = await world({ reader: { isContract: async () => true } });
  const added = await addBscRecipient(w.deps, 'user_owner', { address, holderName: 'Exchange Holder Ltd' });
  assert.equal(added.recipient.payable, false);
  const refused = await previewBscPayout(w.deps, 'user_owner', { recipientId: added.recipient.id, token: 'USDT', amountMinor: '1000000' });
  assert.equal(refused.code, 'recipient_not_payable');
  const challenge = await bscProofChallenge(w.deps, added.recipient.id);
  const msg = new TextEncoder().encode(challenge.message);
  const prefix = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${msg.length}`);
  const sig = secp256k1.sign(keccak_256(new Uint8Array([...prefix, ...msg])), secret, { prehash: false, format: 'recovered' });
  const wire = `0x${Buffer.from(sig.subarray(1)).toString('hex')}${(27 + sig[0]).toString(16)}`;
  const wrong = await proveBscRecipient(w.deps, added.recipient.id, `0x${'11'.repeat(65)}`);
  assert.equal(wrong.ok, false);
  const proven = await proveBscRecipient(w.deps, added.recipient.id, wire);
  assert.equal(proven.ok, true, JSON.stringify(proven));
  assert.equal(proven.recipient.payable, true);
});

test('switched off, and production without the NEAR key, refuse', async () => {
  const off = await world({ env: { PAYOUT_NEAR_BSC_ENABLED: 'false' } });
  assert.equal((await addBscRecipient(off.deps, 'user_owner', { address: CHECKSUMMED, holderName: 'Shenzhen Parts Co' })).code, 'partner_disabled');
  await assert.rejects(nearBscAdapter(fakeRoute(), { PAYOUT_NEAR_BSC_ENABLED: 'false' }).quote({}), (e) => e.code === 'partner_disabled');
  await assert.rejects(
    nearBscAdapter(fakeRoute(), { PAYOUT_NEAR_BSC_ENABLED: 'true', NODE_ENV: 'production', VERCEL_ENV: 'production' }).quote({}),
    (e) => e.code === 'partner_not_configured',
  );
  await assert.rejects(nearBscAdapter(null, { PAYOUT_NEAR_BSC_ENABLED: 'true' }).quote({}), (e) => e.code === 'partner_not_configured');
  const prod = await world({ route: null });
  const r = await supplier(prod);
  const refused = await previewBscPayout(prod.deps, 'user_owner', { recipientId: r.id, token: 'USDT', amountMinor: '1000000' });
  assert.equal(refused.code, 'partner_not_configured');
  assert.equal(prod.route.asked.length, 0, 'nothing reached the route');
});

test("Splash's own BNB Chain read: receipt success, chain id 56, a Transfer from the token's contract to the supplier of at least the least amount, deep enough", async () => {
  const contract = ONE_CLICK_ASSETS.BSC_USDT.contract.toLowerCase();
  const topic = (a) => `0x${a.slice(2).toLowerCase().padStart(64, '0')}`;
  const transfer = (amount, from = contract, to = SUPPLIER) => ({ address: from, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', topic(normalizeSuiAddress('0x1').slice(0, 42)), topic(to)], data: `0x${amount.toString(16)}` });
  const reader = (answers) =>
    bscReaderFromEnv({ ...ENV, BSC_RPC_URL: 'https://bsc.example.test' }, async (_url, init) => {
      if (answers === 'down') throw new Error('offline');
      const { method } = JSON.parse(init.body);
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: answers[method] }), { status: 200 });
    });
  const base = { eth_chainId: '0x38', eth_blockNumber: `0x${(100n + 20n).toString(16)}` };
  const read = (answers) => reader(answers).delivery({ txHash: TX, token: 'USDT', supplier: SUPPLIER, minUnits: 1000n });
  assert.equal((await read({ ...base, eth_getTransactionReceipt: { status: '0x1', blockNumber: '0x64', logs: [transfer(1000n)] } })).state, 'confirmed');
  assert.equal((await read({ ...base, eth_getTransactionReceipt: { status: '0x1', blockNumber: '0x64', logs: [transfer(999n)] } })).state, 'mismatch', 'less than the least amount');
  assert.equal((await read({ ...base, eth_getTransactionReceipt: { status: '0x1', blockNumber: '0x64', logs: [transfer(5000n, `0x${'12'.repeat(20)}`)] } })).state, 'mismatch', 'another token contract');
  assert.equal((await read({ ...base, eth_getTransactionReceipt: { status: '0x1', blockNumber: '0x64', logs: [transfer(5000n, contract, `0x${'34'.repeat(20)}`)] } })).state, 'mismatch', 'paid someone else');
  assert.equal((await read({ ...base, eth_getTransactionReceipt: { status: '0x0', blockNumber: '0x64', logs: [transfer(5000n)] } })).state, 'mismatch', 'a failed transaction');
  assert.equal((await read({ ...base, eth_getTransactionReceipt: { status: '0x1', blockNumber: '0x76', logs: [transfer(5000n)] } })).state, 'pending', 'not deep enough');
  assert.equal((await read({ ...base, eth_getTransactionReceipt: null })).state, 'pending', 'not mined');
  assert.equal((await read('down')).state, 'unreadable', 'the node is down: never paid');
});
