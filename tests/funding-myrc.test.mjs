/**
 * MYRC to USDC on Arbitrum in the business's own wallet, by Li.Fi
 * (lib/funding/myrc-swap.ts on the shared lib/funding/coin-swap.ts,
 * lib/server/funding-myrc.ts). The fixture is a live answer of 2026-12-27 for
 * 1,000 MYRC, trimmed, with a throwaway wallet in place of the one it was
 * asked for. Li.Fi and Bank Negara are models here: nothing reaches a network,
 * nothing is signed and nothing is sent. IDRX, on the same code, has its own tests.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';

import { migratedDb } from './helpers/store-db.mjs';
import { ENV_KEYS } from '../lib/env.ts';
import { EVM_BURN_CHAINS, encodeApprove } from '../lib/funding/cctp-evm-burn.ts';
import { SUI_CCTP_MAINNET } from '../lib/funding/cctp-sui-mint.ts';
import {
  CoinSwapError, LIFI_DIAMOND, approvedAmount, coinAllowanceCall, coinApproveCall, coinBalanceCall, coinCallProblem, coinPerUsdc, coinQuoteUrl, coinUsdcArrived,
  formatCoin, parseCoin, parseCoinQuote, readSwapCalldata,
} from '../lib/funding/coin-swap.ts';
import { IDRX, IDRX_MAX_VALUE_LOSS_BPS } from '../lib/funding/idrx-swap.ts';
import { MYRC, MYRC_MAX_FAIR_LOSS_BPS, MYRC_MAX_VALUE_LOSS_BPS } from '../lib/funding/myrc-swap.ts';
import { ONE_CLICK_ASSETS } from '../lib/funding/near-origins.ts';
import { evmChecksumHolds } from '../lib/payments/cctp.ts';
import { BANK_NEGARA_USD_URL, bankNegaraUsdRate, parseBankNegaraUsd, resetBankNegaraRate } from '../lib/server/bank-negara-rate.ts';
import { idrxOpen, quoteIdrxSwap } from '../lib/server/funding-idrx.ts';
import { myrcOpen, myrcSwitchedOn, quoteMyrcSwap } from '../lib/server/funding-myrc.ts';
import { resetLaneChecks } from '../lib/server/funding-near.ts';
import { ERC20_TRANSFER_TOPIC } from '../lib/server/funding-near-origin.ts';
import { addFundingSource, fundingOptions, verifyWalletSource, walletSourceChallenge } from '../lib/server/wallet-funding.ts';

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const LIVE = JSON.parse(read('./fixtures/lifi-myrc-quote.json'));
const IDRX_LIVE = JSON.parse(read('./fixtures/lifi-idrx-quote.json'));
const BASE_TOKENS = JSON.parse(read('./fixtures/one-click-tokens-base.json'));
const WALLET = '0x2222222222222222222222222222222222222222';
const THIEF = '0x3333333333333333333333333333333333333333';
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const USDC_E = '0xFF970A61A04b1Ca14834A43f5dE4533eBDDB5CC8';
const ONE = 10n ** 18n;
const AMOUNT = 1_000n * ONE;
/** Bank Negara's live answer of 2026-12-27, as it was sent. */
const BNM = '{"data":{"currency_code":"USD","unit":1,"rate":{"date":"2026-12-24","buying_rate":4.1340,"selling_rate":4.1590,"middle_rate":null}},"meta":{"quote":"rm","session":"1130","last_updated":"2026-12-24 14:02:01","total_result":1}}';
const RATE = { perUsd: 41_590n, date: '2026-12-24' };
const asked = { amountIn: AMOUNT, wallet: WALLET, fairRate: RATE };
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const word = (v) => (typeof v === 'bigint' ? v.toString(16) : v.slice(2).toLowerCase()).padStart(64, '0');

/** The live answer with `change` made to a copy of it. */
function answer(change = () => {}) {
  const copy = structuredClone(LIVE);
  change(copy);
  return copy;
}
const to = (path, value) => (q) => { const keys = path.split('.'); const last = keys.pop(); keys.reduce((o, k) => o[k], q)[last] = value; };
/** The live calldata with its n-th 32-byte word replaced. */
const withWord = (n, value) => (q) => {
  const d = q.transactionRequest.data;
  q.transactionRequest.data = d.slice(0, 10 + n * 64) + word(value) + d.slice(10 + (n + 1) * 64);
};
const refusedWith = (code, change, pattern) => assert.throws(() => parseCoinQuote(MYRC, answer(change), asked), (e) => {
  assert.ok(e instanceof CoinSwapError, String(e));
  assert.equal(e.code, code, e.message);
  if (pattern) assert.match(e.message, pattern);
  assert.doesNotMatch(e.message, /0x[0-9a-f]{6}/i, 'a reason names no address');
  return true;
});

// ─── The coin ──────────────────────────────────────────────────────────────

test('MYRC is BLOX\'s coin on Arbitrum One, and becomes Circle\'s own USDC there, the one the Arbitrum top-up takes', () => {
  assert.deepEqual([MYRC.address, MYRC.decimals, MYRC.chain, MYRC.arrivesAs], ['0x3eD03E95DD894235090B3d4A49E0C3239EDcE59e', 18, 'ARBITRUM', 'ARB_USDC']);
  assert.deepEqual(EVM_BURN_CHAINS[MYRC.chain], { chainId: 42161, usdc: USDC });
  assert.equal(LIFI_DIAMOND, '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE');
  for (const a of [MYRC.address, USDC, LIFI_DIAMOND]) assert.equal(evmChecksumHolds(a.slice(2)), true, a);
  // For every coin: the USDC it becomes is the very one its top-up brings in, on the same chain.
  for (const coin of [MYRC, IDRX]) {
    assert.equal(EVM_BURN_CHAINS[coin.chain].usdc.toLowerCase(), ONE_CLICK_ASSETS[coin.arrivesAs].contract, coin.symbol);
    assert.equal(ONE_CLICK_ASSETS[coin.arrivesAs].chain, coin.chain, coin.symbol);
  }
});

test('a MYRC is a ringgit: amounts are read and written to the sen, exactly, whatever the chain keeps below it', () => {
  assert.deepEqual(['1000', '1,000', ' 1,000.50 ', '1000.5', '0.01', '999999999999.99'].map((t) => parseCoin(MYRC, t)), [AMOUNT, AMOUNT, AMOUNT + ONE / 2n, AMOUNT + ONE / 2n, ONE / 100n, 99_999_999_999_999n * (ONE / 100n)]);
  for (const bad of ['', '0', '0.00', '1.000.000', '1,00', '0.001', '1e3', '-5', 'RM5', '1234567890123', null, 1000]) assert.equal(parseCoin(MYRC, bad), null, String(bad));
  assert.deepEqual([formatCoin(MYRC, AMOUNT), formatCoin(MYRC, 1_234_567n * ONE + ONE / 10n)], ['1,000.00', '1,234,567.10']);
  // Finer than a sen: a balance is never shown as more than it is, and a fee never as less.
  assert.deepEqual([formatCoin(MYRC, AMOUNT - 1n), formatCoin(MYRC, 1n), formatCoin(MYRC, 1n, 'up'), formatCoin(MYRC, AMOUNT, 'up')], ['999.99', '0.00', '0.01', '1,000.00']);
  // The price to four decimals, as a bank quotes the ringgit, rounded up.
  assert.equal(coinPerUsdc(MYRC, AMOUNT, 236_039_771n), '4.2366');
  assert.equal(coinPerUsdc(MYRC, 4n * ONE, 1_000_000n), '4.0000');
  assert.equal(coinPerUsdc(MYRC, 4n * ONE + 1n, 1_000_000n), '4.0001');
  assert.equal(coinPerUsdc(MYRC, AMOUNT, 0n), null);
});

// ─── The question and the answer ───────────────────────────────────────────

test('Li.Fi is asked for one swap on Arbitrum, from the wallet back to the same wallet, naming no integrator and no fee', () => {
  const url = new URL(coinQuoteUrl(MYRC, asked));
  assert.equal(url.origin + url.pathname, 'https://li.quest/v1/quote');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    fromChain: '42161', toChain: '42161', fromToken: MYRC.address, toToken: USDC, fromAmount: '1000000000000000000000', fromAddress: WALLET, toAddress: WALLET, slippage: '0.005',
  });
  for (const bad of [{ ...asked, amountIn: 0n }, { ...asked, wallet: 'nobody' }, { ...asked, slippageBps: 101 }]) assert.throws(() => coinQuoteUrl(MYRC, bad), CoinSwapError);
});

test('a live answer reads as the change that was asked for, with an allowance for the exact amount', () => {
  const q = parseCoinQuote(MYRC, answer(), asked);
  assert.deepEqual([q.wallet, q.amountIn, q.estimatedOut, q.minOut, q.feeIn, q.slippageBps, q.gasLimit], [WALLET, AMOUNT, 236_039_771n, 234_859_572n, 25n * ONE / 10n, 50, 3_257_053n]);
  // 236.7921 in, 235.9608 out: 0.351%, rounded up.
  assert.equal(q.valueLostBps, 36);
  assert.deepEqual(q.approve, { chainId: 42161, to: MYRC.address, data: encodeApprove(LIFI_DIAMOND, AMOUNT), value: '0x0' });
  assert.deepEqual(q.swap, { chainId: 42161, to: LIFI_DIAMOND, data: LIVE.transactionRequest.data, value: '0x0' });
  assert.deepEqual(readSwapCalldata(q.swap.data), { receiver: WALLET, minOut: 234_859_572n, takes: { token: MYRC.address.toLowerCase(), amount: AMOUNT }, takesMore: false, pays: USDC.toLowerCase() });
});

test('another chain, another coin, or USDC.e in place of USDC is refused', () => {
  for (const path of ['action.fromChainId', 'action.toChainId', 'action.fromToken.chainId', 'action.toToken.chainId', 'transactionRequest.chainId']) {
    for (const id of [8453, 1, '42161']) refusedWith('answer_refused', to(path, id), /another chain/);
  }
  refusedWith('answer_refused', to('action.toToken.address', USDC_E), /another coin to receive/);
  refusedWith('answer_refused', to('action.toToken.address', EVM_BURN_CHAINS.BASE.usdc), /another coin to receive/);
  refusedWith('answer_refused', to('action.fromToken.address', IDRX.address), /another coin to change/);
  // MYRC on Ethereum is another contract.
  refusedWith('answer_refused', to('action.fromToken.address', '0xbed7D999f1D71Ac70c263F64c7c7E009d691be2e'), /another coin to change/);
  refusedWith('answer_refused', to('action.fromToken.decimals', 2), /another coin to change/);
  refusedWith('answer_refused', to('action.toToken.decimals', 18), /another coin to receive/);
  // Each coin's answer is refused as the other's.
  assert.throws(() => parseCoinQuote(MYRC, IDRX_LIVE, { amountIn: 400_000_000n, wallet: WALLET }), (e) => e.code === 'answer_refused');
  assert.throws(() => parseCoinQuote(IDRX, LIVE, asked), (e) => e.code === 'answer_refused');
});

test('another receiver, amount, target, allowance, fee, ETH attached or more slippage is refused', () => {
  for (const path of ['action.toAddress', 'action.fromAddress', 'transactionRequest.from']) refusedWith('answer_refused', to(path, THIEF), /another wallet/);
  refusedWith('answer_refused', to('estimate.approvalAddress', THIEF), /another contract to allow/);
  refusedWith('answer_refused', to('transactionRequest.to', THIEF), /another contract/);
  for (const path of ['action.fromAmount', 'estimate.fromAmount']) for (const v of ['1000000000000000000001', '1000', '1e21']) refusedWith('answer_refused', to(path, v), /another amount/);
  for (const value of ['0x1', '1', undefined, '0x']) refusedWith('answer_refused', to('transactionRequest.value', value), /sends ETH/);
  for (const s of [0.0051, 0.01, '0.005', undefined]) refusedWith('answer_refused', to('action.slippage', s), /slippage/);
  for (const min of ['0', '234859570', '236039772', undefined]) refusedWith('answer_refused', to('estimate.toAmountMin', min), /least amount/);
  refusedWith('answer_refused', to('estimate.feeCosts.0.included', false), /outside the price/);
  refusedWith('answer_refused', to('estimate.feeCosts.0.feeSplit.integratorFee', '1'), /integrator fee/);
  for (const body of [null, 'no', [], {}, { message: 'No available quotes for the requested transfer', code: 1002 }]) assert.throws(() => parseCoinQuote(MYRC, body, asked), (e) => e.code === 'answer_refused');
});

test('the transaction itself is read: a good description around another transaction is refused', () => {
  const data = LIVE.transactionRequest.data;
  refusedWith('answer_refused', withWord(3, THIEF), /pays another wallet/);
  refusedWith('answer_refused', withWord(4, 1n), /accepts less than the price shown/);
  refusedWith('answer_refused', withWord(5, 1_000_000n), /could not be read/);
  refusedWith('answer_refused', to('transactionRequest.data', encodeApprove(THIEF, AMOUNT)), /could not be read/);
  const list = Number(BigInt(`0x${data.slice(10 + 5 * 64, 10 + 6 * 64)}`)) / 32;
  const tuple = (i) => list + 1 + Number(BigInt(`0x${data.slice(10 + (list + 1 + i) * 64, 10 + (list + 2 + i) * 64)}`)) / 32;
  refusedWith('answer_refused', withWord(tuple(0) + 2, USDC), /takes another coin/);
  refusedWith('answer_refused', withWord(tuple(0) + 4, AMOUNT * 2n), /takes another amount/);
  refusedWith('answer_refused', withWord(tuple(1) + 6, 1n), /more than one payment/);
  refusedWith('answer_refused', withWord(tuple(1) + 3, USDC_E), /pays another coin/);
  // The browser asks the same of the call it was given, and a swap on Base is not one on Arbitrum.
  const want = { ...asked, minOut: 234_859_572n };
  const call = { chainId: 42161, to: LIFI_DIAMOND, data, value: '0x0' };
  assert.equal(coinCallProblem(MYRC, call, want), null);
  assert.match(coinCallProblem(MYRC, { ...call, chainId: 8453 }, want), /another chain/);
  assert.match(coinCallProblem(MYRC, call, { ...want, wallet: THIEF }), /another wallet/);
  assert.match(coinCallProblem(IDRX, { ...call, chainId: 8453 }, want), /another coin/);
});

test('Li.Fi\'s own figures are held to the same 2.5% as the real loss, never to less: over it there is no price', () => {
  assert.deepEqual([MYRC_MAX_VALUE_LOSS_BPS, MYRC.maxValueLossBps, IDRX_MAX_VALUE_LOSS_BPS, IDRX.maxValueLossBps], [250, 250, 150, 150]);
  assert.ok(MYRC.maxValueLossBps >= MYRC.fair.maxLossBps, 'the second check never refuses what the rule allows');
  const usd = (a, b) => (q) => { q.estimate.fromAmountUSD = a; q.estimate.toAmountUSD = b; };
  assert.equal(parseCoinQuote(MYRC, answer(usd('200', '195')), asked).valueLostBps, 250);
  // 1.84% against Bank Negara's rate, so only this second check refuses these.
  refusedWith('thin_market', usd('200', '194.999999'));
  // The live answer for 1,000 MYRC on 2026-12-29: 1.47% by their figures, 1.98% in truth. The 1% this cap once was refused it.
  assert.equal(parseCoinQuote(MYRC, answer(usd('238.9371', '235.4300')), asked).valueLostBps, 147);
  // Their figure for the USDC cannot be more than the USDC itself.
  refusedWith('thin_market', usd('250', '250'));
  for (const [a, b] of [[undefined, '236'], ['237', undefined], ['0', '236'], ['NaN', '236'], [236.7, 235.9]]) refusedWith('no_price', usd(a, b));
});

// ─── The real loss, against Bank Negara's rate ─────────────────────────────

test('the loss of a MYRC is measured against Bank Negara\'s rate, and is far more than Li.Fi\'s figures say', () => {
  assert.deepEqual([MYRC_MAX_FAIR_LOSS_BPS, MYRC.fair], [250, { source: 'Bank Negara', currency: 'MYR', maxLossBps: 250 }]);
  const q = parseCoinQuote(MYRC, answer(), asked);
  // 236.039771 USDC at 4.1590 is 981.6894 ringgit for 1,000: 1.8311%, rounded up.
  assert.deepEqual(q.fair, { source: 'Bank Negara', currency: 'MYR', perUsd: '4.1590', date: '2026-12-24', lossBps: 184 });
  assert.equal(q.valueLostBps, 36, 'what Li.Fi\'s figures say');
  // Exactly the cap goes through, and a hair over it does not, though Li.Fi's figures have not moved.
  const at = (perUsd) => parseCoinQuote(MYRC, answer(), { ...asked, fairRate: { ...RATE, perUsd } });
  assert.equal(at(41_307n).fair.lossBps, 250);
  assert.throws(() => at(41_306n), (e) => e instanceof CoinSwapError && e.code === 'fair_loss' && /public rate/.test(e.message));
  // A MYRC worth more than a ringgit is no loss, never a gain.
  assert.equal(at(43_000n).fair.lossBps, 0);
  // No rate, no price.
  for (const fairRate of [undefined, null, { ...RATE, perUsd: 0n }]) assert.throws(() => parseCoinQuote(MYRC, answer(), { ...asked, fairRate }), (e) => e.code === 'no_fair_rate');
});

test('the sizes measured live: 20,000 MYRC loses 2.11% and passes, 50,000 loses 2.58% and is refused', () => {
  const size = (thousands, out, min) => (q) => {
    const amount = String(BigInt(thousands) * 1_000n * ONE);
    q.action.fromAmount = q.estimate.fromAmount = amount;
    Object.assign(q.estimate, { toAmount: out, toAmountMin: min });
    withWord(4, BigInt(min))(q);
    const list = Number(BigInt(`0x${q.transactionRequest.data.slice(10 + 5 * 64, 10 + 6 * 64)}`)) / 32;
    const first = list + 1 + Number(BigInt(`0x${q.transactionRequest.data.slice(10 + (list + 1) * 64, 10 + (list + 2) * 64)}`)) / 32;
    withWord(first + 4, BigInt(amount))(q);
  };
  // Li.Fi's figures are made to say that nothing is lost: only Bank Negara's rate can tell here.
  const twenty = parseCoinQuote(MYRC, answer((q) => { size(20, '4707441498', '4683904291')(q); q.estimate.toAmountUSD = q.estimate.fromAmountUSD = '4707.441498'; }), { ...asked, amountIn: 20_000n * ONE });
  assert.deepEqual([twenty.fair.lossBps, twenty.valueLostBps], [211, 0]);
  const fifty = (q) => { size(50, '11713084667', '11654519244')(q); q.estimate.toAmountUSD = q.estimate.fromAmountUSD = '11713.084667'; };
  assert.throws(() => parseCoinQuote(MYRC, answer(fifty), { ...asked, amountIn: 50_000n * ONE }), (e) => e.code === 'fair_loss');
});

test('Bank Negara\'s answer is read exactly, and anything but a recent dollar in ringgit is refused', () => {
  const now = new Date('2026-12-27T09:00:00.000Z');
  assert.deepEqual(parseBankNegaraUsd(BNM, now), { ok: true, rate: RATE });
  const swap = (a, b) => { assert.ok(BNM.includes(a), a); return BNM.replace(a, b); };
  assert.deepEqual(parseBankNegaraUsd(swap('4.1590', '4.159'), now).rate, RATE);
  assert.equal(parseBankNegaraUsd(swap('4.1590', '5'), now).rate.perUsd, 50_000n);
  // Read as text: 4.15900000000000001 is refused for its digits, not rounded to a float that would pass.
  const bad = [
    ['another currency', swap('"USD"', '"SGD"')], ['another currency', swap('"USD"', 'null')],
    ['another unit', swap('"unit":1', '"unit":100')], ['another unit', swap('"unit":1', '"unit":"1"')],
    ['another kind of quote', swap('"rm"', '"fx"')], ['another kind of quote', swap('"1130"', '"0900"')],
    ['cannot be read', swap('4.1590', 'null')], ['cannot be read', swap('4.1590', '"RM4.1590"')], ['cannot be read', swap('4.1590', '4.15900000000000001')], ['cannot be read', swap('4.1590', '-4.1590')],
    ['out of range', swap('4.1590', '41.590')], ['out of range', swap('4.1590', '6.0001')], ['out of range', swap('4.1340', '0.2404')], ['out of range', swap('4.1340', '4.1591')],
    ['not JSON', swap('4.1590', '4.1590e0')], ['not JSON', '<html>'], ['not JSON', ''], ['another currency', '[]'], ['another currency', 'null'], ['too long', `${BNM}${' '.repeat(10_000)}`],
  ];
  for (const [why, text] of bad) {
    const got = parseBankNegaraUsd(text, now);
    assert.equal(got.ok, false, text.slice(0, 160));
    assert.match(got.reason, new RegExp(why), text.slice(0, 160));
  }
  // Seven days is the most, counted in Malaysia, where the day turns at 16:00 UTC.
  const on = (iso) => parseBankNegaraUsd(BNM, new Date(iso)).ok;
  assert.deepEqual([on('2026-12-24T04:00:00Z'), on('2026-12-31T15:59:59Z'), on('2026-12-31T16:00:00Z')], [true, true, false]);
  // Not from tomorrow, and a real day.
  assert.deepEqual([on('2026-12-23T15:59:59Z'), on('2026-12-23T16:00:00Z')], [false, true]);
  for (const date of ['"2026-12-32"', '"24-12-2026"', '"2026-12-24T00:00"', 'null', '20261224']) assert.match(parseBankNegaraUsd(swap('"2026-12-24"', date), now).reason, /too old, or has no good date/, date);
});

test('the rate is asked for once an hour, with nothing about anyone in the question, and a failure is tried again after a minute', async () => {
  await quietly(async (said) => {
    const seen = [];
    let reply = () => new Response(BNM, { status: 200 });
    const fetcher = async (url, options) => { seen.push({ url, options }); return reply(); };
    const at = (minutes) => bankNegaraUsdRate(new Date(T0.getTime() + minutes * 60_000), fetcher);
    assert.deepEqual([await at(0), await at(59), seen.length], [RATE, RATE, 1]);
    const { url, options } = seen[0];
    assert.equal(url, BANK_NEGARA_USD_URL);
    assert.equal(url, 'https://api.bnm.gov.my/public/exchange-rate/USD?session=1130&quote=rm');
    assert.deepEqual(options.headers, { Accept: 'application/vnd.BNM.API.v1+json', 'User-Agent': 'rate-reader' });
    assert.deepEqual([options.method, options.redirect, options.body, options.signal instanceof AbortSignal], ['GET', 'error', undefined, true]);
    // After the hour it is read again, and the old one is not used in place of an answer that is refused or never came.
    reply = () => new Response('busy', { status: 503 });
    assert.deepEqual([await at(60), await at(60.5), seen.length], [null, null, 2]);
    reply = () => { throw new TypeError('fetch failed'); };
    assert.deepEqual([await at(61), seen.length], [null, 3]);
    reply = () => new Response(BNM, { status: 200 });
    assert.deepEqual([await at(62), seen.length], [RATE, 4]);
    // A kept rate still ages: read on its seventh day, it is not used on its eighth.
    resetBankNegaraRate();
    const late = (iso) => bankNegaraUsdRate(new Date(iso), fetcher);
    assert.deepEqual([await late('2026-12-31T15:30:00Z'), await late('2026-12-31T16:10:00Z')], [RATE, null]);
    assert.ok(said.some((s) => /rate was refused: status 503/.test(s)) && said.some((s) => /could not be reached/.test(s)));
  });
});

// ─── What the wallet reads and signs ───────────────────────────────────────

test('the allowance is of MYRC, to Li.Fi, for the exact amount; what arrived is Arbitrum\'s own USDC and nothing else', () => {
  assert.equal(approvedAmount(coinApproveCall(MYRC, AMOUNT).data), AMOUNT);
  for (const bad of [0n, -1n, (1n << 256n) - 1n]) assert.throws(() => coinApproveCall(MYRC, bad));
  assert.deepEqual(coinBalanceCall(MYRC, WALLET), { to: MYRC.address, data: `0x70a08231${word(WALLET)}` });
  assert.deepEqual(coinAllowanceCall(MYRC, WALLET), { to: MYRC.address, data: `0xdd62ed3e${word(WALLET)}${word(LIFI_DIAMOND)}` });
  const TX = `0x${'ab'.repeat(32)}`;
  const log = (token, from, dest, amount) => ({ address: token, topics: [ERC20_TRANSFER_TOPIC, `0x${word(from)}`, `0x${word(dest)}`], data: `0x${word(amount)}` });
  const receipt = (...logs) => ({ transactionHash: TX, status: '0x1', logs });
  const good = log(USDC, LIFI_DIAMOND, WALLET, 236_039_771n);
  assert.equal(coinUsdcArrived(MYRC, receipt(log(MYRC.address, WALLET, LIFI_DIAMOND, AMOUNT), good), WALLET, TX), 236_039_771n);
  for (const other of [USDC_E, EVM_BURN_CHAINS.BASE.usdc, MYRC.address]) assert.equal(coinUsdcArrived(MYRC, receipt(log(other, LIFI_DIAMOND, WALLET, 236_039_771n)), WALLET, TX), null, other);
  assert.equal(coinUsdcArrived(MYRC, { ...receipt(good), status: '0x0' }, WALLET, TX), null);
});

// ─── The service ───────────────────────────────────────────────────────────

const T0 = new Date('2026-12-27T09:00:00.000Z');
const ON = { NODE_ENV: 'test', FUNDING_NEAR_INTENTS_ENABLED: 'true', FUNDING_MYRC_ENABLED: 'true' };
const nearRoute = (body = []) => ({ quote: async () => ({}), status: async () => null, tokens: async () => body });

function evmWallet() {
  const key = secp256k1.utils.randomSecretKey();
  const address = `0x${hex(keccak_256(secp256k1.getPublicKey(key, false).subarray(1)).subarray(12))}`;
  const sign = (message) => {
    const text = new TextEncoder().encode(message);
    const sig = secp256k1.sign(keccak_256(Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${text.length}`), text])), key, { prehash: false, format: 'recovered' });
    return `0x${hex(sig.subarray(1))}${(27 + sig[0]).toString(16)}`;
  };
  return { address, sign };
}

/** Bank Negara as a model beside a model of Li.Fi: its own address is answered with `bnm`, everything else goes to Li.Fi. */
const withRate = (fetcher, bnm = () => new Response(BNM, { status: 200 })) => async (url, options) => (new URL(url).host === 'api.bnm.gov.my' ? bnm() : fetcher(url, options));

/** Li.Fi as a model: the live answer, re-addressed to whoever asked. `seen` is what Li.Fi was asked. */
function liFi(change = () => {}, init = { status: 200 }, bnm = undefined) {
  const seen = [];
  const fetcher = withRate(async (url, options) => {
    seen.push({ url: new URL(url), options });
    const body = JSON.parse(JSON.stringify(LIVE).replaceAll(WALLET.slice(2), new URL(url).searchParams.get('fromAddress').slice(2)));
    change(body);
    return new Response(JSON.stringify(body), init);
  }, bnm);
  return { fetcher, seen };
}

async function world({ env = ON, proven = true, network = 'mainnet' } = {}) {
  const { db } = await migratedDb();
  const wallet = evmWallet();
  const deps = {
    db, orgId: 'acme', env, now: () => T0, network, nearRoute: nearRoute(), readWallet: async () => `0x${'a'.repeat(64)}`,
    companyName: async () => 'Acme Trading Sdn. Bhd.', coinTypes: { USDC: SUI_CCTP_MAINNET.usdcType }, splashAddresses: [], signedPartners: new Set(),
  };
  const added = await addFundingSource(deps, 'u', { kind: 'wallet', chain: 'EVM', address: wallet.address });
  if (proven) {
    const challenge = await walletSourceChallenge(deps, added.source.id);
    assert.equal((await verifyWalletSource(deps, { userId: 'u', sourceId: added.source.id, challengeId: challenge.challenge.id, signature: wallet.sign(challenge.challenge.message) })).ok, true);
  }
  return { deps, wallet };
}

/** Runs with the lane checks and the rate forgotten before and after, and the server's own log kept instead of printed. */
async function quietly(run) {
  const { info, warn } = console;
  const said = [];
  Object.assign(console, { info: (...a) => said.push(a.join(' ')), warn: (...a) => said.push(a.join(' ')) });
  resetLaneChecks();
  resetBankNegaraRate();
  try {
    await run(said);
  } finally {
    Object.assign(console, { info, warn });
    resetLaneChecks();
    resetBankNegaraRate();
  }
}

test('MYRC is off by default, and off unless its own switch and USDC on Arbitrum are on, on mainnet', async () => {
  for (const env of [{}, { FUNDING_MYRC_ENABLED: '' }, { FUNDING_MYRC_ENABLED: 'yes' }, { FUNDING_MYRC_ENABLED: 'false' }, { FUNDING_IDRX_ENABLED: 'true' }]) assert.equal(myrcSwitchedOn(env), false);
  assert.ok(ENV_KEYS.includes('FUNDING_MYRC_ENABLED'));
  assert.match(read('../.env.example'), /^FUNDING_MYRC_ENABLED=\r?$/m, 'left blank in the example file');
  await quietly(async () => {
    const open = (over = {}) => myrcOpen({ env: ON, network: 'mainnet', nearRoute: nearRoute(), ...over });
    assert.equal(await open(), true);
    for (const key of ['FUNDING_MYRC_ENABLED', 'FUNDING_NEAR_INTENTS_ENABLED']) for (const value of ['false', undefined]) assert.equal(await open({ env: { ...ON, [key]: value } }), false, key);
    assert.equal(await open({ network: 'testnet' }), false);
    assert.equal(await open({ nearRoute: null }), false);
  });
  // Add funds is told, and a price is refused before Li.Fi is asked.
  await quietly(async () => {
    const on = await world();
    const { channels } = await fundingOptions(on.deps);
    assert.deepEqual(channels.myrc, { enabled: true });
    assert.ok(channels.near.origins.some((o) => o.id === 'ARB_USDC'), 'the top-up its USDC comes in by is offered beside it');
    for (const [deps, network] of [[{ ...on.deps, env: { ...ON, FUNDING_MYRC_ENABLED: undefined } }], [{ ...on.deps, network: 'testnet' }]]) {
      assert.deepEqual((await fundingOptions(deps)).channels.myrc, { enabled: false }, network);
      const li = liFi();
      const refused = await quoteMyrcSwap(deps, { amount: '1,000', from: on.wallet.address }, li.fetcher);
      assert.deepEqual([refused.ok, refused.status, refused.code, refused.error, li.seen.length], [false, 404, 'myrc_off', 'MYRC is not taken on this server.', 0]);
    }
  });
});

test('one coin\'s switch never opens the other', async () => {
  await quietly(async () => {
    const both = { network: 'mainnet', nearRoute: nearRoute(BASE_TOKENS) };
    const base = { ...ON, FUNDING_NEAR_BASE_ENABLED: 'true' };
    assert.deepEqual([await myrcOpen({ ...both, env: base }), await idrxOpen({ ...both, env: base })], [true, false]);
    const idrx = { ...base, FUNDING_MYRC_ENABLED: 'false', FUNDING_IDRX_ENABLED: 'true' };
    assert.deepEqual([await myrcOpen({ ...both, env: idrx }), await idrxOpen({ ...both, env: idrx })], [false, true]);
    // IDRX still needs the Base lane; MYRC does not.
    const noBase = { ...ON, FUNDING_IDRX_ENABLED: 'true' };
    assert.deepEqual([await myrcOpen({ ...both, env: noBase }), await idrxOpen({ ...both, env: noBase })], [true, false]);
  });
});

test('a proven wallet gets a price for exactly its amount, good for 60 seconds, and the swap it would send itself', async () => {
  await quietly(async () => {
    const { deps, wallet } = await world({ env: { ...ON, LIFI_API_KEY: 'test-key-only' } });
    const li = liFi();
    const got = await quoteMyrcSwap(deps, { amount: '1,000', from: wallet.address }, li.fetcher);
    assert.equal(got.ok, true, JSON.stringify(got));
    const q = got.quote;
    assert.deepEqual([q.wallet, q.amountIn, q.estimatedOutMinor, q.minOutMinor, q.feeIn, q.valueLostBps, q.gasLimit], [wallet.address, String(AMOUNT), '236039771', '234859572', '2500000000000000000', 36, '3257053']);
    assert.deepEqual(q.fair, { source: 'Bank Negara', currency: 'MYR', perUsd: '4.1590', date: '2026-12-24', lossBps: 184 }, 'the loss shown is the real one');
    assert.equal(new Date(q.expiresAt).getTime() - T0.getTime(), 60_000);
    assert.equal(coinCallProblem(MYRC, q.swap, { wallet: wallet.address, amountIn: AMOUNT, minOut: BigInt(q.minOutMinor) }), null);
    // One request, to Li.Fi, on Arbitrum, for this wallet on both sides; the key goes there in a header and nowhere else.
    assert.equal(li.seen.length, 1);
    const { url, options } = li.seen[0];
    assert.deepEqual([url.host, url.searchParams.get('fromChain'), url.searchParams.get('toToken'), url.searchParams.get('fromAddress'), url.searchParams.get('toAddress')], ['li.quest', '42161', USDC, wallet.address, wallet.address]);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['x-lifi-api-key'], 'test-key-only');
    assert.doesNotMatch(url.href + JSON.stringify(got), /test-key-only/);
  });
});

test('a bad amount, a bad address, an unproven wallet and another business\'s wallet are refused before Li.Fi is asked', async () => {
  await quietly(async () => {
    const { deps, wallet } = await world();
    const li = liFi();
    const ask = (input, d = deps) => quoteMyrcSwap(d, input, li.fetcher);
    for (const amount of ['0', '1.000.000', '', null, 1000]) {
      const got = await ask({ amount, from: wallet.address });
      assert.deepEqual([got.code, got.error], ['bad_amount', 'Enter an amount of MYRC with up to two decimals, like 1,000.'], String(amount));
    }
    const bad = await ask({ amount: '10', from: 'TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW' });
    assert.deepEqual([bad.code, bad.error], ['bad_wallet', 'That is not an Arbitrum wallet address.']);
    assert.equal((await ask({ amount: '1,000', from: THIEF })).code, 'wallet_not_proven');
    assert.equal((await ask({ amount: '1,000', from: wallet.address }, { ...deps, orgId: 'other' })).code, 'wallet_not_proven');
    const unproven = await world({ proven: false });
    assert.equal((await ask({ amount: '1,000', from: unproven.wallet.address }, unproven.deps)).code, 'wallet_not_proven');
    assert.equal(li.seen.length, 0);
  });
});

test('a hostile or broken answer never reaches the browser, and a size that loses too much is refused in plain words', async () => {
  await quietly(async (said) => {
    const { deps, wallet } = await world();
    const ask = (li, d = deps) => quoteMyrcSwap(d, { amount: '1,000', from: wallet.address }, li.fetcher);
    const cases = [
      [liFi(to('action.toAddress', THIEF)), 502, 'answer_refused'],
      [liFi(to('estimate.approvalAddress', THIEF)), 502, 'answer_refused'],
      [liFi(to('transactionRequest.to', THIEF)), 502, 'answer_refused'],
      [liFi(to('transactionRequest.chainId', 8453)), 502, 'answer_refused'],
      [liFi(to('action.toToken.address', USDC_E)), 502, 'answer_refused'],
      [liFi(withWord(3, THIEF)), 502, 'answer_refused'],
      [liFi(to('estimate.toAmountUSD', '230')), 409, 'thin_market'],
      [liFi(to('estimate.fromAmountUSD', undefined)), 409, 'no_price'],
      [liFi(() => {}, { status: 404 }), 409, 'no_market'],
      [liFi(() => {}, { status: 429 }), 503, 'price_busy'],
      [liFi(() => {}, { status: 500 }), 503, 'price_unavailable'],
      [{ fetcher: withRate(async () => { throw new TypeError('fetch failed'); }) }, 503, 'price_unreachable'],
      [{ fetcher: withRate(async () => new Response('<html>', { status: 200 })) }, 502, 'answer_refused'],
    ];
    for (const [li, status, code] of cases) {
      const got = await ask(li);
      assert.deepEqual([got.ok, got.status, got.code, 'quote' in got], [false, status, code, false]);
      assert.match(got.error, /[Tt]ry (again|a smaller)/);
      assert.doesNotMatch(got.error, /0x|undefined|IDRX|Base|[–—]/);
    }
    assert.equal((await ask(liFi(to('estimate.toAmountUSD', '230')))).error, 'Changing this much MYRC now would lose more than 2.5% of its value. Try a smaller amount, or try again later.');
    assert.equal((await ask(liFi(() => {}, { status: 404 }))).error, 'Nobody is trading this much MYRC for USDC on Arbitrum right now. Try a smaller amount.');
    assert.ok(said.some((s) => /Li\.Fi price for MYRC was refused/.test(s)));
    assert.equal(said.some((s) => s.toLowerCase().includes(wallet.address)), false, 'no address in the log');
  });
});

test('while Bank Negara\'s rate cannot be read there is no price, and Li.Fi is not asked', async () => {
  const unusable = [
    () => { throw new TypeError('fetch failed'); }, () => new Response('', { status: 500 }), () => new Response('<html>', { status: 200 }),
    () => new Response(BNM.replace('2026-12-24', '2026-12-19'), { status: 200 }), () => new Response(BNM.replace('"USD"', '"IDR"'), { status: 200 }), () => new Response(BNM.replace('"unit":1', '"unit":100'), { status: 200 }),
  ];
  await quietly(async (said) => {
    const { deps, wallet } = await world();
    for (const bnm of unusable) {
      resetBankNegaraRate();
      const li = liFi(() => {}, undefined, bnm);
      const got = await quoteMyrcSwap(deps, { amount: '1,000', from: wallet.address }, li.fetcher);
      assert.deepEqual(got, { ok: false, status: 503, code: 'no_fair_rate', error: 'Bank Negara’s rate could not be read, so there is no price for MYRC that can be checked. Nothing was sent; try again later.' });
      assert.equal(li.seen.length, 0);
    }
    assert.equal(said.some((s) => s.toLowerCase().includes(wallet.address)), false, 'no address in the log');
  });
});

test('a change that loses over 2.5% against Bank Negara\'s rate is refused in plain words, though Li.Fi says 0.35%', async () => {
  await quietly(async () => {
    const { deps, wallet } = await world();
    const li = liFi(() => {}, undefined, () => new Response(BNM.replace('4.1340', '4.1000').replace('4.1590', '4.1300'), { status: 200 }));
    const got = await quoteMyrcSwap(deps, { amount: '1,000', from: wallet.address }, li.fetcher);
    assert.deepEqual(got, { ok: false, status: 409, code: 'fair_loss', error: 'Changing this much MYRC now would lose more than 2.5% of its value, against Bank Negara’s rate. Try a smaller amount, or try again later.' });
    assert.equal(li.seen.length, 1);
  });
});

test('IDRX never asks Bank Negara, and its price carries nothing new', async () => {
  assert.equal(IDRX.fair, undefined);
  const quote = parseCoinQuote(IDRX, IDRX_LIVE, { amountIn: 400_000_000n, wallet: WALLET });
  assert.equal('fair' in quote, false);
  await quietly(async () => {
    const { deps, wallet } = await world({ env: { ...ON, FUNDING_NEAR_BASE_ENABLED: 'true', FUNDING_IDRX_ENABLED: 'true' } });
    deps.nearRoute = nearRoute(BASE_TOKENS);
    const hosts = [];
    const got = await quoteIdrxSwap(deps, { amount: '4,000,000', from: wallet.address }, async (url) => {
      hosts.push(new URL(url).host);
      return new Response(JSON.stringify(IDRX_LIVE).replaceAll(WALLET.slice(2), wallet.address.slice(2)), { status: 200 });
    });
    assert.deepEqual(hosts, ['li.quest']);
    assert.deepEqual(Object.keys(got.quote), ['wallet', 'amountIn', 'estimatedOutMinor', 'minOutMinor', 'feeIn', 'valueLostBps', 'slippageBps', 'gasLimit', 'expiresAt', 'swap']);
  });
});

test('IDRX says word for word what it said before it shared this code', async () => {
  await quietly(async () => {
    const env = { ...ON, FUNDING_NEAR_BASE_ENABLED: 'true', FUNDING_IDRX_ENABLED: 'true' };
    const { deps, wallet } = await world({ env });
    deps.nearRoute = nearRoute(BASE_TOKENS);
    const ask = async (amount, from, change = () => {}, status = 200) => (await quoteIdrxSwap(deps, { amount, from }, async (url) => {
      assert.equal(new URL(url).searchParams.get('fromChain'), '8453');
      const body = JSON.parse(JSON.stringify(IDRX_LIVE).replaceAll(WALLET.slice(2), wallet.address.slice(2)));
      change(body);
      return new Response(JSON.stringify(body), { status });
    })).error;
    const good = ['4,000,000', wallet.address];
    assert.equal(await ask(...good), undefined);
    assert.equal(await ask('x', wallet.address), 'Enter an amount of IDRX with up to two decimals, like 4,000,000.');
    assert.equal(await ask('10', 'x'), 'That is not a Base wallet address.');
    assert.equal(await ask(...good, to('estimate.toAmountUSD', '150')), 'Changing this much IDRX now would lose more than 1.5% of its value. Try a smaller amount, or try again later.');
    assert.equal(await ask(...good, to('estimate.toAmountUSD', undefined)), 'There is no usable price for IDRX right now. Nothing was sent; try again in a few minutes.');
    assert.equal(await ask(...good, () => {}, 404), 'Nobody is trading this much IDRX for USDC on Base right now. Try a smaller amount.');
    deps.env = { ...env, FUNDING_IDRX_ENABLED: 'false' };
    assert.equal(await ask(...good), 'IDRX is not taken on this server.');
  });
});

// ─── The route and the page ────────────────────────────────────────────────

test('the route asks for the same access, limit and verification as a funding quote, in the same order', () => {
  const source = read('../app/api/wallet/funding/myrc/route.ts');
  const order = ['fundingRoute(request)', "requireFundsAccess(f.route, 'add_funds'", 'limitFunding(f)', "requireFundingChannel(f, 'swap')", 'quoteMyrcSwap(f.deps'].map((s) => source.indexOf(s, source.indexOf('export async function POST')));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), String(order));
  assert.doesNotMatch(source, /export async function GET/);
});

test('the page offers MYRC only when the server says so, on IDRX\'s own screen, and starts it afresh for each coin', () => {
  const addFunds = read('../components/wallet/AddFunds.tsx');
  assert.match(addFunds, /myrc=\{funding\.channels\.myrc\?\.enabled === true\}/);
  assert.match(addFunds, /funding\.channels\.myrc\?\.enabled \? \['MYRC on Arbitrum'\] : \[\]/);
  const topUp = read('../components/wallet/NearTopUp.tsx');
  assert.match(topUp, /myrc = false/);
  assert.match(topUp, /<IdrxSwap key=\{via\.id\} coin=\{via\}/);
  // The screen names no coin or chain itself: both come from the coin.
  const screen = read('../components/wallet/IdrxSwap.tsx').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^import .*$/gm, '');
  assert.doesNotMatch(screen, /\b(MYRC|Arbitrum|Base|Bank Negara)\b/);
  // With a public rate, the loss shown is the one against it, beside the rate and its day.
  assert.match(screen, /quote\.fair\s*\? <Figure label=\{`Value lost, against \$\{quote\.fair\.source\}’s rate`\}>\{percent\(quote\.fair\.lossBps\)\}/);
  assert.match(screen, /selling rate, \$\{formatUtc\(quote\.fair\.date, 'date'\)\}/);
  assert.deepEqual(screen.match(/\bIDRX\b/g), ['IDRX'], 'only as the default coin');
  for (const file of ['components/wallet/IdrxSwap.tsx', 'components/wallet/NearTopUp.tsx', 'lib/funding/coin-swap.ts', 'lib/funding/myrc-swap.ts']) assert.doesNotMatch(read(`../${file}`), /LIFI_API_KEY|x-lifi-api-key/, file);
});
