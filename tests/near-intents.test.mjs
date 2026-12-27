import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  buildOneClickQuoteRequest,
  ONE_CLICK_ASSETS,
  OneClickError,
  oneClickRefusal,
  parseOneClickExecution,
  parseOneClickQuote,
  routeStage,
  routeStageIsFinal,
  ONE_CLICK_STATUSES,
} from '../lib/funding/near-intents.ts';

const live = JSON.parse(await readFile(new URL('./fixtures/one-click-dry-quote-tron-usdt.json', import.meta.url), 'utf8'));

// The request that produced the fixture, rebuilt from its own echo.
const NOW = new Date('2026-12-18T18:23:35.000Z');
const input = {
  dry: true,
  origin: 'TRON_USDT',
  amountIn: 1_000_000_000n,
  recipient: live.quoteRequest.recipient,
  refundTo: live.quoteRequest.refundTo,
  slippageBps: 50,
  deadline: new Date(live.quoteRequest.deadline),
  now: NOW,
};

test('the request Splash builds is the request the live route answered', () => {
  const sent = buildOneClickQuoteRequest(input);
  for (const [k, v] of Object.entries(sent)) assert.deepEqual(live.quoteRequest[k], v, k);
  assert.equal(sent.originAsset, ONE_CLICK_ASSETS.TRON_USDT.assetId);
  assert.equal(sent.destinationAsset, ONE_CLICK_ASSETS.SUI_USDC.assetId);
  // Delivered on chain to the wallet, never left in an account at the route.
  assert.equal(sent.recipientType, 'DESTINATION_CHAIN');
  assert.equal(sent.refundType, 'ORIGIN_CHAIN');
  assert.equal('appFees' in sent, false);
});

test('a real dry quote reads as an estimate and a floor, with no address', () => {
  const q = parseOneClickQuote(live, buildOneClickQuoteRequest(input));
  assert.equal(q.amountIn, 1_000_000_000n);
  assert.equal(q.estimatedOutMinor, 997_758_305n);
  assert.equal(q.minOutMinor, 992_769_513n);
  assert.equal(q.refundFeeIn, 504_434n);
  assert.equal(q.timeEstimateSeconds, 97);
  assert.equal(q.depositAddress, null);
  assert.equal(q.deadline, null);
  assert.match(q.signature, /^ed25519:/);
  assert.equal(q.correlationId, live.correlationId);
});

test('an answer for another wallet, token or amount is refused', () => {
  const sent = buildOneClickQuoteRequest(input);
  const other = (patch) => ({ ...live, quoteRequest: { ...live.quoteRequest, ...patch } });
  for (const patch of [
    { recipient: `0x${'1'.repeat(64)}` },
    { refundTo: 'TNzQzT8wDF1GVevMqehVDY51ucxxrNfCap' },
    { amount: '999000000' },
    { destinationAsset: ONE_CLICK_ASSETS.TRON_USDT.assetId },
    { recipientType: 'INTENTS' },
    { dry: false },
  ]) {
    assert.throws(() => parseOneClickQuote(other(patch), sent), (e) => e instanceof OneClickError && e.code === 'mismatch', JSON.stringify(patch));
  }
  assert.throws(() => parseOneClickQuote({ ...live, quote: { ...live.quote, amountIn: '1' } }, sent), (e) => e.code === 'mismatch');
});

test('an answer that cannot be right is refused', () => {
  const sent = buildOneClickQuoteRequest(input);
  const q = (patch) => ({ ...live, quote: { ...live.quote, ...patch } });
  for (const bad of [q({ minAmountOut: '0' }), q({ minAmountOut: '997758306' }), q({ amountOut: '997.75' }), q({ amountOut: undefined }), { ...live, signature: '' }, null, 'ok']) {
    assert.throws(() => parseOneClickQuote(bad, sent), (e) => e instanceof OneClickError && e.code === 'bad_answer');
  }
});

test('a quote with an address must carry a Tron address, a deadline and no memo', () => {
  const wet = { ...input, dry: false };
  const sent = buildOneClickQuoteRequest(wet);
  const answer = (quote) => ({ ...live, quoteRequest: { ...live.quoteRequest, dry: false }, quote: { ...live.quote, ...quote } });
  const good = parseOneClickQuote(answer({ depositAddress: 'TNzQzT8wDF1GVevMqehVDY51ucxxrNfCap', deadline: '2026-12-18T18:53:35.021Z' }), sent);
  assert.equal(good.depositAddress, 'TNzQzT8wDF1GVevMqehVDY51ucxxrNfCap');
  assert.equal(good.deadline.toISOString(), '2026-12-18T18:53:35.021Z');
  for (const bad of [
    {},
    { depositAddress: '0xa614f803b6fd780986a42c78ec9c7f77e6ded13c', deadline: '2026-12-18T18:53:35.021Z' },
    { depositAddress: 'TNzQzT8wDF1GVevMqehVDY51ucxxrNfCap' },
    { depositAddress: 'TNzQzT8wDF1GVevMqehVDY51ucxxrNfCap', deadline: 'soon' },
    { depositAddress: 'TNzQzT8wDF1GVevMqehVDY51ucxxrNfCap', deadline: '2026-12-18T18:53:35.021Z', depositMemo: '12345' },
  ]) {
    assert.throws(() => parseOneClickQuote(answer(bad), sent), (e) => e instanceof OneClickError && e.code === 'bad_answer', JSON.stringify(bad));
  }
});

test('a request that could send money somewhere wrong is never built', () => {
  const bad = (patch, re) => assert.throws(() => buildOneClickQuoteRequest({ ...input, ...patch }), re, JSON.stringify(patch, (_, v) => (typeof v === 'bigint' ? String(v) : v)));
  bad({ amountIn: 0n }, /more than zero/);
  bad({ recipient: '0xa614f803b6fd780986a42c78ec9c7f77e6ded13c' }, /not a Sui wallet/);
  bad({ recipient: `0x${'0'.repeat(64)}` }, /not a Sui wallet/);
  bad({ refundTo: live.quoteRequest.recipient }, /not a Tron address/);
  bad({ slippageBps: 301 }, /Slippage/);
  bad({ slippageBps: 0.5 }, /Slippage/);
  bad({ deadline: NOW }, /already passed/);
});

test('the live refusal for a small amount becomes a stated minimum', () => {
  // The route's own words on 2026-12-19, for 50 USDT from Tron (HTTP 400).
  const e = oneClickRefusal(400, { message: 'Temporary swap limits: minimum swap amount is $100' });
  assert.equal(e.code, 'below_minimum');
  assert.equal(e.minimumUsd, 100);
  assert.match(e.message, /minimum for this is 100 US dollars at the coin's current price/);
  // Exactly 100 USDT is worth a little under 100 US dollars and is refused, so the message names an amount that passes.
  assert.match(e.message, /about 101 US dollars' worth or more/);
  assert.equal(oneClickRefusal(400, { message: 'minimum swap amount is $1,000' }).minimumUsd, 1000);
  const other = oneClickRefusal(400, { message: 'tokenOut is not valid <script>' });
  assert.equal(other.code, 'route_refused');
  assert.doesNotMatch(other.message, /script|tokenOut/); // the route's own words are not passed on
  assert.equal(oneClickRefusal(500, null).code, 'route_refused');
});

test('a status is read for its transactions, and unknown statuses are refused', () => {
  const s = parseOneClickExecution({
    status: 'SUCCESS',
    updatedAt: '2026-12-19T02:00:00Z',
    swapDetails: {
      intentHashes: [], nearTxHashes: [],
      originChainTxHashes: [{ hash: '787984792199a5b3366f16cd27ce35b451ba13c8a857533084d636c24f26934d', explorerUrl: 'x' }],
      destinationChainTxHashes: [{ hash: '4hQ1', explorerUrl: 'y' }, { nope: 1 }],
      depositedAmount: '1000000000', amountOut: '997758305',
    },
  });
  assert.equal(s.status, 'SUCCESS');
  assert.deepEqual(s.originTxIds, ['787984792199a5b3366f16cd27ce35b451ba13c8a857533084d636c24f26934d']);
  assert.deepEqual(s.destinationTxIds, ['4hQ1']);
  assert.equal(s.depositedIn, 1_000_000_000n);
  assert.equal(s.deliveredOutMinor, 997_758_305n);
  assert.equal(s.refundedIn, null);
  assert.throws(() => parseOneClickExecution({ status: 'DONE', swapDetails: {} }), (e) => e.code === 'bad_answer');
  assert.equal(parseOneClickExecution({ status: 'PENDING_DEPOSIT' }).originTxIds.length, 0);
});

test('every route status has a stage, and only three end the route\'s part', () => {
  const stages = Object.fromEntries(ONE_CLICK_STATUSES.map((s) => [s, routeStage(s)]));
  assert.deepEqual(stages, {
    PENDING_DEPOSIT: 'waiting', KNOWN_DEPOSIT_TX: 'seen', INCOMPLETE_DEPOSIT: 'short', PROCESSING: 'converting',
    SUCCESS: 'delivered', REFUNDED: 'refunded', FAILED: 'failed',
  });
  assert.deepEqual(Object.values(stages).filter(routeStageIsFinal).sort(), ['delivered', 'failed', 'refunded']);
});
