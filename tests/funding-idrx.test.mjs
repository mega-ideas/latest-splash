/**
 * IDRX to USDC on Base in the business's own wallet, by Li.Fi
 * (lib/funding/idrx-swap.ts, lib/server/funding-idrx.ts). The fixture is a
 * live answer of 2026-12-26 for 4,000,000 IDRX, trimmed, with a throwaway
 * wallet in place of the one it was asked for. Li.Fi is a model here: nothing
 * reaches a network, nothing is signed and nothing is sent.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';

import { migratedDb } from './helpers/store-db.mjs';
import { ENV_KEYS } from '../lib/env.ts';
import { SUI_CCTP_MAINNET } from '../lib/funding/cctp-sui-mint.ts';
import { encodeApprove } from '../lib/funding/cctp-evm-burn.ts';
import {
  BASE_CHAIN_HEX, BASE_CHAIN_ID, BASE_USDC_ADDRESS, IDRX_ADDRESS, IDRX_MAX_VALUE_LOSS_BPS, IDRX_QUOTE_TTL_MS, LIFI_DIAMOND, LIFI_SWAP_SELECTORS, IdrxSwapError,
  approvedAmount, evmWalletOf, formatIdrx, idrxAllowanceCall, idrxApproveCall, idrxBalanceCall, idrxPerUsdc, idrxQuoteUrl, parseIdrx, parseIdrxQuote, readQuantity,
  readSwapCalldata, readUint256, swapCallProblem, usdcArrived, usdcField,
} from '../lib/funding/idrx-swap.ts';
import { ONE_CLICK_ASSETS } from '../lib/funding/near-origins.ts';
import { evmChecksumHolds } from '../lib/payments/cctp.ts';
import { resetLaneChecks } from '../lib/server/funding-near.ts';
import { ERC20_TRANSFER_TOPIC } from '../lib/server/funding-near-origin.ts';
import { idrxOpen, idrxSwitchedOn, quoteIdrxSwap } from '../lib/server/funding-idrx.ts';
import { addFundingSource, fundingOptions, verifyWalletSource, walletSourceChallenge } from '../lib/server/wallet-funding.ts';

const LIVE = JSON.parse(fs.readFileSync(new URL('./fixtures/lifi-idrx-quote.json', import.meta.url), 'utf8'));
const TOKENS = JSON.parse(fs.readFileSync(new URL('./fixtures/one-click-tokens-base.json', import.meta.url), 'utf8'));
const WALLET = '0x2222222222222222222222222222222222222222';
const THIEF = '0x3333333333333333333333333333333333333333';
const AMOUNT = 400_000_000n; // 4,000,000.00 IDRX
const asked = { amountIn: AMOUNT, wallet: WALLET };
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const word = (v) => (typeof v === 'bigint' ? v.toString(16) : v.slice(2).toLowerCase()).padStart(64, '0');

/** The live answer with `change` made to a copy of it. */
function answer(change = () => {}) {
  const copy = structuredClone(LIVE);
  change(copy);
  return copy;
}
/** The live calldata with its n-th 32-byte word replaced. */
const withWord = (n, value) => (q) => {
  const d = q.transactionRequest.data;
  q.transactionRequest.data = d.slice(0, 10 + n * 64) + word(value) + d.slice(10 + (n + 1) * 64);
};
const refusedWith = (code, change, pattern) => assert.throws(() => parseIdrxQuote(answer(change), asked), (e) => {
  assert.ok(e instanceof IdrxSwapError, String(e));
  assert.equal(e.code, code, e.message);
  if (pattern) assert.match(e.message, pattern);
  assert.doesNotMatch(e.message, /0x[0-9a-f]{6}/i, 'a reason names no address');
  return true;
});

// ─── Amounts and addresses ─────────────────────────────────────────────────

test('IDRX amounts are read exactly, with two decimals, and never as a float', () => {
  assert.deepEqual(['4000000', '4,000,000', ' 4,000,000.50 ', '4000000.5', '0.01', '999999999999.99'].map(parseIdrx), [400_000_000n, 400_000_000n, 400_000_050n, 400_000_050n, 1n, 99_999_999_999_999n]);
  // Dots as thousands (Indonesia writes 4.000.000), three decimals, broken grouping, signs, exponents, zero: refused, never guessed.
  for (const bad of ['', '0', '0.00', '4.000.000', '4.000', '4,00', '40,00,000', ',400', '1e6', '-5', '+5', '4 000', '0x10', '1234567890123', null, undefined, 4000000]) assert.equal(parseIdrx(bad), null, String(bad));
  assert.deepEqual([formatIdrx(400_000_050n), formatIdrx(1n), formatIdrx(99_999_999_999_999n)], ['4,000,000.50', '0.01', '999,999,999,999.99']);
  assert.deepEqual([usdcField(216_582_901n), usdcField(216_500_000n), usdcField(216_000_000n), usdcField(1n)], ['216.582901', '216.5', '216', '0.000001']);
  assert.equal(idrxPerUsdc(AMOUNT, 216_582_901n), '18,468.68');
  assert.equal(idrxPerUsdc(AMOUNT, 0n), null);
});

test('the addresses are Base\'s own: IDRX, Circle\'s USDC (the same one the Base lane takes) and Li.Fi\'s contract, each with a good checksum', () => {
  assert.deepEqual([BASE_CHAIN_ID, BASE_CHAIN_HEX], [8453, '0x2105']);
  assert.equal(BASE_USDC_ADDRESS.toLowerCase(), ONE_CLICK_ASSETS.BASE_USDC.contract);
  for (const a of [IDRX_ADDRESS, BASE_USDC_ADDRESS, LIFI_DIAMOND]) assert.equal(evmChecksumHolds(a.slice(2)), true, a);
  assert.equal(evmWalletOf('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'), '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed');
  for (const bad of ['0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD', `0x${'0'.repeat(40)}`, WALLET.slice(0, 41), `0x${'a'.repeat(64)}`, 'TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW', null]) assert.equal(evmWalletOf(bad), null, String(bad));
});

// ─── The question ──────────────────────────────────────────────────────────

test('Li.Fi is asked for one swap on Base, from the wallet back to the same wallet, naming no integrator and no fee', () => {
  const url = new URL(idrxQuoteUrl(asked));
  assert.equal(url.origin + url.pathname, 'https://li.quest/v1/quote');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    fromChain: '8453', toChain: '8453', fromToken: IDRX_ADDRESS, toToken: BASE_USDC_ADDRESS, fromAmount: '400000000', fromAddress: WALLET, toAddress: WALLET, slippage: '0.005',
  });
  for (const bad of [{ ...asked, amountIn: 0n }, { ...asked, wallet: 'nobody' }, { ...asked, slippageBps: 101 }, { ...asked, slippageBps: 0 }]) assert.throws(() => idrxQuoteUrl(bad), IdrxSwapError);
});

// ─── The answer ────────────────────────────────────────────────────────────

test('a live answer reads as the change that was asked for, with an allowance for the exact amount', () => {
  const q = parseIdrxQuote(answer(), asked);
  assert.deepEqual([q.wallet, q.amountIn, q.estimatedOut, q.minOut, q.feeIn, q.slippageBps, q.gasLimit], [WALLET, AMOUNT, 216_582_901n, 215_499_986n, 1_000_000n, 50, 1_110_418n]);
  // 217.2057 in, 216.5085 out: 0.33% with the fee inside it.
  assert.equal(q.valueLostBps, 33);
  assert.deepEqual(q.approve, { chainId: 8453, to: IDRX_ADDRESS, data: encodeApprove(LIFI_DIAMOND, AMOUNT), value: '0x0' });
  assert.deepEqual([q.swap.chainId, q.swap.to, q.swap.value, q.swap.data], [8453, LIFI_DIAMOND, '0x0', LIVE.transactionRequest.data]);
});

test('an answer that is not exactly this change is refused, whatever it differs in', () => {
  const to = (path, value) => (q) => { const keys = path.split('.'); const last = keys.pop(); keys.reduce((o, k) => o[k], q)[last] = value; };
  // Who receives it, and whose money it is.
  refusedWith('answer_refused', to('action.toAddress', THIEF), /another wallet/);
  refusedWith('answer_refused', to('action.fromAddress', THIEF), /another wallet/);
  refusedWith('answer_refused', to('transactionRequest.from', THIEF), /another wallet/);
  // Which contract may take the coin, and where the transaction goes.
  refusedWith('answer_refused', to('estimate.approvalAddress', THIEF), /another contract to allow/);
  refusedWith('answer_refused', to('transactionRequest.to', THIEF), /another contract/);
  // ETH attached, or no value given at all.
  for (const value of ['0x1', '0xde0b6b3a7640000', '1', undefined, 0, '0x']) refusedWith('answer_refused', to('transactionRequest.value', value), /sends ETH/);
  // Another chain, coin or number of decimals.
  for (const path of ['action.fromChainId', 'action.toChainId', 'action.fromToken.chainId', 'action.toToken.chainId']) refusedWith('answer_refused', to(path, 1), /another chain/);
  refusedWith('answer_refused', to('transactionRequest.chainId', 1), /another chain/);
  refusedWith('answer_refused', to('action.fromToken.address', BASE_USDC_ADDRESS), /another coin/);
  refusedWith('answer_refused', to('action.toToken.address', '0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca'), /another coin/);
  refusedWith('answer_refused', to('action.fromToken.decimals', 18), /another coin/);
  refusedWith('answer_refused', to('action.toToken.decimals', 2), /another coin/);
  // Another amount, in either place it is written.
  refusedWith('answer_refused', to('action.fromAmount', '400000001'), /another amount/);
  refusedWith('answer_refused', to('estimate.fromAmount', '40000000000'), /another amount/);
  // Slippage above what was asked, or a least amount that does not follow from it.
  for (const s of [0.0051, 0.01, 0.03, -0.1, '0.005', NaN, undefined]) refusedWith('answer_refused', to('action.slippage', s), /slippage/);
  for (const min of ['0', '200000000', '215499984', '216582902', '-1', '2e8', undefined]) refusedWith('answer_refused', to('estimate.toAmountMin', min), /least amount/);
  refusedWith('answer_refused', to('estimate.toAmount', undefined), /no amount to receive/);
  // A fee on top of the price, or one for an integrator.
  refusedWith('answer_refused', to('estimate.feeCosts.0.included', false), /outside the price/);
  refusedWith('answer_refused', to('estimate.feeCosts.0.feeSplit.integratorFee', '1'), /integrator fee/);
  // Nothing there at all.
  for (const body of [null, undefined, 'no', 5, [], {}, { action: null }, { message: 'No available quotes for the requested transfer', code: 1002 }]) {
    assert.throws(() => parseIdrxQuote(body, asked), (e) => e instanceof IdrxSwapError && e.code === 'answer_refused');
  }
  // Data that is not hex, or none.
  for (const data of ['', '0x', 'deadbeef', '0xzz', undefined, '0x095ea7b3']) refusedWith('answer_refused', to('transactionRequest.data', data), /could not be read/);
});

test('the transaction itself is read: a good description around another transaction is refused', () => {
  const read = readSwapCalldata(LIVE.transactionRequest.data);
  assert.deepEqual(read, { receiver: WALLET, minOut: 215_499_986n, takes: { token: IDRX_ADDRESS.toLowerCase(), amount: AMOUNT }, takesMore: false, pays: BASE_USDC_ADDRESS.toLowerCase() });
  refusedWith('answer_refused', withWord(3, THIEF), /pays another wallet/);
  refusedWith('answer_refused', withWord(4, 1n), /accepts less than the price shown/);
  // Offsets that point outside the data, or at themselves for ever.
  refusedWith('answer_refused', withWord(5, (1n << 255n) + 1n), /could not be read/);
  refusedWith('answer_refused', withWord(5, 1_000_000n), /could not be read/);
  // An approval or a plain transfer dressed as a swap: another function altogether.
  refusedWith('answer_refused', (q) => { q.transactionRequest.data = encodeApprove(THIEF, AMOUNT); }, /could not be read/);
  // The swap list: a first swap that takes USDC, or more IDRX, and a second one that takes a payment too.
  const list = Number(BigInt(`0x${LIVE.transactionRequest.data.slice(10 + 5 * 64, 10 + 6 * 64)}`)) / 32;
  const tuple = (i) => list + 1 + Number(BigInt(`0x${LIVE.transactionRequest.data.slice(10 + (list + 1 + i) * 64, 10 + (list + 2 + i) * 64)}`)) / 32;
  refusedWith('answer_refused', withWord(tuple(0) + 2, BASE_USDC_ADDRESS), /takes another coin/);
  refusedWith('answer_refused', withWord(tuple(0) + 4, AMOUNT * 100n), /takes another amount/);
  refusedWith('answer_refused', withWord(tuple(1) + 6, 1n), /more than one payment/);
  refusedWith('answer_refused', withWord(tuple(1) + 3, IDRX_ADDRESS), /pays another coin/);
  // The browser asks the same question again, of the calls it was given.
  const want = { ...asked, minOut: 215_499_986n };
  const call = { chainId: 8453, to: LIFI_DIAMOND, data: LIVE.transactionRequest.data, value: '0x0' };
  assert.equal(swapCallProblem(call, want), null);
  assert.match(swapCallProblem(call, { ...want, wallet: THIEF }), /another wallet/);
  assert.match(swapCallProblem(call, { ...want, minOut: 215_499_987n }), /accepts less/);
  assert.match(swapCallProblem({ ...call, value: '0x1' }, want), /ETH/);
});

test('the functions read are Li.Fi\'s own three for a coin swapped on one chain; a single swap is read too', () => {
  const swap = '(address,address,address,address,uint256,bytes,bool)';
  const head = '(bytes32,string,string,address,uint256,';
  for (const [selector, { name, list }] of Object.entries(LIFI_SWAP_SELECTORS)) {
    assert.equal(`0x${hex(keccak_256(new TextEncoder().encode(`${name}${head}${swap}${list ? '[]' : ''})`))).slice(0, 8)}`, selector, name);
  }
  // swapTokensSingleV3ERC20ToERC20 with empty strings and one swap.
  const tuple = [word(THIEF), word(THIEF), word(IDRX_ADDRESS), word(BASE_USDC_ADDRESS), word(AMOUNT), word(224n), word(1n), word(0n)];
  const single = `0x4666fc80${[word(1n), word(192n), word(224n), word(WALLET), word(215_499_986n), word(256n), word(0n), word(0n), ...tuple].join('')}`;
  assert.deepEqual(readSwapCalldata(single), { receiver: WALLET, minOut: 215_499_986n, takes: { token: IDRX_ADDRESS.toLowerCase(), amount: AMOUNT }, takesMore: false, pays: BASE_USDC_ADDRESS.toLowerCase() });
});

test('a thin market is refused by the value lost, and no dollar figures means no price', () => {
  assert.equal(IDRX_MAX_VALUE_LOSS_BPS, 150);
  const usd = (a, b) => (q) => { q.estimate.fromAmountUSD = a; q.estimate.toAmountUSD = b; };
  refusedWith('thin_market', usd('220.0000', '216.5085'));
  refusedWith('thin_market', usd('217.2057', '100'));
  // 1.5% is taken, a hair more is not.
  assert.equal(parseIdrxQuote(answer(usd('200', '197')), asked).valueLostBps, 150);
  refusedWith('thin_market', usd('200', '196.999999'));
  // Their figure for the USDC cannot be more than the USDC itself.
  refusedWith('thin_market', usd('230', '230'));
  for (const [a, b] of [[undefined, '216'], ['217', undefined], ['0', '216'], ['217', '0'], ['NaN', '216'], ['-217', '216'], [217.2, 216.5], ['', ''], ['1e3', '1e3']]) refusedWith('no_price', usd(a, b));
});

// ─── What the wallet reads and signs ───────────────────────────────────────

test('the allowance is for the exact amount and never unlimited; balances and allowances are read from the node', () => {
  assert.equal(idrxApproveCall(AMOUNT).data, `0x095ea7b3${word(LIFI_DIAMOND)}${word(AMOUNT)}`);
  assert.equal(approvedAmount(idrxApproveCall(AMOUNT).data), AMOUNT);
  assert.equal(approvedAmount(encodeApprove(THIEF, AMOUNT)), null);
  for (const bad of [0n, -1n, (1n << 256n) - 1n]) assert.throws(() => idrxApproveCall(bad));
  assert.deepEqual(idrxBalanceCall(WALLET), { to: IDRX_ADDRESS, data: `0x70a08231${word(WALLET)}` });
  assert.deepEqual(idrxAllowanceCall(WALLET), { to: IDRX_ADDRESS, data: `0xdd62ed3e${word(WALLET)}${word(LIFI_DIAMOND)}` });
  assert.equal(readUint256(`0x${word(AMOUNT)}`), AMOUNT);
  for (const bad of ['0x', '0x1', null, `0x${word(AMOUNT)}00`, 5]) assert.equal(readUint256(bad), null, String(bad));
  assert.deepEqual([readQuantity('0x5b8d80'), readQuantity('0x'), readQuantity(null)], [6_000_000n, null, null]);
});

test('what arrived is read from the receipt\'s own USDC transfers to this wallet, and nothing else', () => {
  const TX = `0x${'ab'.repeat(32)}`;
  const log = (token, from, to, amount, more = {}) => ({ address: token, topics: [ERC20_TRANSFER_TOPIC, `0x${word(from)}`, `0x${word(to)}`], data: `0x${word(amount)}`, ...more });
  const receipt = (logs, more = {}) => ({ transactionHash: TX, status: '0x1', logs, ...more });
  const good = log(BASE_USDC_ADDRESS, LIFI_DIAMOND, WALLET, 216_582_901n);
  const noise = [log(IDRX_ADDRESS, WALLET, LIFI_DIAMOND, AMOUNT), log(BASE_USDC_ADDRESS, THIEF, LIFI_DIAMOND, 217_000_000n), log(THIEF, LIFI_DIAMOND, WALLET, 999_000_000n)];
  assert.equal(usdcArrived(receipt([...noise, good]), WALLET, TX), 216_582_901n);
  assert.equal(usdcArrived(receipt(noise), WALLET, TX), null, 'nothing reached the wallet');
  assert.equal(usdcArrived(receipt([good], { status: '0x0' }), WALLET, TX), null, 'failed');
  assert.equal(usdcArrived(receipt([good], { transactionHash: `0x${'cd'.repeat(32)}` }), WALLET, TX), null, 'another transaction');
  assert.equal(usdcArrived(receipt([{ ...good, removed: true }]), WALLET, TX), null);
  assert.equal(usdcArrived(receipt([log(BASE_USDC_ADDRESS, WALLET, WALLET, 5n)]), WALLET, TX), null, 'its own money moved to itself');
  assert.equal(usdcArrived(null, WALLET, TX), null);
});

// ─── The service ───────────────────────────────────────────────────────────

const T0 = new Date('2026-12-26T14:00:00.000Z');
const ON = { NODE_ENV: 'test', FUNDING_NEAR_INTENTS_ENABLED: 'true', FUNDING_NEAR_BASE_ENABLED: 'true', FUNDING_IDRX_ENABLED: 'true' };
const nearRoute = (body = TOKENS) => ({ quote: async () => ({}), status: async () => null, tokens: async () => body });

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

/** Li.Fi as a model: the live answer, re-addressed to whoever asked. */
function liFi(change = () => {}, init = { status: 200 }) {
  const asked = [];
  const fetcher = async (url, options) => {
    asked.push({ url: new URL(url), options });
    const wallet = new URL(url).searchParams.get('fromAddress');
    const body = JSON.parse(JSON.stringify(LIVE).replaceAll(WALLET.slice(2), wallet.slice(2)));
    change(body);
    return new Response(JSON.stringify(body), init);
  };
  return { fetcher, asked };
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

/** Runs with the lane checks forgotten before and after, and the server's own log kept instead of printed. */
async function quietly(run) {
  const { info, warn } = console;
  const said = [];
  Object.assign(console, { info: (...a) => said.push(a.join(' ')), warn: (...a) => said.push(a.join(' ')) });
  resetLaneChecks();
  try {
    await run(said);
  } finally {
    Object.assign(console, { info, warn });
    resetLaneChecks();
  }
}

test('IDRX is off unless its own switch and the Base lane are on, on mainnet', async () => {
  assert.equal(idrxSwitchedOn({}), false);
  assert.equal(idrxSwitchedOn({ FUNDING_IDRX_ENABLED: 'yes' }), false);
  for (const key of ['FUNDING_IDRX_ENABLED', 'FUNDING_NEAR_BASE_ENABLED', 'BASE_RPC_URL', 'BASE_CONFIRMATIONS', 'LIFI_API_KEY']) assert.ok(ENV_KEYS.includes(key), key);
  await quietly(async () => {
    assert.equal(await idrxOpen({ env: ON, network: 'mainnet', nearRoute: nearRoute() }), true);
    resetLaneChecks();
    for (const key of ['FUNDING_IDRX_ENABLED', 'FUNDING_NEAR_BASE_ENABLED', 'FUNDING_NEAR_INTENTS_ENABLED']) assert.equal(await idrxOpen({ env: { ...ON, [key]: 'false' }, network: 'mainnet', nearRoute: nearRoute() }), false, key);
    assert.equal(await idrxOpen({ env: ON, network: 'testnet', nearRoute: nearRoute() }), false);
    assert.equal(await idrxOpen({ env: ON, network: 'mainnet', nearRoute: null }), false);
    // The route's list does not confirm Base: the USDC could not be brought in, so IDRX is not offered.
    resetLaneChecks();
    assert.equal(await idrxOpen({ env: ON, network: 'mainnet', nearRoute: nearRoute([]) }), false);
  });
  // Add funds is told, and a price is refused before Li.Fi is asked.
  await quietly(async () => {
    const on = await world();
    assert.deepEqual((await fundingOptions(on.deps)).channels.idrx, { enabled: true });
    const off = await world({ env: { ...ON, FUNDING_IDRX_ENABLED: undefined } });
    assert.deepEqual((await fundingOptions(off.deps)).channels.idrx, { enabled: false });
    const li = liFi();
    const refused = await quoteIdrxSwap(off.deps, { amount: '4,000,000', from: off.wallet.address }, li.fetcher);
    assert.deepEqual([refused.ok, refused.status, refused.code, li.asked.length], [false, 404, 'idrx_off', 0]);
  });
});

test('a proven wallet gets a price for exactly its amount, good for 60 seconds, and the swap it would send itself', async () => {
  await quietly(async () => {
    const { deps, wallet } = await world();
    const li = liFi();
    const got = await quoteIdrxSwap(deps, { amount: '4,000,000', from: wallet.address }, li.fetcher);
    assert.equal(got.ok, true, JSON.stringify(got));
    const q = got.quote;
    assert.deepEqual([q.wallet, q.amountIn, q.estimatedOutMinor, q.minOutMinor, q.feeIn, q.valueLostBps, q.gasLimit], [wallet.address, '400000000', '216582901', '215499986', '1000000', 33, '1110418']);
    assert.equal(new Date(q.expiresAt).getTime() - T0.getTime(), IDRX_QUOTE_TTL_MS);
    assert.equal(IDRX_QUOTE_TTL_MS, 60_000);
    assert.equal(swapCallProblem(q.swap, { wallet: wallet.address, amountIn: AMOUNT, minOut: BigInt(q.minOutMinor) }), null);
    // One request, to Li.Fi, for this wallet on both sides.
    assert.equal(li.asked.length, 1);
    assert.deepEqual([li.asked[0].url.host, li.asked[0].url.searchParams.get('fromAddress'), li.asked[0].url.searchParams.get('toAddress')], ['li.quest', wallet.address, wallet.address]);
    assert.equal(li.asked[0].options.redirect, 'error');
    assert.ok(li.asked[0].options.signal instanceof AbortSignal);
    assert.equal('x-lifi-api-key' in li.asked[0].options.headers, false, 'no key set, none sent');
  });
});

test('a bad amount, a bad address, an unproven wallet and another business\'s wallet are refused before Li.Fi is asked', async () => {
  await quietly(async () => {
    const { deps, wallet } = await world();
    const li = liFi();
    const ask = (input, d = deps) => quoteIdrxSwap(d, input, li.fetcher);
    for (const amount of ['0', '4.000.000', '', null, 4000000]) assert.equal((await ask({ amount, from: wallet.address })).code, 'bad_amount', String(amount));
    for (const from of ['', null, 'TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW', `0x${'0'.repeat(40)}`]) assert.equal((await ask({ amount: '10', from })).code, 'bad_wallet', String(from));
    const stranger = await ask({ amount: '4,000,000', from: THIEF });
    assert.deepEqual([stranger.status, stranger.code], [409, 'wallet_not_proven']);
    assert.match(stranger.error, /Funding sources/);
    assert.equal((await ask({ amount: '4,000,000', from: wallet.address }, { ...deps, orgId: 'other' })).code, 'wallet_not_proven');
    const unproven = await world({ proven: false });
    assert.equal((await ask({ amount: '4,000,000', from: unproven.wallet.address }, unproven.deps)).code, 'wallet_not_proven');
    assert.equal(li.asked.length, 0);
  });
});

test('a hostile or broken answer never reaches the browser, and says why in words a person can act on', async () => {
  await quietly(async (said) => {
    const { deps, wallet } = await world();
    const ask = (li) => quoteIdrxSwap(deps, { amount: '4,000,000', from: wallet.address }, li.fetcher);
    const cases = [
      [liFi((q) => { q.action.toAddress = THIEF; }), 502, 'answer_refused'],
      [liFi((q) => { q.estimate.approvalAddress = THIEF; }), 502, 'answer_refused'],
      [liFi((q) => { q.transactionRequest.to = THIEF; }), 502, 'answer_refused'],
      [liFi((q) => { q.transactionRequest.value = '0x1'; }), 502, 'answer_refused'],
      [liFi((q) => { q.action.toToken.address = THIEF; }), 502, 'answer_refused'],
      [liFi((q) => { q.action.fromAmount = '1'; }), 502, 'answer_refused'],
      [liFi(withWord(3, THIEF)), 502, 'answer_refused'],
      [liFi((q) => { q.estimate.toAmountUSD = '150'; }), 409, 'thin_market'],
      [liFi((q) => { delete q.estimate.fromAmountUSD; }), 409, 'no_price'],
      [liFi(() => {}, { status: 404 }), 409, 'no_market'],
      [liFi(() => {}, { status: 429 }), 503, 'price_busy'],
      [liFi(() => {}, { status: 500 }), 503, 'price_unavailable'],
      [{ fetcher: async () => { throw new TypeError('fetch failed'); } }, 503, 'price_unreachable'],
      [{ fetcher: async () => new Response('<html>', { status: 200 }) }, 502, 'answer_refused'],
      [{ fetcher: async () => new Response(`"${'x'.repeat(1_000_001)}"`, { status: 200 }) }, 502, 'answer_refused'],
    ];
    for (const [li, status, code] of cases) {
      const got = await ask(li);
      assert.deepEqual([got.ok, got.status, got.code, 'quote' in got], [false, status, code, false]);
      assert.match(got.error, /[Tt]ry (again|a smaller)/);
      assert.doesNotMatch(got.error, /0x|undefined|[–—]/);
    }
    assert.ok(said.some((s) => /Li\.Fi price for IDRX was refused/.test(s)));
    assert.equal(said.some((s) => s.toLowerCase().includes(wallet.address)), false, 'no address in the log');
  });
});

test('the Li.Fi key goes to Li.Fi in a header and nowhere else', async () => {
  await quietly(async (said) => {
    const { deps, wallet } = await world({ env: { ...ON, LIFI_API_KEY: ' test-key-only ' } });
    const li = liFi();
    const got = await quoteIdrxSwap(deps, { amount: '4,000,000', from: wallet.address }, li.fetcher);
    assert.equal(li.asked[0].options.headers['x-lifi-api-key'], 'test-key-only');
    assert.doesNotMatch(li.asked[0].url.href, /test-key-only/);
    assert.doesNotMatch(JSON.stringify(got), /test-key-only/);
    const bad = await quoteIdrxSwap(deps, { amount: '4,000,000', from: wallet.address }, liFi((q) => { q.action.toAddress = THIEF; }).fetcher);
    assert.doesNotMatch(JSON.stringify([bad, said]), /test-key-only/);
  });
  // Nothing in the browser's code names the key.
  for (const file of ['components/wallet/IdrxSwap.tsx', 'components/wallet/NearTopUp.tsx', 'lib/funding/idrx-swap.ts']) {
    assert.doesNotMatch(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), /LIFI_API_KEY|x-lifi-api-key/, file);
  }
});

test('the route asks for the same access, limit and verification as a funding quote, in the same order', () => {
  const source = fs.readFileSync(new URL('../app/api/wallet/funding/idrx/route.ts', import.meta.url), 'utf8');
  const order = ['fundingRoute(request)', "requireFundsAccess(f.route, 'add_funds'", 'limitFunding(f)', "requireFundingChannel(f, 'swap')", 'quoteIdrxSwap(f.deps'].map((s) => source.indexOf(s, source.indexOf('export async function POST')));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), String(order));
  assert.doesNotMatch(source, /export async function GET/);
});
