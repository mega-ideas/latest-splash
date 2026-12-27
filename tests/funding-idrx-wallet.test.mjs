/**
 * The steps the business's own wallet takes to change IDRX to USDC on Base
 * (lib/funding/idrx-wallet.ts), against a model wallet: what it is asked, in
 * what order, and every way it can stop. After a stop nothing more is sent.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { NO_WALLET_WORDS, walletErrorWords } from '../lib/funding/evm-wallet.ts';
import { BASE_USDC_ADDRESS, IDRX_ADDRESS, LIFI_DIAMOND, approvedAmount } from '../lib/funding/idrx-swap.ts';
import { followIdrxSwap, runIdrxSwap } from '../lib/funding/idrx-wallet.ts';
import { ERC20_TRANSFER_TOPIC } from '../lib/server/funding-near-origin.ts';

const LIVE = JSON.parse(fs.readFileSync(new URL('./fixtures/lifi-idrx-quote.json', import.meta.url), 'utf8'));
const WALLET = '0x2222222222222222222222222222222222222222';
const OTHER = '0x3333333333333333333333333333333333333333';
const AMOUNT = 400_000_000n;
const T0 = Date.parse('2026-12-26T14:00:00.000Z');
const APPROVE_TX = `0x${'a1'.repeat(32)}`;
const SWAP_TX = `0x${'b2'.repeat(32)}`;
const pad = (v) => `0x${(typeof v === 'bigint' ? v.toString(16) : v.slice(2)).padStart(64, '0')}`;
const fail = (code) => Object.assign(new Error('raw wallet text'), { code });

const quote = (over = {}) => ({
  wallet: WALLET, amountIn: String(AMOUNT), estimatedOutMinor: '216582901', minOutMinor: '215499986', feeIn: '1000000', valueLostBps: 33, slippageBps: 50, gasLimit: '1110418',
  expiresAt: new Date(T0 + 60_000).toISOString(), swap: { chainId: 8453, to: LIFI_DIAMOND, data: LIVE.transactionRequest.data, value: '0x0' }, ...over,
});

/** A wallet as a model. `on` replaces the answer to one method. */
function wallet({ accounts = [WALLET], chain = '0x2105', idrx = AMOUNT, allowance = 0n, ether = 10n ** 16n, gasPrice = 10n ** 7n, approveStatus = '0x1', approvedAs = AMOUNT, on = {} } = {}) {
  const sent = [];
  const asked = [];
  let allowed = allowance;
  const answers = {
    eth_requestAccounts: () => accounts,
    wallet_switchEthereumChain: () => null,
    eth_chainId: () => chain,
    eth_call: ([call]) => (call.to !== IDRX_ADDRESS ? '0x' : call.data.startsWith('0x70a08231') ? pad(idrx) : pad(allowed)),
    eth_getBalance: () => `0x${ether.toString(16)}`,
    eth_gasPrice: () => `0x${gasPrice.toString(16)}`,
    eth_sendTransaction: ([tx]) => {
      sent.push(tx);
      if (tx.to === IDRX_ADDRESS) {
        if (approveStatus === '0x1') allowed = approvedAs;
        return APPROVE_TX;
      }
      return SWAP_TX;
    },
    eth_getTransactionReceipt: ([hash]) => ({ transactionHash: hash, status: hash === APPROVE_TX ? approveStatus : '0x1', logs: [] }),
  };
  return { sent, asked, request: async ({ method, params = [] }) => { asked.push(method); return (on[method] ?? answers[method])(params, answers[method]); } };
}

async function run(eth, over = {}) {
  const steps = [];
  let clock = T0;
  const result = await runIdrxSwap(eth, {
    wallet: WALLET, quote: quote(), requote: async () => ({ ok: true, quote: quote({ expiresAt: new Date(T0 + 600_000).toISOString() }) }),
    onStep: (s) => steps.push(s), now: () => clock, sleep: async (ms) => { clock += ms; }, ...over,
  });
  return { result, steps };
}
const stopped = (got, code, pattern, eth, sends = 0) => {
  assert.deepEqual([got.result.state, got.result.code], ['stopped', code], JSON.stringify(got.result));
  assert.match(got.result.message, pattern);
  assert.doesNotMatch(got.result.message, /[–—]|raw wallet text|undefined/);
  assert.equal(eth.sent.length, sends, 'transactions asked for');
};

test('two requests: the exact allowance, then the swap to Li.Fi, both from the proven wallet with no ETH attached', async () => {
  const eth = wallet();
  const { result, steps } = await run(eth);
  assert.equal(result.state, 'sent');
  assert.equal(result.hash, SWAP_TX);
  assert.deepEqual(steps, ['connecting', 'reading', 'allowing', 'sending']);
  assert.equal(eth.sent.length, 2);
  const [allow, swap] = eth.sent;
  assert.deepEqual([allow.from, allow.to, allow.value, approvedAmount(allow.data)], [WALLET, IDRX_ADDRESS, '0x0', AMOUNT]);
  assert.deepEqual([swap.from, swap.to, swap.value, swap.data], [WALLET, LIFI_DIAMOND, '0x0', LIVE.transactionRequest.data]);
});

test('an allowance that is already there is not asked for again', async () => {
  const eth = wallet({ allowance: AMOUNT });
  const { result, steps } = await run(eth);
  assert.equal(result.state, 'sent');
  assert.deepEqual(steps, ['connecting', 'reading', 'sending']);
  assert.deepEqual(eth.sent.map((t) => t.to), [LIFI_DIAMOND]);
});

test('wrong wallet, wrong network, too little IDRX, no ETH, an unreadable node: stopped before anything is signed', async () => {
  let eth = wallet({ accounts: [OTHER] });
  stopped(await run(eth), 'wrong_wallet', /open on 0x3333…3333, not on 0x2222…2222/, eth);
  eth = wallet({ accounts: [] });
  stopped(await run(eth), 'rejected', /declined/, eth);
  eth = wallet({ chain: '0x1' });
  stopped(await run(eth), 'wrong_network', /not on Base/, eth);
  eth = wallet({ on: { wallet_switchEthereumChain: () => { throw fail(4902); } } });
  stopped(await run(eth), 'wrong_network', /does not have this network/, eth);
  eth = wallet({ idrx: 100_050n });
  stopped(await run(eth), 'not_enough_idrx', /holds 1,000\.50 IDRX on Base, less than the 4,000,000\.00 IDRX/, eth);
  eth = wallet({ ether: 0n });
  stopped(await run(eth), 'no_gas', /network fee in ETH, and this wallet holds 0\.000000 ETH/, eth);
  // 1,170,418 gas at 0.01 gwei is 0.0000117 ETH: a wallet with less is told how much it can take.
  eth = wallet({ ether: 10n ** 12n });
  stopped(await run(eth), 'no_gas', /can take up to 0\.000012 ETH/, eth);
  // No gas price from the node: an empty wallet is still stopped, a funded one goes on.
  eth = wallet({ on: { eth_gasPrice: () => { throw fail(-32000); } } });
  assert.equal((await run(eth)).result.state, 'sent');
  for (const method of ['eth_call', 'eth_getBalance']) {
    eth = wallet({ on: { [method]: () => { throw fail(-32000); } } });
    stopped(await run(eth), 'unreadable', /could not read its balance/, eth);
  }
});

test('declining either request stops it, and says nothing was sent', async () => {
  let eth = wallet({ on: { eth_requestAccounts: () => { throw fail(4001); } } });
  stopped(await run(eth), 'rejected', /declined it in your wallet\. Nothing was sent/, eth);
  eth = wallet({ on: { eth_sendTransaction: () => { throw fail(4001); } } });
  stopped(await run(eth), 'rejected', /Nothing was sent/, eth);
  eth = wallet({ allowance: AMOUNT, on: { eth_sendTransaction: () => { throw fail(4001); } } });
  stopped(await run(eth), 'rejected', /Nothing was sent/, eth);
  eth = wallet({ on: { eth_requestAccounts: () => { throw fail(-32002); } } });
  stopped(await run(eth), 'wallet_error', /already waiting/, eth);
});

test('a wallet that breaks after it was asked to send the swap is never told "nothing was sent"', async () => {
  for (const send of [() => { throw fail(-32603); }, () => null, () => '0x1']) {
    const eth = wallet({ allowance: AMOUNT, on: { eth_sendTransaction: send } });
    const got = await run(eth);
    stopped(got, 'wallet_error', /Look at its activity before you try again/, eth);
    assert.doesNotMatch(got.result.message, /Nothing was sent/);
  }
});

test('an allowance that failed, was lowered in the wallet, or was never seen: the swap is not asked for', async () => {
  let eth = wallet({ approveStatus: '0x0' });
  stopped(await run(eth), 'allow_failed', /did not go through/, eth, 1);
  eth = wallet({ approvedAs: AMOUNT - 1n });
  stopped(await run(eth), 'allow_low', /did not allow the full 4,000,000\.00 IDRX/, eth, 1);
  eth = wallet({ on: { eth_getTransactionReceipt: () => null } });
  stopped(await run(eth), 'allow_unseen', /not in a block yet/, eth, 1);
});

test('a price that lapsed in the wallet is asked again: the same or better goes on, a lower one is shown first', async () => {
  const late = { quote: quote({ expiresAt: new Date(T0 + 1_000).toISOString() }) };
  let eth = wallet({ allowance: AMOUNT });
  let asked = 0;
  let got = await run(eth, { ...late, requote: async () => { asked += 1; return { ok: true, quote: quote() }; } });
  assert.deepEqual([got.result.state, asked, eth.sent.length], ['sent', 1, 1]);
  assert.deepEqual(got.steps, ['connecting', 'reading', 'pricing', 'sending']);

  eth = wallet({ allowance: AMOUNT });
  const lower = quote({ minOutMinor: '215499985' });
  got = await run(eth, { ...late, requote: async () => ({ ok: true, quote: lower }) });
  assert.deepEqual([got.result.state, got.result.quote, eth.sent.length], ['price_changed', lower, 0]);

  eth = wallet({ allowance: AMOUNT });
  stopped(await run(eth, { ...late, requote: async () => ({ ok: false, message: 'No price right now.' }) }), 'no_price', /No price right now/, eth);
  // A price for another wallet or another amount is no price for this one.
  for (const other of [quote({ wallet: OTHER }), quote({ amountIn: '400000001' })]) {
    eth = wallet({ allowance: AMOUNT });
    stopped(await run(eth, { ...late, requote: async () => ({ ok: true, quote: other }) }), 'no_price', /another change/, eth);
  }
});

test('the browser reads the swap itself: another target, receiver, amount or ETH attached is not sent', async () => {
  const data = LIVE.transactionRequest.data;
  const receiver = data.slice(0, 10 + 3 * 64) + OTHER.slice(2).padStart(64, '0') + data.slice(10 + 4 * 64);
  const swap = quote().swap;
  for (const bad of [{ ...swap, to: OTHER }, { ...swap, value: '0x1' }, { ...swap, chainId: 1 }, { ...swap, data: receiver }, { ...swap, data: '0x' }]) {
    const eth = wallet({ allowance: AMOUNT });
    stopped(await run(eth, { quote: quote({ swap: bad }) }), 'bad_call', /did not match the price/, eth);
  }
  const eth = wallet({ allowance: AMOUNT });
  stopped(await run(eth, { quote: quote({ minOutMinor: '215499987' }) }), 'bad_call', /did not match the price/, eth);
});

test('leaving the page, or changing network half way, asks the wallet for nothing more', async () => {
  let eth = wallet();
  stopped(await run(eth, { live: () => false }), 'left', /left the page/, eth);
  eth = wallet({ allowance: AMOUNT, on: { eth_chainId: () => (eth.asked.filter((m) => m === 'eth_chainId').length > 1 ? '0x1' : '0x2105') } });
  stopped(await run(eth), 'wrong_network', /not on Base/, eth);
});

test('the swap is followed to its receipt: arrived, failed, unread or not seen yet', async () => {
  const log = { address: BASE_USDC_ADDRESS, topics: [ERC20_TRANSFER_TOPIC, pad(LIFI_DIAMOND.toLowerCase()), pad(WALLET)], data: pad(216_582_901n) };
  const follow = (receipt) => followIdrxSwap(wallet({ on: { eth_getTransactionReceipt: receipt } }), { hash: SWAP_TX, wallet: WALLET, sleep: async () => {} });
  assert.deepEqual(await follow(() => ({ transactionHash: SWAP_TX, status: '0x1', logs: [log] })), { state: 'arrived', usdcMinor: 216_582_901n });
  assert.deepEqual(await follow(() => ({ transactionHash: SWAP_TX, status: '0x0', logs: [] })), { state: 'failed' });
  assert.deepEqual(await follow(() => ({ transactionHash: SWAP_TX, status: '0x1', logs: [] })), { state: 'unread' });
  assert.deepEqual(await follow(() => null), { state: 'unseen' });
  assert.deepEqual(await follow(() => { throw fail(-32000); }), { state: 'unseen' });
});

test('the wallet\'s own words never reach the page, and the page says what to do without a wallet', () => {
  for (const code of [4001, 4902, -32002, -32603, undefined]) assert.doesNotMatch(walletErrorWords(fail(code)), /raw wallet text/);
  assert.match(NO_WALLET_WORDS, /MetaMask/);
  const page = fs.readFileSync(new URL('../components/wallet/IdrxSwap.tsx', import.meta.url), 'utf8');
  assert.match(page, /NO_WALLET_WORDS/);
  // The page sends through runIdrxSwap only.
  assert.doesNotMatch(page, /eth_sendTransaction|\.request\(/);
});
