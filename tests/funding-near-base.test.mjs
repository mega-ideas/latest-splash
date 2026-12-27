/**
 * Base (chain id 8453) in the NEAR Intents top-up lane: USDC, ETH and WETH
 * (lib/funding/near-origins.ts, lib/funding/route-tokens.ts,
 * lib/server/funding-near.ts, lib/server/funding-near-origin.ts). The token
 * list is the route's own answer on 2026-12-26, trimmed. Nodes are models that
 * answer JSON-RPC, keys are throwaway: nothing reaches a network, nothing is
 * sent.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';

import { migratedDb } from './helpers/store-db.mjs';
import { kytProviderFromEnv } from '../lib/compliance/kyt.ts';
import { SUI_CCTP_MAINNET } from '../lib/funding/cctp-sui-mint.ts';
import { EVM_BURN_CHAINS } from '../lib/funding/cctp-evm-burn.ts';
import { isOriginAddress } from '../lib/funding/near-intents.ts';
import { CHECKED_LANES, EVM_CHAIN_ID, EVM_ORIGIN_CHAINS, LANE_FLAG, ONE_CLICK_ASSETS, ONE_CLICK_ORIGINS, evmConfirmations, evmRpcUrl, isEvmOriginChain, laneSwitchedOn, oneClickOriginOf, originContract, originReadable } from '../lib/funding/near-origins.ts';
import { readReceivingAddresses } from '../lib/funding/receiving-account.ts';
import { checkLaneTokenList } from '../lib/funding/route-tokens.ts';
import { confirmedLanes, nearOrigins, resetLaneChecks } from '../lib/server/funding-near.ts';
import { ERC20_TRANSFER_TOPIC, originReaderFromEnv, settleHeldNearDeposit } from '../lib/server/funding-near-origin.ts';
import * as store from '../lib/server/wallet-funding-store.ts';
import { addFundingSource, listWalletDeposits, recheckDeposit, recordDeposit, verifyWalletSource, walletSourceChallenge } from '../lib/server/wallet-funding.ts';

const TOKENS = JSON.parse(fs.readFileSync(new URL('./fixtures/one-click-tokens-base.json', import.meta.url), 'utf8'));
const NEAR_ON = { FUNDING_NEAR_INTENTS_ENABLED: 'true' };
const BASE_ON = { ...NEAR_ON, FUNDING_NEAR_BASE_ENABLED: 'true' };
const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const WETH = '0x4200000000000000000000000000000000000006';
const DEPOSIT = '0x1111111111111111111111111111111111111111';
const PAYER = '0x2222222222222222222222222222222222222222';
const TX = `0x${'ab'.repeat(32)}`;
const word = (address) => `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}`;
const transfer = (contract, from, to, amount) => ({ address: contract, topics: [ERC20_TRANSFER_TOPIC, word(from), word(to)], data: `0x${amount.toString(16).padStart(64, '0')}`, removed: false });

/** A model Base node: one payment of 250 USDC in block 0x100. */
function node({ chainId = '0x2105', finalized = '0x200', latest = '0x200', receipt = {}, tx = {} } = {}) {
  const asked = [];
  const fetcher = async (url, init) => {
    const { method } = JSON.parse(init.body);
    asked.push([String(url), method]);
    const result = {
      eth_chainId: chainId,
      eth_getTransactionReceipt: { transactionHash: TX, status: '0x1', blockNumber: '0x100', logs: [transfer(BASE_USDC, PAYER, DEPOSIT, 250_000_000n)], ...receipt },
      eth_getBlockByNumber: { number: finalized },
      eth_blockNumber: latest,
      eth_getTransactionByHash: { hash: TX, from: PAYER, to: DEPOSIT, value: '0xde0b6b3a7640000', ...tx },
    }[method] ?? null;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200 });
  };
  return { fetcher, asked };
}
const read = (n, origin = 'BASE_USDC', env = {}) => originReaderFromEnv(env, n.fetcher)({ origin, depositAddress: DEPOSIT, txIds: [TX] });

/** Quiet while a lane check says it is on or off. */
async function quietly(run) {
  const { info, warn } = console;
  Object.assign(console, { info: () => {}, warn: () => {} });
  resetLaneChecks();
  try {
    return await run();
  } finally {
    Object.assign(console, { info, warn });
    resetLaneChecks();
  }
}
const route = (body) => ({ quote: async () => ({}), status: async () => null, tokens: async () => body });

test('Base takes USDC as a stablecoin and ETH and WETH as coins whose price moves, by the route\'s own ids', () => {
  assert.deepEqual(ONE_CLICK_ORIGINS.filter((o) => o.chain === 'BASE').map((o) => [o.id, o.token, o.label, o.decimals, o.kind, ONE_CLICK_ASSETS[o.id].assetId, originContract(o.id)]), [
    ['BASE_USDC', 'USDC', 'USDC on Base', 6, 'stable', 'nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near', BASE_USDC],
    ['BASE_ETH', 'ETH', 'ETH on Base', 18, 'volatile', 'nep141:base.omft.near', null],
    ['BASE_WETH', 'WETH', 'WETH on Base', 18, 'volatile', 'nep141:base-0x4200000000000000000000000000000000000006.omft.near', WETH],
  ]);
  assert.equal(oneClickOriginOf('base', 'usdc').id, 'BASE_USDC');
  // IDRX is on no chain of this route: it is changed to USDC first (lib/funding/idrx-swap.ts).
  assert.equal(oneClickOriginOf('BASE', 'IDRX'), null);
  assert.equal(EVM_ORIGIN_CHAINS.includes('BASE') && isEvmOriginChain('BASE'), true);
  assert.equal(EVM_CHAIN_ID.BASE, 8453);
  // The same USDC and the same chain as the Circle lane, which stays a lane of its own.
  assert.deepEqual([EVM_BURN_CHAINS.BASE.chainId, EVM_BURN_CHAINS.BASE.usdc.toLowerCase()], [8453, BASE_USDC]);
  assert.equal(isOriginAddress('BASE_USDC', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'), true);
  assert.equal(isOriginAddress('BASE_USDC', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD'), false, 'a failed checksum');
  // Said before anybody sends: how long Base takes.
  for (const o of ONE_CLICK_ORIGINS.filter((x) => x.chain === 'BASE')) assert.match(o.note, /about 20 minutes to make a payment final, and the money is held until then/);
});

test('Base is off until its own switch and the route\'s are on and the token list confirms all three coins', async () => {
  assert.equal(LANE_FLAG.BASE, 'FUNDING_NEAR_BASE_ENABLED');
  assert.equal(CHECKED_LANES.includes('BASE'), true);
  assert.equal(laneSwitchedOn('BASE', {}), false);
  assert.equal(laneSwitchedOn('BASE', NEAR_ON), false);
  assert.equal(laneSwitchedOn('BASE', { FUNDING_NEAR_BASE_ENABLED: 'true' }), false);
  // Circle's lane from Base is another switch: it does not open this one.
  assert.equal(laneSwitchedOn('BASE', { ...NEAR_ON, FUNDING_CCTP_BASE_ENABLED: 'true' }), false);
  assert.equal(originReadable('BASE_USDC', BASE_ON), false, 'not checked yet');
  assert.equal(nearOrigins(BASE_ON).some((o) => o.chain === 'BASE'), false);
  await quietly(async () => {
    const on = await confirmedLanes(route(TOKENS), BASE_ON, 0);
    assert.deepEqual([...on], ['BASE'], 'BNB Chain and Ethereum have their own switches, still off');
    assert.deepEqual(nearOrigins(BASE_ON, on).filter((o) => o.chain === 'BASE').map((o) => o.id), ['BASE_USDC', 'BASE_ETH', 'BASE_WETH']);
  });
  // One coin missing from the list, or the list unread: the whole lane stays off.
  for (const body of [TOKENS.filter((t) => t.symbol !== 'WETH'), null, 'nonsense']) {
    await quietly(async () => assert.equal((await confirmedLanes(route(body), BASE_ON, 0)).size, 0));
  }
});

test('the token list must give each Base coin its chain, decimals and contract', () => {
  assert.deepEqual(checkLaneTokenList('BASE', TOKENS), { ok: true, assetIds: ['BASE_USDC', 'BASE_ETH', 'BASE_WETH'].map((id) => ONE_CLICK_ASSETS[id].assetId) });
  const patched = (id, patch) => TOKENS.map((t) => (t.assetId === ONE_CLICK_ASSETS[id].assetId ? { ...t, ...patch } : t));
  for (const [id, patch] of [
    ['BASE_USDC', { decimals: 18 }],
    ['BASE_USDC', { contractAddress: '0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca' }],
    ['BASE_USDC', { blockchain: 'eth' }],
    ['BASE_USDC', { symbol: 'USDbC' }],
    ['BASE_ETH', { contractAddress: PAYER }],
    ['BASE_WETH', { decimals: 8 }],
  ]) assert.equal(checkLaneTokenList('BASE', patched(id, patch)).ok, false, `${id} ${JSON.stringify(patch)}`);
});

test('who paid USDC is read from a Base node: chain id 8453, finalized, and 20 blocks deep', async () => {
  assert.equal(evmRpcUrl('BASE', {}), 'https://mainnet.base.org');
  assert.equal(evmRpcUrl('BASE', { BASE_RPC_URL: 'https://rpc.example.test/' }), 'https://rpc.example.test');
  assert.equal(evmRpcUrl('BASE', { BASE_RPC_URL: 'http://plain.example' }), 'https://mainnet.base.org');
  assert.deepEqual([evmConfirmations('BASE', {}), evmConfirmations('BASE', { BASE_CONFIRMATIONS: '40' })], [20, 40]);
  const ok = node({ latest: '0x113' });
  assert.deepEqual(await read(ok), { state: 'confirmed', chain: 'BASE', address: PAYER, amountIn: 250_000_000n, txIds: [TX], transfers: [{ txId: TX, logIndex: 0 }] });
  assert.equal(ok.asked[0][0], 'https://mainnet.base.org');
  assert.match((await read(node({ finalized: '0xff' }))).reason, /Base transaction is not final yet/);
  assert.match((await read(node({ latest: '0x112' }))).reason, /not 20 blocks deep yet/);
  const ethereum = await read(node({ chainId: '0x1' }));
  assert.deepEqual([ethereum.state, /for another chain/.test(ethereum.reason)], ['pending', true]);
  assert.equal((await read(node({ receipt: { status: '0x0' } }))).state, 'unconfirmed');
});

test('only Base\'s own USDC to this top-up\'s own address, from one wallet, names a payer', async () => {
  const logs = (...list) => node({ receipt: { logs: list } });
  // A look-alike coin, the bridged USDbC, or a payment to someone else.
  assert.equal((await read(logs(transfer('0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca', PAYER, DEPOSIT, 250_000_000n)))).state, 'unconfirmed');
  assert.equal((await read(logs(transfer(BASE_USDC, PAYER, PAYER, 250_000_000n)))).state, 'unconfirmed');
  // Two wallets paid in one transaction: nobody is named.
  assert.equal((await read(logs(transfer(BASE_USDC, PAYER, DEPOSIT, 1n), transfer(BASE_USDC, WETH, DEPOSIT, 1n)))).state, 'unconfirmed');
  // WETH and native ETH.
  const weth = await read(logs(transfer(WETH, PAYER, DEPOSIT, 5n)), 'BASE_WETH');
  assert.deepEqual([weth.state, weth.amountIn], ['confirmed', 5n]);
  const eth = await read(node({ receipt: { logs: [] } }), 'BASE_ETH');
  assert.deepEqual([eth.state, eth.chain, eth.address, eth.amountIn], ['confirmed', 'BASE', PAYER, 10n ** 18n]);
  assert.equal((await read(node({ receipt: { logs: [] }, tx: { to: PAYER } }), 'BASE_ETH')).state, 'unconfirmed');
});

test('the receiving account shows a Base address only while the lane is on', () => {
  const list = [{ blockchain: 'base', address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' }];
  assert.deepEqual(readReceivingAddresses(list, ['BASE']), [{ chain: 'BASE', chainLabel: 'Base', address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', coins: ['USDC', 'ETH', 'WETH'] }]);
  assert.deepEqual(readReceivingAddresses(list, ['TRON', 'ARBITRUM']), []);
});

// ─── A delivery paid from Base ─────────────────────────────────────────────

const WALLET = `0x${'a'.repeat(64)}`;
const SOLVER = `0x${'b'.repeat(64)}`;
const DIGEST = 'E'.repeat(44);
const T0 = new Date('2026-12-26T14:00:00.000Z');
const USDC = SUI_CCTP_MAINNET.usdcType;
const hex = (bytes) => Buffer.from(bytes).toString('hex');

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

/** A top-up of 250 USDC on Base, delivered as 249.5 USDC on Sui. */
async function world(payer) {
  const { db } = await migratedDb();
  const paid = { receipt: { logs: [transfer(BASE_USDC, payer, DEPOSIT, 250_000_000n)] } };
  let n = node({ ...paid, finalized: '0xff' });
  const deps = {
    db, orgId: 'acme', env: { NODE_ENV: 'test' }, now: () => T0, network: 'mainnet', readWallet: async () => WALLET,
    readTransaction: async (digest) => (digest === DIGEST ? { digest, success: true, sender: SOLVER, timestampMs: T0.getTime(), balanceChanges: [{ address: WALLET, coinType: USDC, amount: '249500000' }, { address: SOLVER, coinType: USDC, amount: '-249500000' }], events: [] } : null),
    kyt: kytProviderFromEnv({ NODE_ENV: 'test' }, { now: () => T0 }),
    companyName: async () => 'Acme Trading Sdn. Bhd.', coinTypes: { USDC }, splashAddresses: [], signedPartners: new Set(),
    nearRoute: {
      quote: async () => assert.fail('no quote is asked here'),
      status: async () => ({ status: 'SUCCESS', updatedAt: T0.toISOString(), swapDetails: { originChainTxHashes: [{ hash: TX }], destinationChainTxHashes: [{ hash: DIGEST }], amountOut: '249500000' } }),
    },
    originReader: (input) => originReaderFromEnv({}, n.fetcher)(input), alert: async () => {},
  };
  const { row } = await store.insertIntent(db, {
    id: 'fi_1', orgId: 'acme', clientKey: 'k1', channel: 'swap', provider: 'near_intents', asset: 'USDC', amountMinor: 250_000_000n, walletAddress: WALLET, status: 'awaiting_funds', purpose: 'top_up', createdBy: 'u', expiresAt: new Date(T0.getTime() + 3_600_000),
    quote: { arrivesMinMinor: '248750000', detail: { route: 'near_intents', origin: 'BASE_USDC', refundTo: payer, slippageBps: 50 } },
    instructions: { deposit: { address: DEPOSIT, deadline: T0.toISOString(), minOutMinor: '248750000', estimatedOutMinor: '249500000', refundFeeIn: null, signature: 's', timestamp: 't', correlationId: 'c' } },
  });
  return { deps, intentId: row.id, finalize: () => { n = node(paid); } };
}

test('USDC paid from Base: held until Base makes it final and the wallet is proven, then cleared as that wallet\'s', async () => {
  const payer = evmWallet();
  const w = await world(payer.address);
  await recordDeposit(w.deps, { digest: DIGEST, intentId: w.intentId });
  const first = async () => (await listWalletDeposits(w.deps))[0];
  let deposit = await first();
  assert.deepEqual([deposit.status, deposit.holdReasons.includes('origin_unconfirmed')], ['held', true]);
  // Final, but nobody has proven the wallet: still held.
  w.finalize();
  await settleHeldNearDeposit(w.deps, deposit.id, recordDeposit);
  deposit = await first();
  assert.deepEqual([deposit.status, deposit.originChain, deposit.holdReasons], ['held', 'BASE', ['source_unknown']]);
  // One proven EVM wallet is the same wallet on Base.
  const added = await addFundingSource(w.deps, 'u', { kind: 'wallet', chain: 'EVM', address: payer.address });
  const challenge = await walletSourceChallenge(w.deps, added.source.id);
  assert.equal((await verifyWalletSource(w.deps, { userId: 'u', sourceId: added.source.id, challengeId: challenge.challenge.id, signature: payer.sign(challenge.challenge.message) })).ok, true);
  await recheckDeposit(w.deps, deposit.id);
  deposit = await first();
  assert.deepEqual([deposit.status, deposit.originChain, deposit.originAddress], ['cleared', 'BASE', payer.address]);
});
