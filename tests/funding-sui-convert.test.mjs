/**
 * Converting the Sui stablecoins kept as they are (suiUSDe, FDUSD, USDB) to
 * USDC so they can be spent (Sky, 20 Dec 2026): a DeepBook sale quoted with
 * a min-output, under the 3% value-loss limit, DeepBook's own fee for a
 * swap that brings no DEEP, asked for by an owner of a verified business,
 * refused with no route or not enough on the book. DeepBook's
 * pools are mainnet-only, so every book here is a model and nothing is sent.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { mainnetCoins, mainnetPackageIds, mainnetPools } from '@mysten/deepbook-v3';

import { SUI_HELD_STABLES } from '../lib/funding/sui-stablecoins.ts';
import { SUI_USDC_COIN_TYPE } from '../lib/payments/stablecoin-lane.ts';
import {
  DEEPBOOK_INPUT_FEE_MULTIPLIER_E9, DEEPBOOK_MAINNET, HELD_CONVERSION_MAX_LOSS_BPS, HELD_CONVERSION_ROUTES, planHeldConversion, quoteHeldConversion,
} from '../lib/server/funding-conversion.ts';
import { decimalScaled, getDeepbookBids } from '../lib/server/deepbook.ts';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const coins = (n) => BigInt(Math.round(n * 1_000_000));
const level = (price, qty) => ({ priceE9: decimalScaled(String(price), 9), quantityMinor: coins(qty) });
/** Model fee readers: a zero fee for the arithmetic, and 0.01% (1e5 in 1e9) to show DeepBook's fee in the coin sold. */
const noFee = async () => 0n;
const fee1bp = async () => 100_000n;
const book = (...bids) => async (pool) => ({ pool, bids, source: 'deepbook', asOf: NOW.toISOString() });

test('the only route is the DeepBook pool Mysten\'s own SDK lists; FDUSD and USDB have none', () => {
  const r = HELD_CONVERSION_ROUTES.SUI_USDE;
  // The pool id is the SDK's, not typed in from elsewhere; base and quote are the coins Splash keeps and pays in.
  assert.equal(r.poolId, mainnetPools.SUIUSDE_USDC.address);
  assert.equal(r.baseType, SUI_HELD_STABLES.find((s) => s.asset === 'SUI_USDE').coinType);
  assert.equal(r.quoteType, SUI_USDC_COIN_TYPE.mainnet);
  assert.equal(HELD_CONVERSION_ROUTES.FDUSD, null);
  assert.equal(HELD_CONVERSION_ROUTES.USDB, null);
  assert.equal('AUSD' in HELD_CONVERSION_ROUTES, false, 'AUSD stays off');
  assert.equal(Object.keys(mainnetPools).some((p) => /FDUSD|USDB/.test(p)), false, 'no DeepBook pool for FDUSD or USDB');
  assert.equal(HELD_CONVERSION_MAX_LOSS_BPS, 300);
  // The package and the fee coin are the SDK's too.
  assert.equal(r.packageId, mainnetPackageIds.DEEPBOOK_PACKAGE_ID);
  assert.equal(DEEPBOOK_MAINNET.deepType, mainnetCoins.DEEP.type);
  assert.equal(r.deepType, mainnetCoins.DEEP.type);
  assert.equal(DEEPBOOK_INPUT_FEE_MULTIPLIER_E9, 1_250_000_000n, "DeepBook's fee_penalty_multiplier (constants.move)");
});

test('a quote walks the bids, keeps a min-output, and never pays below face value less 3%', async () => {
  const q = await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(1_000.05), now: NOW }, book(level('0.999', 600), level('0.998', 10_000)), noFee);
  assert.equal(q.ok, true);
  // Exactly the amount leaves the balance; 1,000.0 is sold (the pool's 0.1 lot), 600 at 0.999 and 400 at 0.998, and 0.05 comes back.
  assert.equal(q.quote.amountInMinor, coins(1_000.05));
  assert.equal(q.quote.tradedMinor, coins(1_000));
  assert.equal(q.quote.unsoldMinor, coins(0.05));
  assert.equal(q.quote.estimatedOutMinor, coins(599.4) + coins(399.2));
  assert.equal(q.quote.valueLossBps, 14);
  assert.equal(q.quote.minOutMinor, (q.quote.estimatedOutMinor * 9_950n) / 10_000n, '0.5% slippage by default');
  assert.equal(q.quote.poolId, HELD_CONVERSION_ROUTES.SUI_USDE.poolId);
  assert.equal(q.quote.expiresAt.getTime(), NOW.getTime() + 5 * 60_000);
  const wide = await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(100), slippageBps: 300, now: NOW }, book(level('0.99', 1_000)), noFee);
  assert.equal(wide.quote.minOutMinor, coins(97));
  assert.equal((await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(100), slippageBps: 301 }, book(level('1', 1_000)), noFee)).code, 'bad_conversion');
});

test("DeepBook's fee is the pool's taker fee times 1.25, in the coin sold, from the quote; no reading, no quote", async () => {
  const q = await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(1_000), now: NOW }, book(level('1', 10_000)), fee1bp);
  assert.equal(q.quote.feeRateE9, 125_000n);
  // pool.move: 1,000 / (1 + 0.0125%) = 999.875..., down to the lot: 999.8 sold; the fee 0.124975; 0.075025 back.
  assert.equal(q.quote.tradedMinor, 999_800_000n);
  assert.equal(q.quote.feeMinor, 124_975n);
  assert.equal(q.quote.unsoldMinor, 75_025n);
  assert.equal(q.quote.amountInMinor, q.quote.tradedMinor + q.quote.feeMinor + q.quote.unsoldMinor, 'every unit is accounted for');
  assert.equal((await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(10) }, book(level('1', 10)))).code, 'no_reading', 'no fee reader');
  assert.equal((await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(10) }, book(level('1', 10)), async () => null)).code, 'no_reading');
  assert.equal((await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(10) }, book(level('1', 10)), async () => 200_000_000n)).code, 'no_reading', 'a 20% fee is not a reading');
});

test('refused with no route, no reading, not enough on the book, or a sale more than 3% short', async () => {
  const deep = book(level('1', 1_000_000));
  for (const asset of ['FDUSD', 'USDB']) {
    const r = await quoteHeldConversion({ asset, amountInMinor: coins(10) }, deep, noFee);
    assert.equal(r.code, 'no_route', asset);
    assert.match(r.error, /^No route yet: there is no DeepBook market/);
  }
  assert.equal((await quoteHeldConversion({ asset: 'AUSD', amountInMinor: coins(10) }, deep, noFee)).code, 'bad_conversion');
  assert.equal((await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(10), network: 'testnet' }, deep, noFee)).code, 'no_route');
  assert.equal((await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(10) }, async () => null, noFee)).code, 'no_reading');
  assert.equal((await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(0.05) }, deep, noFee)).code, 'bad_conversion', 'below the pool minimum');
  // The book as read on 20 Dec 2026: 25,625 at 0.981, then 1.9 at 0.100001.
  const real = book(level('0.981', 25_625), level('0.100001', 1.9), level('0.1', 525));
  const fine = await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(20_000) }, real, noFee);
  assert.equal(fine.ok, true);
  assert.equal(fine.quote.valueLossBps, 190);
  const thin = await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(26_000) }, real, noFee);
  assert.equal(thin.code, 'too_thin');
  assert.match(thin.error, /more than the 3% Splashz allows/);
  assert.equal((await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(30_000) }, real, noFee)).code, 'no_liquidity');
});

test('an owner of a verified business asks at the quote they accepted; anything else is refused', async () => {
  const bids = book(level('0.999', 10_000));
  const { quote } = await quoteHeldConversion({ asset: 'SUI_USDE', amountInMinor: coins(500), now: NOW }, bids, fee1bp);
  const accepted = { asset: quote.asset, amountInMinor: quote.amountInMinor, minOutMinor: quote.minOutMinor, quoteRef: quote.quoteRef, expiresAt: quote.expiresAt };
  const deps = (patch = {}) => ({
    now: new Date(NOW.getTime() + 60_000),
    isOwner: async (userId) => userId === 'owner',
    kybActive: async () => true,
    spendableMinor: async () => coins(1_000),
    readBids: bids,
    readFee: fee1bp,
    ...patch,
  });
  const ok = await planHeldConversion(deps(), { userId: 'owner', accepted });
  assert.equal(ok.ok, true);
  assert.equal(ok.plan.minOutMinor, quote.minOutMinor, 'the minimum built is the one accepted');
  assert.equal(ok.plan.route.poolId, HELD_CONVERSION_ROUTES.SUI_USDE.poolId);
  assert.equal(ok.plan.requestedBy, 'owner');

  assert.equal((await planHeldConversion(deps(), { userId: 'staff', accepted })).code, 'owner_only');
  assert.equal((await planHeldConversion(deps({ kybActive: async () => false }), { userId: 'owner', accepted })).code, 'kyb_not_active');
  assert.equal((await planHeldConversion(deps({ kybActive: async () => { throw new Error('db down'); } }), { userId: 'owner', accepted })).code, 'kyb_not_active', 'unreadable is not verified');
  assert.equal((await planHeldConversion(deps({ now: new Date(quote.expiresAt.getTime() + 1) }), { userId: 'owner', accepted })).code, 'quote_expired');
  // A minimum changed after the quote is not the quote that was shown.
  assert.equal((await planHeldConversion(deps(), { userId: 'owner', accepted: { ...accepted, minOutMinor: 1n } })).code, 'bad_conversion');
  assert.equal((await planHeldConversion(deps({ spendableMinor: async () => coins(100) }), { userId: 'owner', accepted })).code, 'not_enough', 'held coins are not sold');
  // The book fell below what was accepted: never asked for at a worse rate.
  assert.equal((await planHeldConversion(deps({ readBids: book(level('0.98', 10_000)) }), { userId: 'owner', accepted })).code, 'quote_changed');
  assert.equal((await planHeldConversion(deps({ readBids: async () => null }), { userId: 'owner', accepted })).code, 'no_reading');
  assert.equal((await planHeldConversion(deps(), { userId: 'owner', accepted: { ...accepted, asset: 'FDUSD' } })).code, 'no_route');
});

test('the level-2 book is read from the indexer as documented, best bid first', async () => {
  assert.equal(decimalScaled('0.981', 9), 981_000_000n);
  assert.equal(decimalScaled('25625', 6), 25_625_000_000n);
  assert.equal(decimalScaled('1e3', 6), null);
  const real = globalThis.fetch;
  const asked = [];
  try {
    globalThis.fetch = async (url) => {
      asked.push(String(url));
      return new Response(JSON.stringify({ asks: [['1.019', '25625']], bids: [['0.981', '25625'], ['0.100001', '1.9']], timestamp: '1797765557366' }), { status: 200 });
    };
    const read = await getDeepbookBids('SUIUSDE_USDC', {});
    assert.deepEqual(read.bids, [{ priceE9: 981_000_000n, quantityMinor: 25_625_000_000n }, { priceE9: 100_001_000n, quantityMinor: 1_900_000n }]);
    assert.equal(asked[0], 'https://deepbook-indexer.mainnet.mystenlabs.com/orderbook/SUIUSDE_USDC?level=2&depth=20');
    globalThis.fetch = async () => new Response(JSON.stringify({ bids: [['0.5', '1'], ['0.9', '1']] }), { status: 200 });
    assert.equal(await getDeepbookBids('SUIUSDE_USDC', {}), null, 'out of order: not a reading');
    globalThis.fetch = async () => new Response('nope', { status: 500 });
    assert.equal(await getDeepbookBids('SUIUSDE_USDC', {}), null);
    assert.equal(await getDeepbookBids('../get_pools', {}), null, 'only a pool name');
  } finally {
    globalThis.fetch = real;
  }
});
