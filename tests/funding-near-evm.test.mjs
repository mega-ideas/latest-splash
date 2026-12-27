/**
 * Arbitrum and Robinhood Chain in the NEAR Intents top-up lane
 * (lib/funding/near-origins.ts, near-intents.ts, receiving-account.ts,
 * lib/server/funding-near-origin.ts). Stablecoins only: USDC and USDT0 on
 * Arbitrum, USDG on Robinhood Chain (USDe is off, Sky 20 Dec 2026); coins
 * whose price moves are in funding-near-volatile.test.mjs. The EVM node is a model that
 * answers JSON-RPC; nothing reaches a network, no quote is asked of the live
 * route, and nothing is sent anywhere.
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
import { fundingChannelAccess } from '../lib/funding/access.ts';
import { SUI_CCTP_MAINNET } from '../lib/funding/cctp-sui-mint.ts';
import { buildOneClickQuoteRequest, isEvmAddress, isOriginAddress, OneClickError, oneClickOriginOf, parseOneClickQuote } from '../lib/funding/near-intents.ts';
import { EVM_CHAIN_ID, ONE_CLICK_ASSETS, ONE_CLICK_ORIGINS, evmConfirmations, evmRpcUrl, originReadable } from '../lib/funding/near-origins.ts';
import { buildReceivingMoveQuoteRequest, readReceivingAddresses } from '../lib/funding/receiving-account.ts';
import { TRY_CIRCLE_CHAINS, TRY_MORE_COINS, TRY_NETWORKS } from '../lib/landing/try-it.ts';
import { takenSuiHeldStables } from '../lib/funding/sui-stablecoins.ts';
import { openNearDeposit, nearOrigins, routeCostMinor } from '../lib/server/funding-near.ts';
import { ERC20_TRANSFER_TOPIC, originReaderFromEnv } from '../lib/server/funding-near-origin.ts';
import { parseRate } from '../lib/money.ts';
import { addFundingSource, createFundingIntent, listWalletDeposits, quoteFunding, recordDeposit, verifyWalletSource, walletSourceChallenge } from '../lib/server/wallet-funding.ts';

const WALLET = `0x${'a'.repeat(64)}`;
const NOW = new Date('2026-12-20T10:00:00.000Z');
// EIP-55's own published example, and the same address with one letter's case changed.
const CHECKSUMMED = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const BAD_CHECKSUM = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD';
const DEPOSIT = '0x1111111111111111111111111111111111111111';
const PAYER = '0x2222222222222222222222222222222222222222';
const TX = `0x${'ab'.repeat(32)}`;
const hex = (bytes) => Buffer.from(bytes).toString('hex');

test('the lane takes Arbitrum USDC and USDT0 and Robinhood Chain USDG as stablecoins, and USDe nowhere', () => {
  assert.deepEqual(ONE_CLICK_ORIGINS.filter((o) => o.kind === 'stable').map((o) => `${o.token}@${o.chain}`), ['USDT@TRON', 'USDC@SOLANA', 'USDT@SOLANA', 'USDC@ARBITRUM', 'USDT@ARBITRUM', 'USDG@ROBINHOOD', 'USDT@BSC', 'USDC@BSC', 'USDC@BASE']);
  assert.equal('HOOD_USDE' in ONE_CLICK_ASSETS, false);
  assert.equal(ONE_CLICK_ORIGINS.some((o) => /usde/i.test(o.token)), false);
  assert.equal(oneClickOriginOf('arbitrum', 'usdc'), 'ARB_USDC');
  assert.equal(oneClickOriginOf('ARBITRUM', 'USDT'), 'ARB_USDT0', 'USDT0 is picked as USDT');
  assert.equal(oneClickOriginOf('ROBINHOOD', 'USDG'), 'HOOD_USDG');
  assert.equal(oneClickOriginOf('ROBINHOOD', 'usde'), null, 'USDe is off');
  // The route's ids, exactly as its token list gives them.
  assert.equal(ONE_CLICK_ASSETS.ARB_USDC.assetId, 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near');
  assert.equal(ONE_CLICK_ASSETS.ARB_USDT0.assetId, 'nep141:arb-0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9.omft.near');
  assert.equal(ONE_CLICK_ASSETS.HOOD_USDG.assetId, 'nep141:hood-0x5fc5360d0400a0fd4f2af552add042d716f1d168.omft.near');
  // BNB Chain's ids start nep141:bnb- (and end .omdep.near), though the route names the chain bsc.
  for (const o of ONE_CLICK_ORIGINS) assert.ok(ONE_CLICK_ASSETS[o.id].assetId.startsWith(`nep141:${{ TRON: 'tron', SOLANA: 'sol', ARBITRUM: 'arb', ROBINHOOD: 'hood', BSC: 'bnb', ETHEREUM: 'eth', BASE: 'base' }[o.chain]}`), o.id);
  // Refused: USDe, USDG where the route does not carry it, and chains not in the lane.
  for (const [chain, token] of [['ROBINHOOD', 'USDe'], ['ARBITRUM', 'USDE'], ['SOLANA', 'USDG'], ['ARBITRUM', 'USDG'], ['BASE', 'USDT'], ['BASE', 'IDRX'], ['OPTIMISM', 'USDC'], ['ROBINHOOD', 'USDC'], ['HOOD', 'USDG']]) {
    assert.equal(oneClickOriginOf(chain, token), null, `${token} on ${chain}`);
  }
});

test('an EVM address is 0x and 40 hex digits, with a good checksum when it carries one', () => {
  assert.equal(isEvmAddress(CHECKSUMMED), true);
  assert.equal(isEvmAddress(CHECKSUMMED.toLowerCase()), true);
  assert.equal(isEvmAddress(BAD_CHECKSUM), false);
  assert.equal(isEvmAddress(`0x${'0'.repeat(40)}`), false, 'the zero address');
  assert.equal(isEvmAddress(CHECKSUMMED.slice(0, 41)), false);
  assert.equal(isEvmAddress(`${CHECKSUMMED}00`), false);
  assert.equal(isEvmAddress('TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW'), false);
  assert.equal(isEvmAddress(WALLET), false, 'a Sui address is not an EVM one');
  assert.equal(isOriginAddress('ARB_USDC', CHECKSUMMED), true);
  assert.equal(isOriginAddress('HOOD_USDG', BAD_CHECKSUM), false);
  assert.equal(isOriginAddress('TRON_USDT', CHECKSUMMED), false);
});

test('a quote request from Arbitrum or Robinhood Chain: the route\'s asset, an EVM refund address, the same caps', () => {
  const base = { dry: true, amountIn: 1_000_000_000n, recipient: WALLET, refundTo: CHECKSUMMED, slippageBps: 50, deadline: new Date(NOW.getTime() + 30 * 60_000), now: NOW };
  for (const origin of ['ARB_USDC', 'ARB_USDT0', 'HOOD_USDG']) {
    const sent = buildOneClickQuoteRequest({ ...base, origin });
    assert.equal(sent.originAsset, ONE_CLICK_ASSETS[origin].assetId);
    assert.equal(sent.destinationAsset, ONE_CLICK_ASSETS.SUI_USDC.assetId);
    assert.equal(sent.refundType, 'ORIGIN_CHAIN');
    assert.equal(sent.recipientType, 'DESTINATION_CHAIN');
  }
  const refused = (patch) => assert.throws(() => buildOneClickQuoteRequest({ ...base, origin: 'ARB_USDC', ...patch }), (e) => e instanceof OneClickError && e.code === 'bad_request');
  refused({ refundTo: BAD_CHECKSUM });
  refused({ refundTo: 'TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW' });
  refused({ refundTo: `0x${'0'.repeat(40)}` });
  refused({ slippageBps: 301 });
  refused({ origin: 'HOOD_USDE' });
  assert.throws(() => buildOneClickQuoteRequest({ ...base, origin: 'ARB_USDC', refundTo: 'nope' }), /not a Arbitrum address|not an? Arbitrum address/);
  // A move out of the receiving account takes the same coins.
  const move = buildReceivingMoveQuoteRequest({ dry: true, origin: 'HOOD_WETH', amountIn: 10n ** 21n, recipient: WALLET, accountId: `0x${'b'.repeat(40)}`, slippageBps: 50, deadline: new Date(NOW.getTime() + 60_000), now: NOW });
  assert.equal(move.originAsset, ONE_CLICK_ASSETS.HOOD_WETH.assetId);
  assert.equal(move.amount, '1000000000000000000000');
});

test('a firm quote\'s deposit address on an EVM chain must be an EVM address', () => {
  const sent = buildOneClickQuoteRequest({ dry: false, origin: 'ARB_USDC', amountIn: 1_000_000_000n, recipient: WALLET, refundTo: CHECKSUMMED, slippageBps: 50, deadline: new Date(NOW.getTime() + 30 * 60_000), now: NOW });
  const answer = (depositAddress) => ({ quote: { amountIn: '1000000000', amountOut: '999000000', minAmountOut: '994000000', depositAddress, deadline: sent.deadline }, quoteRequest: sent, signature: 'ed25519:x', timestamp: NOW.toISOString(), correlationId: 'c-1' });
  assert.equal(parseOneClickQuote(answer(CHECKSUMMED), sent).depositAddress, CHECKSUMMED);
  for (const bad of [BAD_CHECKSUM, 'TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW', `0x${'0'.repeat(40)}`, '11111111111111111111111111111111']) {
    assert.throws(() => parseOneClickQuote(answer(bad), sent), (e) => e instanceof OneClickError && e.code === 'bad_answer', bad);
  }
});

test('the receiving account shows an Arbitrum and a Robinhood Chain address only when each is a good EVM address', () => {
  const list = [
    { blockchain: 'tron', address: 'TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW' },
    { blockchain: 'arb', address: CHECKSUMMED },
    { blockchain: 'hood', address: CHECKSUMMED.toLowerCase() },
    { blockchain: 'eth', address: CHECKSUMMED },
  ];
  const all = readReceivingAddresses(list);
  const arb = all.find((a) => a.chain === 'ARBITRUM');
  assert.deepEqual(arb, { chain: 'ARBITRUM', chainLabel: 'Arbitrum', address: CHECKSUMMED, coins: ['USDC', 'USDT', 'ETH', 'WETH', 'ARB', 'GMX', 'SWEAT'] });
  assert.deepEqual(all.find((a) => a.chain === 'ROBINHOOD').coins, ['USDG', 'ETH', 'WETH']);
  assert.deepEqual(all.find((a) => a.chain === 'TRON').coins, ['USDT', 'TRX']);
  assert.equal(all.some((a) => a.address === CHECKSUMMED && a.chain === undefined), false);
  // A bad checksum, a memo, or two answers for one chain: not shown.
  assert.equal(readReceivingAddresses([{ blockchain: 'arb', address: BAD_CHECKSUM }]).length, 0);
  assert.equal(readReceivingAddresses([{ blockchain: 'hood', address: CHECKSUMMED, memo: '7' }]).length, 0);
  assert.equal(readReceivingAddresses([{ blockchain: 'arb', address: CHECKSUMMED }, { blockchain: 'arb', address: PAYER }]).length, 0);
  // Only the chains this server reads.
  assert.deepEqual(readReceivingAddresses(list, ['TRON', 'ARBITRUM']).map((a) => a.chain), ['TRON', 'ARBITRUM']);
});

test('Arbitrum and Robinhood Chain each read their own public node by default; a set node replaces it', () => {
  assert.equal(originReadable('ARB_USDC', {}), true);
  assert.equal(evmRpcUrl('ROBINHOOD', {}), 'https://rpc.mainnet.chain.robinhood.com');
  assert.equal(evmRpcUrl('ARBITRUM', {}), 'https://arb1.arbitrum.io/rpc');
  assert.equal(originReadable('HOOD_USDG', {}), true);
  // A setting that is not https falls back to the public node, never to plain http.
  assert.equal(evmRpcUrl('ROBINHOOD', { ROBINHOOD_CHAIN_RPC_URL: 'http://not-https.example' }), 'https://rpc.mainnet.chain.robinhood.com');
  assert.equal(evmRpcUrl('ROBINHOOD', { ROBINHOOD_CHAIN_RPC_URL: 'https://rpc.example.test/' }), 'https://rpc.example.test');
  assert.deepEqual(nearOrigins({}).map((o) => o.id), ['TRON_USDT', 'SOL_USDC', 'SOL_USDT', 'TRON_TRX', 'SOL_SOL', 'ARB_USDC', 'ARB_USDT0', 'HOOD_USDG', 'ARB_ETH', 'ARB_WETH', 'ARB_ARB', 'ARB_GMX', 'ARB_SWEAT', 'HOOD_ETH', 'HOOD_WETH']);
  const set = nearOrigins({ ROBINHOOD_CHAIN_RPC_URL: 'https://rpc.example.test' });
  assert.deepEqual(set.filter((o) => o.chain === 'ROBINHOOD').map((o) => [o.id, o.decimals, o.kind]), [['HOOD_USDG', 6, 'stable'], ['HOOD_ETH', 18, 'volatile'], ['HOOD_WETH', 18, 'volatile']]);
  assert.match(set.find((o) => o.id === 'ARB_USDT0').note, /USDT0/);
});

test('the route\'s cost is counted in USDC\'s six decimals, for an 18-decimal coin too', () => {
  assert.equal(routeCostMinor(1_000_000_000n, 6, 997_000_000n), 3_000_000n);
  assert.equal(routeCostMinor(1_000n * 10n ** 18n, 18, 997_000_000n), 3_000_000n);
  assert.equal(routeCostMinor(1_000n * 10n ** 18n, 18, 1_001_000_000n), 0n);
});

// ─── The payer, read from an EVM node ──────────────────────────────────────

const word = (address) => `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}`;
function transferLog({ contract = ONE_CLICK_ASSETS.ARB_USDC.contract, from = PAYER, to = DEPOSIT, amount = 1_000_000_000n } = {}) {
  return { address: contract, topics: [ERC20_TRANSFER_TOPIC, word(from), word(to)], data: `0x${amount.toString(16).padStart(64, '0')}`, removed: false };
}
/** Arbitrum One answers chain id 42161 (0xa4b1); Robinhood Chain 4663 (0x1237), on its public node or the one a test sets. */
const chainIdAt = (url) => (/robinhood|rpc\.example\.test/.test(String(url)) ? '0x1237' : '0xa4b1');
/** Block 0x100; latest 0x113 is 20 blocks deep with the block itself. */
function evmNode({ receipt, finalized = '0x200', latest = '0x113', chainId }) {
  const asked = [];
  const fetcher = async (url, init) => {
    const body = JSON.parse(init.body);
    asked.push([String(url), body.method, body.params]);
    const result = { eth_chainId: chainId ?? chainIdAt(url), eth_getTransactionReceipt: receipt, eth_getBlockByNumber: { number: finalized }, eth_blockNumber: latest }[body.method] ?? null;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetcher, asked };
}
const receiptOf = (logs, patch = {}) => ({ transactionHash: TX, status: '0x1', blockNumber: '0x100', logs, ...patch });

test('the wallet that paid on Arbitrum is read from a finalised receipt, and anything short of one payer is not a confirmation', async () => {
  const read = (receipt, { origin = 'ARB_USDC', finalized, env = {}, txIds = [TX] } = {}) => {
    const node = evmNode({ receipt, finalized });
    return { node, reading: originReaderFromEnv(env, node.fetcher)({ origin, depositAddress: DEPOSIT, txIds }) };
  };
  const ok = read(receiptOf([transferLog()]));
  const confirmed = await ok.reading;
  assert.deepEqual(confirmed, { state: 'confirmed', chain: 'ARBITRUM', address: PAYER, amountIn: 1_000_000_000n, txIds: [TX], transfers: [{ txId: TX, logIndex: 0 }] });
  assert.equal(ok.node.asked[0][0], 'https://arb1.arbitrum.io/rpc');
  assert.deepEqual(ok.node.asked.map((a) => a[1]), ['eth_chainId', 'eth_getTransactionReceipt', 'eth_getBlockByNumber', 'eth_blockNumber']);
  assert.deepEqual(ok.node.asked[2][2], ['finalized', false]);
  // A deposit address written with a checksum is the same address.
  assert.equal((await originReaderFromEnv({}, evmNode({ receipt: receiptOf([transferLog({ to: CHECKSUMMED })]) }).fetcher)({ origin: 'ARB_USDC', depositAddress: CHECKSUMMED, txIds: [TX] })).state, 'confirmed');

  // Not final yet, not mined yet, a node that is down: ask again.
  assert.equal((await read(receiptOf([transferLog()]), { finalized: '0xff' }).reading).state, 'pending');
  assert.equal((await read(null).reading).state, 'pending');
  assert.equal((await originReaderFromEnv({}, async () => { throw new Error('down'); })({ origin: 'ARB_USDC', depositAddress: DEPOSIT, txIds: [TX] })).state, 'pending');
  // Failed, about another transaction, not a transaction hash, the wrong coin, another address, two payers, a mint: unconfirmed.
  assert.equal((await read(receiptOf([transferLog()], { status: '0x0' })).reading).state, 'unconfirmed');
  assert.equal((await read(receiptOf([transferLog()], { transactionHash: `0x${'cd'.repeat(32)}` })).reading).state, 'unconfirmed');
  assert.equal((await read(receiptOf([transferLog()]), { txIds: ['not-a-hash'] }).reading).state, 'unconfirmed');
  assert.equal((await read(receiptOf([transferLog({ contract: ONE_CLICK_ASSETS.ARB_USDT0.contract })])).reading).state, 'unconfirmed', 'USDT0 is not the USDC asked about');
  assert.equal((await read(receiptOf([transferLog({ to: PAYER })])).reading).state, 'unconfirmed');
  assert.equal((await read(receiptOf([transferLog(), transferLog({ from: CHECKSUMMED })])).reading).state, 'unconfirmed');
  assert.equal((await read(receiptOf([transferLog({ from: `0x${'0'.repeat(40)}` })])).reading).state, 'unconfirmed');
  assert.equal((await read(receiptOf([{ ...transferLog(), removed: true }])).reading).state, 'unconfirmed');
  // Two transfers from the one payer add up.
  assert.equal((await read(receiptOf([transferLog({ amount: 400n }), transferLog({ amount: 600n })])).reading).amountIn, 1_000n);
});

test('Robinhood Chain: read from its own node (the set one, else its public one), never from Arbitrum', async () => {
  const usdg = (env, receipt = receiptOf([transferLog({ contract: ONE_CLICK_ASSETS.HOOD_USDG.contract })])) => {
    const node = evmNode({ receipt });
    return { node, reading: originReaderFromEnv(env, node.fetcher)({ origin: 'HOOD_USDG', depositAddress: DEPOSIT, txIds: [TX] }) };
  };
  const none = usdg({});
  assert.equal((await none.reading).state, 'confirmed');
  assert.equal(none.node.asked[0][0], 'https://rpc.mainnet.chain.robinhood.com', 'the public Robinhood Chain node');
  const set = usdg({ ROBINHOOD_CHAIN_RPC_URL: 'https://rpc.example.test/' });
  const reading = await set.reading;
  assert.equal(reading.state, 'confirmed');
  assert.equal(reading.chain, 'ROBINHOOD');
  assert.equal(set.node.asked[0][0], 'https://rpc.example.test');
  // An 18-decimal coin is counted in its own units.
  const weth = evmNode({ receipt: receiptOf([transferLog({ contract: ONE_CLICK_ASSETS.HOOD_WETH.contract, amount: 5n * 10n ** 18n })]) });
  assert.equal((await originReaderFromEnv({ ROBINHOOD_CHAIN_RPC_URL: 'https://rpc.example.test' }, weth.fetcher)({ origin: 'HOOD_WETH', depositAddress: DEPOSIT, txIds: [TX] })).amountIn, 5n * 10n ** 18n);
});

test('Arbitrum and Robinhood Chain: the node must answer its own chain id, and the payment must be finalized and 20 blocks deep', async () => {
  assert.deepEqual([EVM_CHAIN_ID.ARBITRUM, EVM_CHAIN_ID.ROBINHOOD, EVM_CHAIN_ID.BSC], [42161, 4663, 56]);
  assert.deepEqual([evmConfirmations('ARBITRUM', {}), evmConfirmations('ROBINHOOD', {}), evmConfirmations('BSC', {})], [20, 20, 15]);
  const cases = [
    { chain: 'ARBITRUM', origin: 'ARB_USDC', contract: ONE_CLICK_ASSETS.ARB_USDC.contract, own: '0xa4b1', other: '0x1237', setting: 'ARBITRUM_CONFIRMATIONS' },
    { chain: 'ROBINHOOD', origin: 'HOOD_USDG', contract: ONE_CLICK_ASSETS.HOOD_USDG.contract, own: '0x1237', other: '0xa4b1', setting: 'ROBINHOOD_CHAIN_CONFIRMATIONS' },
  ];
  for (const c of cases) {
    const read = (opts, env = {}) => {
      const node = evmNode({ receipt: receiptOf([transferLog({ contract: c.contract })]), ...opts });
      return { node, reading: originReaderFromEnv(env, node.fetcher)({ origin: c.origin, depositAddress: DEPOSIT, txIds: [TX] }) };
    };
    // Its own chain id, finalized, and 20 blocks deep with the block itself (0x100 to 0x113): confirmed.
    assert.equal((await read({ chainId: c.own }).reading).state, 'confirmed', c.chain);
    // A node for another chain (Arbitrum's for Robinhood Chain, or the other way round): held, and no receipt is read.
    const wrong = read({ chainId: c.other });
    const held = await wrong.reading;
    assert.equal(held.state, 'pending', c.chain);
    assert.match(held.reason, /for another chain/, c.chain);
    assert.deepEqual(wrong.node.asked.map((a) => a[1]), ['eth_chainId'], c.chain);
    assert.equal((await read({ chainId: '0x38' }).reading).state, 'pending', `${c.chain}: a BNB Chain node is refused`);
    // One block short of 20: held, even though it is below the finalized block.
    const short = await read({ chainId: c.own, latest: '0x112' }).reading;
    assert.equal(short.state, 'pending', c.chain);
    assert.match(short.reason, /not 20 blocks deep yet/, c.chain);
    // Deep enough but not finalized: still held (the finalized check is kept as it was).
    assert.equal((await read({ chainId: c.own, finalized: '0xff', latest: '0x200' }).reading).state, 'pending', c.chain);
    // The count is the chain's own setting.
    assert.equal((await read({ chainId: c.own, latest: '0x104' }, { [c.setting]: '5' }).reading).state, 'confirmed', c.chain);
    assert.equal((await read({ chainId: c.own, latest: '0x103' }, { [c.setting]: '5' }).reading).state, 'pending', c.chain);
    for (const bad of ['0', '-3', '2.5', 'many', '1001']) assert.equal(evmConfirmations(c.chain, { [c.setting]: bad }), 20, `${c.chain} ${bad}`);
  }
});

// ─── The deposit decision, and the gates in front of it ────────────────────

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const DRY_TRON = fixture('one-click-dry-quote-tron-usdt');
const FIRM_TRON = fixture('one-click-firm-quote-tron-usdt');
const ROUTE_WALLET = normalizeSuiAddress(DRY_TRON.quoteRequest.recipient);
const USDC = normalizeStructTag(SUI_CCTP_MAINNET.usdcType);
const T0 = new Date(new Date(FIRM_TRON.quote.deadline).getTime() - 20 * 60 * 1000);
const DIGEST = '5'.repeat(44);
const SOLVER = normalizeSuiAddress('0x50');

function evmWallet() {
  const secret = secp256k1.utils.randomSecretKey();
  const address = `0x${hex(keccak_256(secp256k1.getPublicKey(secret, false).subarray(1)).subarray(12))}`;
  const sign = (text) => {
    const message = new TextEncoder().encode(text);
    const lead = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${message.length}`);
    const sig = secp256k1.sign(keccak_256(Buffer.concat([lead, message])), secret, { prehash: false, format: 'recovered' });
    return `0x${hex(sig.subarray(1))}${(27 + sig[0]).toString(16)}`;
  };
  return { address, sign };
}

/** Splash's copy of OFAC's list, as a model: `listed` addresses are on it. */
const ofacList = (listed) => ({ check: async (address) => ({ listed: listed.includes(address.toLowerCase()) ? { coin: 'ETH', entryUid: '9999', name: 'Listed Person' } : null, publishedOn: '2026-12-18', refreshedAt: T0 }) });

async function world({ listed = [] } = {}) {
  const { db } = await migratedDb();
  const route = {
    quote: async (request) => [DRY_TRON, FIRM_TRON].find((a) => a.quoteRequest.dry === request.dry),
    status: async () => ({ status: 'SUCCESS', updatedAt: T0.toISOString(), swapDetails: { originChainTxHashes: [], destinationChainTxHashes: [{ hash: DIGEST }], amountOut: '997887927' } }),
  };
  const deps = {
    db, orgId: 'acme', env: { NODE_ENV: 'test' }, now: () => T0, network: 'mainnet',
    readWallet: async () => ROUTE_WALLET,
    readTransaction: async (digest) => (digest === DIGEST ? { digest, success: true, sender: SOLVER, timestampMs: T0.getTime(), balanceChanges: [{ address: ROUTE_WALLET, coinType: USDC, amount: '997887927' }, { address: SOLVER, coinType: USDC, amount: '-997887927' }], events: [] } : null),
    // OFAC's list alone: what an unpaid production server screens with.
    kyt: kytProviderFromEnv({ NODE_ENV: 'production', OFAC_SANCTIONS_LIST_ENABLED: 'true' }, { now: () => T0, sanctionsList: ofacList(listed) }),
    companyName: async () => 'Acme Trading Sdn. Bhd.', coinTypes: { USDC }, splashAddresses: [], signedPartners: new Set(),
    bookReader: async () => ({ pair: 'USDT_USDC', bid: parseRate('0.9998'), ask: parseRate('1.0002'), mid: parseRate('1'), deviationBps: 0n, source: 'deepbook', asOf: T0.toISOString() }),
    nearRoute: route,
  };
  // The wallet unconverted money goes back to is one the business saved and proved first.
  await savedWallet(db, { chain: 'TRON', address: DRY_TRON.quoteRequest.refundTo });
  const ask = { channel: 'swap', route: 'near_intents', sourceChain: 'TRON', fromToken: 'USDT', amountIn: '1000000000', refundTo: DRY_TRON.quoteRequest.refundTo };
  const make = async (clientKey = 'k-evm-0001') => {
    const q = await quoteFunding(deps, ask);
    assert.equal(q.ok, true, JSON.stringify(q));
    return createFundingIntent(deps, { ...ask, acceptedArrivesMinMinor: q.quote.arrivesMinMinor, declaration: { sourceOfFunds: 'business_revenue', ownFunds: true }, userId: 'u', clientKey });
  };
  const prove = async (w) => {
    const added = await addFundingSource(deps, 'u', { kind: 'wallet', chain: 'EVM', address: w.address });
    assert.equal(added.ok, true, JSON.stringify(added));
    const challenge = await walletSourceChallenge(deps, added.source.id);
    const verified = await verifyWalletSource(deps, { userId: 'u', sourceId: added.source.id, challengeId: challenge.challenge.id, signature: w.sign(challenge.challenge.message) });
    assert.equal(verified.ok, true, JSON.stringify(verified));
  };
  return { deps, make, prove, near: { db, orgId: 'acme', network: 'mainnet', now: () => T0, route } };
}

async function deliveredFrom(w, chain, address) {
  const made = await w.make();
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.equal((await openNearDeposit(w.near, made.intent.id)).ok, true);
  const recorded = await recordDeposit(w.deps, { digest: DIGEST, intentId: made.intent.id, routeOrigin: { chain, address } });
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  const [deposit] = await listWalletDeposits(w.deps);
  return deposit;
}

test('paid on Arbitrum or Robinhood Chain from an EVM wallet the business has proven: it clears, screened by OFAC\'s list', async () => {
  for (const chain of ['ARBITRUM', 'ROBINHOOD']) {
    const w = await world();
    const payer = evmWallet();
    await w.prove(payer);
    const deposit = await deliveredFrom(w, chain, payer.address);
    assert.equal(deposit.status, 'cleared', chain);
    assert.deepEqual(deposit.holdReasons, []);
    assert.equal(deposit.originChain, chain);
    assert.equal(deposit.originAddress, payer.address);
  }
});

test('paid from an EVM wallet nobody has proven: held', async () => {
  const w = await world();
  const deposit = await deliveredFrom(w, 'ARBITRUM', evmWallet().address);
  assert.equal(deposit.status, 'held');
  assert.deepEqual(deposit.holdReasons, ['source_unknown']);
});

test('paid from an address on OFAC\'s list: blocked, even from a wallet the business proved', async () => {
  const payer = evmWallet();
  const w = await world({ listed: [payer.address] });
  const added = await addFundingSource(w.deps, 'u', { kind: 'wallet', chain: 'EVM', address: payer.address });
  assert.equal(added.ok, true);
  const deposit = await deliveredFrom(w, 'ROBINHOOD', payer.address);
  assert.equal(deposit.status, 'blocked');
});

test('a refund wallet on OFAC\'s list is refused before an address is made', async () => {
  const w = await world({ listed: [DRY_TRON.quoteRequest.refundTo.toLowerCase()] });
  const made = await w.make('k-evm-listed');
  assert.equal(made.ok, false);
  assert.equal(made.code, 'refund_address_blocked');
});

test('a coin or chain outside the lane is refused at the price; Robinhood Chain USDG reaches the route on its public node', async () => {
  const w = await world();
  const ask = { channel: 'swap', route: 'near_intents', amountIn: '1000000000', refundTo: CHECKSUMMED };
  for (const [sourceChain, fromToken] of [['ROBINHOOD', 'USDe'], ['ARBITRUM', 'DOGE'], ['SOLANA', 'USDG'], ['BASE', 'IDRX']]) {
    const q = await quoteFunding(w.deps, { ...ask, sourceChain, fromToken });
    assert.equal(q.ok, false, `${fromToken} on ${sourceChain}`);
    assert.equal(q.code, 'bad_request');
  }
  // USDC on Base is in the lane, and refused all the same while its own switch is off: the route is never asked.
  const base = await quoteFunding({ ...w.deps, nearRoute: { quote: async () => assert.fail('the route was asked'), status: async () => null } }, { ...ask, sourceChain: 'BASE', fromToken: 'USDC' });
  assert.equal(base.ok, false);
  assert.match(base.error, /not taken on this server/);
  // Memecoins are not taken: a payer swaps them to TRX or SOL first.
  for (const [sourceChain, fromToken] of [['ROBINHOOD', 'PONS'], ['ROBINHOOD', 'CASHCAT']]) {
    const q = await quoteFunding(w.deps, { ...ask, sourceChain, fromToken });
    assert.equal(q.code, 'bad_request', fromToken);
  }
  // With Robinhood Chain's own public node as the default, USDG there is no longer refused as unreadable.
  let hoodAsked = 0;
  const hoodRoute = { ...w.deps, nearRoute: { quote: async () => { hoodAsked += 1; return {}; }, status: async () => null } };
  const hood = await quoteFunding(hoodRoute, { ...ask, sourceChain: 'ROBINHOOD', fromToken: 'USDG' });
  assert.doesNotMatch(String(hood.error ?? ''), /not taken on this server/);
  assert.equal(hoodAsked, 1, 'the route is asked for a price');
  // A bad EVM refund address is refused before the route is asked.
  let asked = 0;
  const counted = { ...w.deps, nearRoute: { quote: async () => { asked += 1; return {}; }, status: async () => null } };
  const bad = await quoteFunding(counted, { ...ask, sourceChain: 'ARBITRUM', fromToken: 'USDC', refundTo: BAD_CHECKSUM });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'bad_request');
  assert.equal(asked, 0);
});

test('nothing is quoted before KYB is ACTIVE, and every top-up must carry its source-of-funds declaration', () => {
  // The NEAR lane, whatever the chain, is the `swap` channel: the KYB gate is per channel.
  for (const state of ['REGISTERED', 'SUBMITTED', 'IN_REVIEW', 'REJECTED', 'SUSPENDED']) {
    assert.equal(fundingChannelAccess(state, 'swap').allowed, false, state);
  }
  assert.equal(fundingChannelAccess('ACTIVE', 'swap').allowed, true);
  // The intents route refuses a top-up with no declaration before anything else runs, for every coin.
  const route = fs.readFileSync(new URL('../app/api/wallet/funding/intents/route.ts', import.meta.url), 'utf8');
  assert.match(route, /if \(input\.declaration === null \|\| input\.declaration === undefined\) return refusal\(400, [^)]*'declaration_required'\);\r?\n\s*const result = await createFundingIntent/);
  assert.match(route, /const locked = await requireFundingChannel\(f, input\.channel\);\r?\n\s*if \(locked\) return locked;/);
});

test('the landing offers exactly the coins and networks the lane takes', () => {
  assert.deepEqual(TRY_NETWORKS.USDC, ['Sui', 'Solana', 'Arbitrum', 'Ethereum', 'Base']);
  assert.deepEqual(TRY_NETWORKS.USDT, ['Tron', 'Solana', 'Arbitrum']);
  // USDG by NEAR Intents on Robinhood Chain only; the Sui-issued coins the wallet keeps, on Sui only (AUSD is paused, so not shown).
  assert.deepEqual(TRY_MORE_COINS.map((c) => [c.id, c.networks, c.kept]), [['USDG', ['Robinhood Chain'], false], ['suiUSDe', ['Sui'], true], ['FDUSD', ['Sui'], true], ['USDB', ['Sui'], true]]);
  const kept = new Set(takenSuiHeldStables().map((c) => `${c.symbol}@Sui`));
  const offered = new Set(ONE_CLICK_ORIGINS.map((o) => `${o.token}@${o.chainLabel}`));
  const circle = new Set(TRY_CIRCLE_CHAINS.map((c) => c.label));
  for (const [coin, nets] of Object.entries(TRY_NETWORKS)) {
    for (const n of nets) if (!(coin === 'USDC' && (n === 'Sui' || circle.has(n)))) assert.ok(offered.has(`${coin}@${n}`) || kept.has(`${coin}@${n}`), `${coin} on ${n}`);
  }
});
