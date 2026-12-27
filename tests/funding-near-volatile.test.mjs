/**
 * Coins whose price moves, taken through NEAR Intents (Sky, 20 Dec 2026):
 * ETH, WETH, ARB, GMX and SWEAT on Arbitrum, ETH and WETH on Robinhood Chain,
 * native TRX on Tron and SOL on Solana. No memecoin is taken. Each is
 * converted to USDC by a quote, under the limits in PRICE_EXPOSED_LIMITS
 * (5,000 USDC a top-up; 2,500 kept for the memecoin tier). Nothing reaches a
 * network: every node is a model.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { OneClickError, buildOneClickQuoteRequest, parseOneClickQuote, priceExposureRefusal } from '../lib/funding/near-intents.ts';
import { ONE_CLICK_ASSETS, ONE_CLICK_ORIGINS, PRICE_EXPOSED_LIMITS, isPriceExposed, originContract } from '../lib/funding/near-origins.ts';
import { EVM_BURN_CHAINS } from '../lib/funding/cctp-evm-burn.ts';
import { FUNDING_CHAINS } from '../lib/payments/cctp.ts';
import { TRY_CIRCLE_CHAINS, TRY_MORE_COINS, TRY_MOVING_COINS, TRY_MOVING_MAX_MINOR, TRY_NETWORKS, tryNetworkGroups, tryPayment } from '../lib/landing/try-it.ts';
import { originReaderFromEnv } from '../lib/server/funding-near-origin.ts';
import { LAUNCH_SCHEDULE } from '../lib/fees/schedule.ts';

const WALLET = `0x${'a'.repeat(64)}`;
const NOW = new Date('2026-12-20T10:00:00.000Z');
const REFUND = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const DEPOSIT = '0x1111111111111111111111111111111111111111';
const PAYER = '0x2222222222222222222222222222222222222222';
const TX = `0x${'ab'.repeat(32)}`;

test('the price-exposed coins are the route\'s own ids, kinds and decimals', () => {
  const exposed = ONE_CLICK_ORIGINS.filter((o) => isPriceExposed(o.kind)).map((o) => [o.id, o.kind, ONE_CLICK_ASSETS[o.id].assetId]);
  assert.deepEqual(exposed, [
    ['TRON_TRX', 'volatile', 'nep141:tron.omft.near'],
    ['SOL_SOL', 'volatile', 'nep141:sol.omft.near'],
    ['ARB_ETH', 'volatile', 'nep141:arb.omft.near'],
    ['ARB_WETH', 'volatile', 'nep141:arb-0x82af49447d8a07e3bd95bd0d56f35241523fbab1.omft.near'],
    ['ARB_ARB', 'volatile', 'nep141:arb-0x912ce59144191c1204e64559fe8253a0e49e6548.omft.near'],
    ['ARB_GMX', 'volatile', 'nep141:arb-0xfc5a1a6eb076a2c7ad06ed22c90d7e710e35ad0a.omft.near'],
    ['ARB_SWEAT', 'volatile', 'nep141:arb-0xca7dec8550f43a5e46e3dfb95801f64280e75b27.omft.near'],
    ['HOOD_ETH', 'volatile', 'nep141:hood.omft.near'],
    ['HOOD_WETH', 'volatile', 'nep141:hood-0x0bd7d308f8e1639fab988df18a8011f41eacad73.omft.near'],
    ['BSC_BNB', 'volatile', 'nep141:bnb.omdep.near'],
    ['ETH_ETH', 'volatile', 'nep141:eth.omft.near'],
    ['BASE_ETH', 'volatile', 'nep141:base.omft.near'],
    ['BASE_WETH', 'volatile', 'nep141:base-0x4200000000000000000000000000000000000006.omft.near'],
  ]);
  // Memecoins are not taken: none on the list, and none by name.
  assert.equal(ONE_CLICK_ORIGINS.some((o) => o.kind === 'meme'), false);
  for (const gone of ['HOOD_PONS', 'HOOD_CASHCAT']) {
    assert.equal(gone in ONE_CLICK_ASSETS, false, gone);
    assert.equal(ONE_CLICK_ORIGINS.some((o) => o.id === gone), false, gone);
  }
  assert.deepEqual([ONE_CLICK_ASSETS.TRON_TRX.decimals, ONE_CLICK_ASSETS.SOL_SOL.decimals], [6, 9]);
  for (const o of ONE_CLICK_ORIGINS.filter((x) => isPriceExposed(x.kind) && (x.chain === 'ARBITRUM' || x.chain === 'ROBINHOOD'))) {
    assert.equal(o.decimals, 18, o.id);
    // An ERC-20's contract is the one in its asset id; native ETH has none.
    const c = originContract(o.id);
    assert.equal(c, o.token === 'ETH' ? null : ONE_CLICK_ASSETS[o.id].assetId.match(/-(0x[0-9a-f]{40})\./)[1], o.id);
  }
  // A memecoin's cap is below a volatile coin's; both lose at most the slippage ceiling to price impact.
  assert.equal(PRICE_EXPOSED_LIMITS.volatile.maxOutMinor, 5_000n * 1_000_000n);
  assert.equal(PRICE_EXPOSED_LIMITS.meme.maxOutMinor, 2_500n * 1_000_000n);
  assert.equal(PRICE_EXPOSED_LIMITS.volatile.maxValueLossBps, 300);
  assert.equal(PRICE_EXPOSED_LIMITS.meme.maxValueLossBps, 300);
});

test('a quote for a coin whose price moves goes to USDC on Sui, EXACT_INPUT, refunded to the sending wallet', () => {
  const sent = buildOneClickQuoteRequest({ dry: true, origin: 'ARB_ETH', amountIn: 10n ** 18n, recipient: WALLET, refundTo: REFUND, slippageBps: 300, deadline: new Date(NOW.getTime() + 30 * 60_000), now: NOW });
  assert.equal(sent.swapType, 'EXACT_INPUT');
  assert.equal(sent.originAsset, 'nep141:arb.omft.near');
  assert.equal(sent.destinationAsset, ONE_CLICK_ASSETS.SUI_USDC.assetId);
  assert.equal(sent.refundType, 'ORIGIN_CHAIN');
  assert.equal(sent.refundTo, REFUND);
  assert.throws(() => buildOneClickQuoteRequest({ dry: true, origin: 'ARB_ETH', amountIn: 1n, recipient: WALLET, refundTo: REFUND, slippageBps: 301, deadline: NOW, now: NOW }), (e) => e instanceof OneClickError);
  // The route's dollar values are read when given, and null when not.
  const answer = (q) => ({ quote: { amountIn: sent.amount, amountOut: '1500000000', minAmountOut: '1455000000', ...q }, quoteRequest: sent, signature: 'ed25519:x', timestamp: NOW.toISOString(), correlationId: 'c' });
  const read = parseOneClickQuote(answer({ amountInUsd: '1563.30', amountOutUsd: '1500.01' }), sent);
  assert.equal(read.amountInUsd, 1563.3);
  assert.equal(read.amountOutUsd, 1500.01);
  assert.equal(parseOneClickQuote(answer({ amountInUsd: 'lots' }), sent).amountInUsd, null);
});

test('the limits: a stablecoin passes, a coin whose price moves is capped and must have a deep enough market', () => {
  const q = (outUsdc, inUsd, outUsd) => ({ estimatedOutMinor: BigInt(outUsdc) * 1_000_000n, amountInUsd: inUsd, amountOutUsd: outUsd });
  assert.equal(priceExposureRefusal('stable', 'USDC on Arbitrum', q(10_000_000, null, null)), null);
  assert.equal(priceExposureRefusal('volatile', 'ETH on Arbitrum', q(1_000, 1_005, 1_000)), null);
  assert.equal(priceExposureRefusal('volatile', 'TRX on Tron', q(5_000, 5_050, 5_000)), null, 'exactly the cap');
  const over = priceExposureRefusal('volatile', 'ETH on Arbitrum', q(5_001, 5_050, 5_001));
  assert.equal(over?.code, 'bad_request');
  assert.match(over.message, /at most 5,000 USDC/);
  assert.match(priceExposureRefusal('volatile', 'SOL on Solana', q(6_000, 6_050, 6_000)).message, /at most 5,000 USDC/);
  // The memecoin tier stays in config at 2,500, though no memecoin is on the list.
  assert.equal(priceExposureRefusal('meme', 'a memecoin', q(2_501, 2_510, 2_501))?.code, 'bad_request');
  assert.equal(priceExposureRefusal('meme', 'a memecoin', q(2_400, 2_410, 2_400)), null);
  // No dollar values: the market cannot be seen, so no price is made.
  assert.equal(priceExposureRefusal('volatile', 'ARB on Arbitrum', q(100, null, 99))?.code, 'bad_answer');
  // More than 3% of its value lost to price impact: a thin market.
  assert.match(priceExposureRefusal('volatile', 'SOL on Solana', q(900, 1_000, 900)).message, /too thin/);
  // Money already in the receiving account: the market check stays, the size cap does not.
  assert.equal(priceExposureRefusal('volatile', 'ETH on Arbitrum', q(40_000, 40_100, 40_000), { cap: false }), null);
  assert.match(priceExposureRefusal('volatile', 'ETH on Arbitrum', q(40_000, 50_000, 40_000), { cap: false }).message, /too thin/);
});

/** Arbitrum One (chain id 0xa4b1) or Robinhood Chain (0x1237) by the node asked; block 0x100 is 20 deep at 0x113. */
function node({ receipt, tx, finalized = '0x200', latest = '0x113' }) {
  const asked = [];
  const fetcher = async (url, init) => {
    const body = JSON.parse(init.body);
    asked.push(body.method);
    const chainId = /robinhood/.test(String(url)) ? '0x1237' : '0xa4b1';
    const result = { eth_chainId: chainId, eth_getTransactionReceipt: receipt, eth_getBlockByNumber: { number: finalized }, eth_blockNumber: latest, eth_getTransactionByHash: tx }[body.method] ?? null;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200 });
  };
  return { fetcher, asked };
}

test('native ETH: the payer is the signer of a final transaction straight to the deposit address', async () => {
  const receipt = { transactionHash: TX, status: '0x1', blockNumber: '0x100', logs: [] };
  const tx = { hash: TX, from: PAYER, to: DEPOSIT, value: '0xde0b6b3a7640000' };
  const read = (patch = {}, opts = {}) => {
    const n = node({ receipt: opts.receipt ?? receipt, tx: { ...tx, ...patch }, finalized: opts.finalized });
    return { n, r: originReaderFromEnv({}, n.fetcher)({ origin: 'ARB_ETH', depositAddress: DEPOSIT, txIds: [TX] }) };
  };
  const ok = read();
  assert.deepEqual(await ok.r, { state: 'confirmed', chain: 'ARBITRUM', address: PAYER, amountIn: 10n ** 18n, txIds: [TX], transfers: [{ txId: TX, logIndex: -1 }] });
  assert.deepEqual(ok.n.asked, ['eth_chainId', 'eth_getTransactionReceipt', 'eth_getBlockByNumber', 'eth_blockNumber', 'eth_getTransactionByHash']);
  assert.equal((await read({}, { finalized: '0xff' }).r).state, 'pending', 'not final');
  assert.equal((await read({}, { receipt: { ...receipt, status: '0x0' } }).r).state, 'unconfirmed', 'failed');
  assert.equal((await read({ to: PAYER }).r).state, 'unconfirmed', 'to another address (or through a contract)');
  assert.equal((await read({ value: '0x0' }).r).state, 'unconfirmed', 'no ETH sent');
  assert.equal((await read({ hash: `0x${'cd'.repeat(32)}` }).r).state, 'unconfirmed', 'another transaction');
  // Robinhood Chain's ETH is read from Robinhood Chain's own node, never Arbitrum's.
  const hood = node({ receipt, tx });
  assert.equal((await originReaderFromEnv({}, hood.fetcher)({ origin: 'HOOD_ETH', depositAddress: DEPOSIT, txIds: [TX] })).state, 'confirmed');
});

test('the landing offers four of the coins whose price moves, on the networks they are taken on, never a rate, never above their limit', () => {
  assert.deepEqual(TRY_MOVING_COINS.map((c) => [c.id, c.networks]), [['SOL', ['Solana']], ['ETH', ['Arbitrum', 'Robinhood Chain']], ['TRX', ['Tron']], ['ARB', ['Arbitrum']]]);
  assert.equal(TRY_MOVING_MAX_MINOR, PRICE_EXPOSED_LIMITS.volatile.maxOutMinor);
  const pay = (amountMinor, typed = false) => tryPayment({ coin: 'SOL', from: 'any', network: 'Solana', amountMinor, to: 'biz', typed }, { schedule: LAUNCH_SCHEDULE, feesOn: false, thresholdMinor: 10n ** 10n });
  const at = pay(TRY_MOVING_MAX_MINOR);
  assert.equal(at.converts, true);
  assert.match(at.route, /SOL from your own wallet on Solana becomes USDC through NEAR Intents, at a live rate you see before you send/);
  for (const typed of [true, false]) assert.equal(pay(TRY_MOVING_MAX_MINOR + 1n, typed).fee, 'Up to 5,000 USDC at a time');
  assert.equal(pay(TRY_MOVING_MAX_MINOR * 5n, true).fee, 'Up to 5,000 USDC at a time');
});

test('the landing offers no other such coin, and USDC on Ethereum and Base on its own Circle line', () => {
  for (const exposed of ['BTC', 'WETH', 'GMX', 'SWEAT', 'PONS', 'CASHCAT', 'USDe']) {
    assert.equal(TRY_MORE_COINS.some((c) => c.id === exposed), false, exposed);
    assert.equal(exposed in TRY_NETWORKS, false, exposed);
  }
  // Every Circle chain on the landing is one the Add funds lane builds a burn for.
  for (const c of TRY_CIRCLE_CHAINS) {
    assert.ok(EVM_BURN_CHAINS[c.chain], c.chain);
    assert.ok(FUNDING_CHAINS[c.chain], c.chain);
  }
  assert.deepEqual(tryNetworkGroups('USDC').map((g) => [g.route, g.networks]), [['sui', ['Sui']], ['near', ['Solana', 'Arbitrum']], ['circle', ['Ethereum', 'Base']]]);
  assert.deepEqual(tryNetworkGroups('USDT').map((g) => g.route), ['near']);
  const schedule = LAUNCH_SCHEDULE;
  const r = tryPayment({ coin: 'USDC', from: 'any', network: 'Base', amountMinor: 1_000_000_000n, to: 'biz' }, { schedule, feesOn: false, thresholdMinor: 10n ** 12n });
  assert.equal(r.converts, false, 'USDC moved by Circle stays USDC');
  assert.match(r.route, /USDC from your own wallet on Base moves to Sui by Circle's CCTP/);
  const n = tryPayment({ coin: 'USDC', from: 'any', network: 'Arbitrum', amountMinor: 1_000_000_000n, to: 'biz' }, { schedule, feesOn: false, thresholdMinor: 10n ** 12n });
  assert.match(n.route, /becomes USDC through NEAR Intents/);
});
