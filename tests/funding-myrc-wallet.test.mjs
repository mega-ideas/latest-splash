/**
 * The steps the business's own wallet takes to change MYRC to USDC on Arbitrum
 * (lib/funding/coin-wallet.ts with MYRC), against a model wallet. The steps are
 * IDRX's (tests/funding-idrx-wallet.test.mjs); this is that they are taken on
 * Arbitrum, with MYRC's 18 decimals and in MYRC's words.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { EVM_BURN_CHAINS } from '../lib/funding/cctp-evm-burn.ts';
import { LIFI_DIAMOND, approvedAmount } from '../lib/funding/coin-swap.ts';
import { followCoinSwap, runCoinSwap } from '../lib/funding/coin-wallet.ts';
import { MYRC } from '../lib/funding/myrc-swap.ts';
import { ERC20_TRANSFER_TOPIC } from '../lib/server/funding-near-origin.ts';

const LIVE = JSON.parse(fs.readFileSync(new URL('./fixtures/lifi-myrc-quote.json', import.meta.url), 'utf8'));
const WALLET = '0x2222222222222222222222222222222222222222';
const OTHER = '0x3333333333333333333333333333333333333333';
const AMOUNT = 1_000n * 10n ** 18n;
const T0 = Date.parse('2026-12-27T09:00:00.000Z');
const APPROVE_TX = `0x${'a1'.repeat(32)}`;
const SWAP_TX = `0x${'b2'.repeat(32)}`;
const pad = (v) => `0x${(typeof v === 'bigint' ? v.toString(16) : v.slice(2)).padStart(64, '0')}`;
const fail = (code) => Object.assign(new Error('raw wallet text'), { code });

const quote = (over = {}) => ({
  wallet: WALLET, amountIn: String(AMOUNT), estimatedOutMinor: '236039771', minOutMinor: '234859572', feeIn: '2500000000000000000', valueLostBps: 36, slippageBps: 50, gasLimit: '3257053',
  expiresAt: new Date(T0 + 60_000).toISOString(), swap: { chainId: 42161, to: LIFI_DIAMOND, data: LIVE.transactionRequest.data, value: '0x0' }, ...over,
});

/** A wallet that starts on Base and moves only when it is asked to. `on` replaces the answer to one method. */
function wallet({ chain = '0x2105', myrc = AMOUNT, allowance = 0n, ether = 10n ** 16n, approveStatus = '0x1', approvedAs = AMOUNT, on = {} } = {}) {
  const sent = [];
  const switched = [];
  let at = chain;
  let allowed = allowance;
  const answers = {
    eth_requestAccounts: () => [WALLET],
    wallet_switchEthereumChain: ([{ chainId }]) => { switched.push(chainId); at = chainId; return null; },
    eth_chainId: () => at,
    // Only MYRC on Arbitrum has a balance to read.
    eth_call: ([call]) => (call.to !== MYRC.address || at !== '0xa4b1' ? '0x' : call.data.startsWith('0x70a08231') ? pad(myrc) : pad(allowed)),
    eth_getBalance: () => `0x${ether.toString(16)}`,
    eth_gasPrice: () => '0x1312d00',
    eth_sendTransaction: ([tx]) => {
      sent.push({ ...tx, at });
      if (tx.to === MYRC.address) {
        if (approveStatus === '0x1') allowed = approvedAs;
        return APPROVE_TX;
      }
      return SWAP_TX;
    },
    eth_getTransactionReceipt: ([hash]) => ({ transactionHash: hash, status: hash === APPROVE_TX ? approveStatus : '0x1', logs: [] }),
  };
  return { sent, switched, request: async ({ method, params = [] }) => (on[method] ?? answers[method])(params) };
}

async function run(eth, over = {}) {
  let clock = T0;
  return runCoinSwap(MYRC, eth, { wallet: WALLET, quote: quote(), requote: async () => ({ ok: true, quote: quote() }), onStep: () => {}, now: () => clock, sleep: async (ms) => { clock += ms; }, ...over });
}
const stopped = (result, code, pattern, eth, sends = 0) => {
  assert.deepEqual([result.state, result.code], ['stopped', code], JSON.stringify(result));
  assert.match(result.message, pattern);
  assert.doesNotMatch(result.message, /[–—]|raw wallet text|undefined|IDRX|\bBase\b/);
  assert.equal(eth.sent.length, sends, 'transactions asked for');
};

test('the wallet is moved to Arbitrum, not Base, and allows exactly the MYRC before it swaps', async () => {
  const eth = wallet();
  const result = await run(eth);
  assert.deepEqual([result.state, result.hash], ['sent', SWAP_TX]);
  assert.deepEqual(eth.switched, ['0xa4b1']);
  const [allow, swap] = eth.sent;
  assert.equal(eth.sent.length, 2);
  assert.deepEqual([allow.at, allow.from, allow.to, allow.value, approvedAmount(allow.data)], ['0xa4b1', WALLET, MYRC.address, '0x0', AMOUNT]);
  assert.deepEqual([swap.at, swap.from, swap.to, swap.value, swap.data], ['0xa4b1', WALLET, LIFI_DIAMOND, '0x0', LIVE.transactionRequest.data]);
});

test('a wallet that stays on Base, or goes back to it half way, is asked for nothing', async () => {
  let eth = wallet({ on: { wallet_switchEthereumChain: () => null } });
  stopped(await run(eth), 'wrong_network', /^Your wallet is not on Arbitrum\. Switch it to Arbitrum, then try again\. Nothing was sent\.$/, eth);
  let reads = 0;
  eth = wallet({ allowance: AMOUNT, on: { eth_chainId: () => { reads += 1; return reads > 1 ? '0x2105' : '0xa4b1'; } } });
  stopped(await run(eth), 'wrong_network', /not on Arbitrum/, eth);
});

test('too little MYRC, no ETH and an unreadable node are said in MYRC\'s own words, before anything is signed', async () => {
  let eth = wallet({ myrc: 250n * 10n ** 18n + 5n * 10n ** 17n });
  stopped(await run(eth), 'not_enough_myrc', /^This wallet holds 250\.50 MYRC on Arbitrum, less than the 1,000\.00 MYRC you want to change\. Enter a smaller amount\.$/, eth);
  // One unit short of the amount is not shown as the whole amount.
  eth = wallet({ myrc: AMOUNT - 1n });
  stopped(await run(eth), 'not_enough_myrc', /holds 999\.99 MYRC/, eth);
  eth = wallet({ ether: 0n });
  stopped(await run(eth), 'no_gas', /^Arbitrum charges its network fee in ETH, .*a little ETH on Arbitrum/, eth);
  eth = wallet({ on: { eth_call: () => { throw fail(-32000); } } });
  stopped(await run(eth), 'unreadable', /balance on Arbitrum/, eth);
});

test('an allowance that failed, was lowered or was never seen, and a wallet that breaks while sending, say where the MYRC is', async () => {
  let eth = wallet({ approveStatus: '0x0' });
  stopped(await run(eth), 'allow_failed', /did not go through on Arbitrum\. Your MYRC has not moved/, eth, 1);
  eth = wallet({ approvedAs: AMOUNT - 1n });
  stopped(await run(eth), 'allow_low', /did not allow the full 1,000\.00 MYRC\. Your MYRC has not moved/, eth, 1);
  eth = wallet({ on: { eth_getTransactionReceipt: () => null } });
  stopped(await run(eth), 'allow_unseen', /Your MYRC has not moved/, eth, 1);
  eth = wallet({ allowance: AMOUNT, on: { eth_sendTransaction: () => { throw fail(-32603); } } });
  stopped(await run(eth), 'wallet_error', /your MYRC is already USDC in the same wallet/, eth);
});

test('a swap for another chain, target, receiver or amount, or with ETH attached, is not sent', async () => {
  const { swap } = quote();
  const receiver = swap.data.slice(0, 10 + 3 * 64) + OTHER.slice(2).padStart(64, '0') + swap.data.slice(10 + 4 * 64);
  for (const bad of [{ ...swap, chainId: 8453 }, { ...swap, to: OTHER }, { ...swap, value: '0x1' }, { ...swap, data: receiver }, { ...swap, data: '0x' }]) {
    const eth = wallet({ allowance: AMOUNT });
    stopped(await run(eth, { quote: quote({ swap: bad }) }), 'bad_call', /did not match the price/, eth);
  }
  const eth = wallet({ allowance: AMOUNT });
  stopped(await run(eth, { quote: quote({ minOutMinor: '234859573' }) }), 'bad_call', /did not match the price/, eth);
});

test('what arrived is read as Arbitrum\'s USDC, and Base\'s is not counted', async () => {
  const log = (address) => ({ address, topics: [ERC20_TRANSFER_TOPIC, pad(LIFI_DIAMOND.toLowerCase()), pad(WALLET)], data: pad(236_039_771n) });
  const follow = (receipt) => followCoinSwap(MYRC, wallet({ on: { eth_getTransactionReceipt: () => receipt } }), { hash: SWAP_TX, wallet: WALLET, sleep: async () => {} });
  const good = { transactionHash: SWAP_TX, status: '0x1' };
  assert.deepEqual(await follow({ ...good, logs: [log(EVM_BURN_CHAINS.ARBITRUM.usdc)] }), { state: 'arrived', usdcMinor: 236_039_771n });
  assert.deepEqual(await follow({ ...good, logs: [log(EVM_BURN_CHAINS.BASE.usdc)] }), { state: 'unread' });
  assert.deepEqual(await follow({ ...good, status: '0x0', logs: [] }), { state: 'failed' });
  assert.deepEqual(await follow(null), { state: 'unseen' });
});
