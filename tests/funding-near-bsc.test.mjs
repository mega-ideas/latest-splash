/**
 * BNB Chain (BSC, chain id 56) in the NEAR Intents top-up lane: USDT and USDC
 * only, 18 decimals, read by the same EVM path as Arbitrum
 * (lib/funding/near-origins.ts, lib/funding/bsc.ts, lib/server/funding-near.ts,
 * lib/server/funding-near-origin.ts). The token list is the route's own answer
 * to GET /v0/tokens on 2026-12-22, trimmed to BNB Chain's dollar coins and one
 * Arbitrum coin (tests/fixtures/one-click-tokens-bsc.json). The EVM node is a
 * model that answers JSON-RPC; nothing reaches a network and nothing is sent.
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
import { SUI_CCTP_MAINNET } from '../lib/funding/cctp-sui-mint.ts';
import { BSC_CHAIN_ID, bscToUsdcMinor, checkBscTokenList, exactSixDecimals, formatBscAmount, parseBscAmount, usdcMinorToBsc } from '../lib/funding/bsc.ts';
import { buildOneClickQuoteRequest, isChainAddress, isOriginAddress, oneClickOriginOf } from '../lib/funding/near-intents.ts';
import { EVM_CHAIN_ID, ONE_CLICK_ASSETS, ONE_CLICK_ORIGINS, evmConfirmations, evmRpcUrl, laneSwitchedOn, originReadable } from '../lib/funding/near-origins.ts';
import { readReceivingAddresses } from '../lib/funding/receiving-account.ts';
import { TRY_NETWORKS } from '../lib/landing/try-it.ts';
import { confirmedLanes, nearOrigins, openNearDeposit, resetLaneChecks } from '../lib/server/funding-near.ts';
import { ERC20_TRANSFER_TOPIC, originReaderFromEnv } from '../lib/server/funding-near-origin.ts';
import { parseRate } from '../lib/money.ts';
import { addFundingSource, createFundingIntent, fundingOptions, getFundingIntent, listWalletDeposits, quoteFunding, recordDeposit, verifyWalletSource, walletSourceChallenge } from '../lib/server/wallet-funding.ts';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const TOKENS = fixture('one-click-tokens-bsc');
const ON = { FUNDING_NEAR_INTENTS_ENABLED: 'true', FUNDING_NEAR_BSC_ENABLED: 'true' };
const CONFIRMED = new Set(['BSC']);

const WALLET = `0x${'a'.repeat(64)}`;
const NOW = new Date('2026-12-22T10:00:00.000Z');
// EIP-55's own published example, and the same address with one letter's case changed.
const CHECKSUMMED = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const BAD_CHECKSUM = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD';
const DEPOSIT = '0x1111111111111111111111111111111111111111';
const PAYER = '0x2222222222222222222222222222222222222222';
const TX = `0x${'ab'.repeat(32)}`;
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const ONE = 10n ** 18n;

// ─── The coins ─────────────────────────────────────────────────────────────

test('BNB Chain takes USDT and USDC as stablecoins, and its own BNB, all with 18 decimals, by the route\'s nep141 ids', () => {
  const bsc = ONE_CLICK_ORIGINS.filter((o) => o.chain === 'BSC');
  assert.deepEqual(bsc.map((o) => [o.id, o.token, o.decimals, o.kind, o.chainLabel]), [['BSC_USDT', 'USDT', 18, 'stable', 'BNB Chain'], ['BSC_USDC', 'USDC', 18, 'stable', 'BNB Chain'], ['BSC_BNB', 'BNB', 18, 'volatile', 'BNB Chain']]);
  assert.equal(ONE_CLICK_ASSETS.BSC_BNB.assetId, 'nep141:bnb.omdep.near');
  assert.equal(ONE_CLICK_ASSETS.BSC_USDT.assetId, 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near');
  assert.equal(ONE_CLICK_ASSETS.BSC_USDC.assetId, 'nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near');
  assert.equal(ONE_CLICK_ASSETS.BSC_USDT.contract, '0x55d398326f99059ff775485246999027b3197955');
  assert.equal(ONE_CLICK_ASSETS.BSC_USDC.contract, '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d');
  // Never the DEPRECATED twins.
  assert.equal(Object.values(ONE_CLICK_ASSETS).some((a) => a.assetId.startsWith('nep245:')), false);
  assert.equal(oneClickOriginOf('bsc', 'usdt'), 'BSC_USDT');
  assert.equal(oneClickOriginOf('BSC', 'USDC'), 'BSC_USDC');
  for (const token of ['WBNB', 'nrUsdt', 'USDG']) assert.equal(oneClickOriginOf('BSC', token), null, token);
  assert.equal(BSC_CHAIN_ID, 56);
  assert.equal(EVM_CHAIN_ID.BSC, 56);
});

test('a BNB Chain address: all lower case is taken, mixed case must pass its EIP-55 checksum', () => {
  assert.equal(isChainAddress('BSC', CHECKSUMMED), true);
  assert.equal(isChainAddress('BSC', CHECKSUMMED.toLowerCase()), true);
  assert.equal(isChainAddress('BSC', BAD_CHECKSUM), false);
  assert.equal(isChainAddress('BSC', `0x${'0'.repeat(40)}`), false);
  assert.equal(isChainAddress('BSC', 'TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW'), false);
  assert.equal(isOriginAddress('BSC_USDT', CHECKSUMMED), true);
  assert.equal(isOriginAddress('BSC_USDC', BAD_CHECKSUM), false);
  const base = { dry: true, origin: 'BSC_USDT', amountIn: 1_000n * ONE, recipient: WALLET, refundTo: CHECKSUMMED, slippageBps: 50, deadline: new Date(NOW.getTime() + 30 * 60_000), now: NOW };
  const sent = buildOneClickQuoteRequest(base);
  assert.equal(sent.originAsset, ONE_CLICK_ASSETS.BSC_USDT.assetId);
  assert.equal(sent.amount, '1000000000000000000000');
  assert.throws(() => buildOneClickQuoteRequest({ ...base, refundTo: BAD_CHECKSUM }), /not a BNB Chain address/);
});

// ─── The token list check ──────────────────────────────────────────────────

test('the token list check passes on the route\'s own list and refuses any difference', () => {
  assert.deepEqual(checkBscTokenList(TOKENS), { ok: true, assetIds: [ONE_CLICK_ASSETS.BSC_USDT.assetId, ONE_CLICK_ASSETS.BSC_USDC.assetId] });
  const real = (symbol) => TOKENS.find((t) => t.assetId === ONE_CLICK_ASSETS[`BSC_${symbol}`].assetId);
  const swap = (symbol, patch) => TOKENS.map((t) => (t === real(symbol) ? { ...t, ...patch } : t));
  const refused = (list, pattern) => {
    const r = checkBscTokenList(list);
    assert.equal(r.ok, false);
    assert.match(r.reason, pattern);
  };
  refused(TOKENS.filter((t) => t !== real('USDT')), /USDT on BNB Chain .* is not on the route's token list/);
  // Only the DEPRECATED twin left (same contract, nep245 id): still refused.
  refused(TOKENS.filter((t) => t !== real('USDC')), /USDC on BNB Chain .* is not on the route's token list/);
  refused(swap('USDT', { symbol: 'USDT(DEPRECATED)' }), /marked DEPRECATED/);
  refused(swap('USDC', { decimals: 6 }), /6 decimals, not 18/);
  refused(swap('USDT', { contractAddress: '0x0000000000000000000000000000000000000001' }), /another token contract/);
  refused(swap('USDC', { blockchain: 'eth' }), /another chain than bsc/);
  refused(swap('USDT', { symbol: 'USDT0' }), /listed as USDT0/);
  refused([...TOKENS, real('USDT')], /more than once/);
  refused({ tokens: TOKENS }, /could not be read/);
  refused(null, /could not be read/);
  // A contract in mixed case is the same contract.
  assert.equal(checkBscTokenList(swap('USDT', { contractAddress: '0x55d398326F99059fF775485246999027B3197955' })).ok, true);
});

test('the lane stays off until both switches are on and the token list check has passed', async () => {
  // Switches.
  assert.equal(laneSwitchedOn('BSC', {}), false);
  assert.equal(laneSwitchedOn('BSC', { FUNDING_NEAR_BSC_ENABLED: 'true' }), false, 'NEAR Intents itself must be on');
  assert.equal(laneSwitchedOn('BSC', { FUNDING_NEAR_INTENTS_ENABLED: 'true' }), false);
  assert.equal(laneSwitchedOn('BSC', ON), true);
  assert.equal(laneSwitchedOn('ARBITRUM', {}), true, 'a chain with no switch of its own');
  assert.equal(originReadable('BSC_USDT', ON), false, 'not checked yet');
  assert.equal(originReadable('BSC_USDT', {}, CONFIRMED), false, 'switched off');
  assert.equal(originReadable('BSC_USDT', ON, CONFIRMED), true);
  assert.equal(nearOrigins({}).some((o) => o.chain === 'BSC'), false);
  assert.equal(nearOrigins(ON).some((o) => o.chain === 'BSC'), false);
  assert.deepEqual(nearOrigins(ON, CONFIRMED).filter((o) => o.chain === 'BSC').map((o) => [o.id, o.decimals]), [['BSC_USDT', 18], ['BSC_USDC', 18], ['BSC_BNB', 18]]);
  // Arbitrum is not changed by any of this.
  assert.equal(originReadable('ARB_USDC', {}), true);

  // The check: checked once while it passes, and the ids loaded are logged.
  resetLaneChecks();
  const logged = [];
  const info = console.info;
  console.info = (line) => logged.push(String(line));
  try {
    let asked = 0;
    const route = { quote: async () => ({}), status: async () => null, tokens: async () => { asked += 1; return TOKENS; } };
    assert.deepEqual([...(await confirmedLanes(route, ON, 0))], ['BSC']);
    assert.deepEqual([...(await confirmedLanes(route, ON, 1))], ['BSC']);
    assert.equal(asked, 1);
    assert.equal(logged.length, 1);
    assert.match(logged[0], /BSC lane on: route asset ids nep141:bnb-0x55d398326f99059ff775485246999027b3197955\.omdep\.near, nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d\.omdep\.near/);
  } finally {
    console.info = info;
  }

  // Switched off: never checked, never offered.
  resetLaneChecks();
  let asked = 0;
  const counting = { quote: async () => ({}), status: async () => null, tokens: async () => { asked += 1; return TOKENS; } };
  assert.equal((await confirmedLanes(counting, { FUNDING_NEAR_INTENTS_ENABLED: 'true' }, 0)).size, 0);
  assert.equal(asked, 0);
});

test('a token list that fails, cannot be read, or is not given keeps the lane off, and is tried again after five minutes', async () => {
  const warn = console.warn;
  const warned = [];
  console.warn = (line) => warned.push(String(line));
  try {
    for (const route of [
      null,
      { quote: async () => ({}), status: async () => null },
      { quote: async () => ({}), status: async () => null, tokens: async () => { throw new Error('down'); } },
      { quote: async () => ({}), status: async () => null, tokens: async () => TOKENS.filter((t) => !t.assetId.includes('0x55d398')) },
    ]) {
      resetLaneChecks();
      assert.equal((await confirmedLanes(route, ON, 0)).size, 0);
    }
    assert.equal(warned.length, 4);
    assert.ok(warned.every((w) => /BSC lane off/.test(w)));

    resetLaneChecks();
    let body = TOKENS.map((t) => (t.assetId === ONE_CLICK_ASSETS.BSC_USDC.assetId ? { ...t, decimals: 6 } : t));
    let asked = 0;
    const route = { quote: async () => ({}), status: async () => null, tokens: async () => { asked += 1; return body; } };
    assert.equal((await confirmedLanes(route, ON, 0)).size, 0);
    body = TOKENS;
    assert.equal((await confirmedLanes(route, ON, 60_000)).size, 0, 'a failed check stands for five minutes');
    assert.equal(asked, 1);
    assert.deepEqual([...(await confirmedLanes(route, ON, 5 * 60_000))], ['BSC']);
    assert.equal(asked, 2);
  } finally {
    console.warn = warn;
    resetLaneChecks();
  }
});

test('the receiving account shows a BNB Chain address only when the lane is offered on this server', () => {
  const list = [{ blockchain: 'arb', address: CHECKSUMMED }, { blockchain: 'bsc', address: CHECKSUMMED }];
  assert.deepEqual(readReceivingAddresses(list).find((a) => a.chain === 'BSC'), { chain: 'BSC', chainLabel: 'BNB Chain', address: CHECKSUMMED, coins: ['USDT', 'USDC', 'BNB'] });
  assert.equal(readReceivingAddresses([{ blockchain: 'bsc', address: BAD_CHECKSUM }]).length, 0);
  const readable = (confirmed) => [...new Set(ONE_CLICK_ORIGINS.filter((o) => originReadable(o.id, ON, confirmed)).map((o) => o.chain))];
  assert.deepEqual(readReceivingAddresses(list, readable(undefined)).map((a) => a.chain), ['ARBITRUM']);
  assert.deepEqual(readReceivingAddresses(list, readable(CONFIRMED)).map((a) => a.chain), ['ARBITRUM', 'BSC']);
  // The landing cannot see a server's switches: BNB Chain is not on it yet.
  assert.equal(Object.values(TRY_NETWORKS).flat().includes('BNB Chain'), false);
});

// ─── 18 decimals against USDC's 6 ──────────────────────────────────────────

test('BNB Chain USDT and USDC convert to USDC\'s 6 decimals exactly, and an amount that does not fit is refused', () => {
  const cases = [['0.000001', 10n ** 12n, 1n], ['1', ONE, 1_000_000n], ['5', 5n * ONE, 5_000_000n], ['2000', 2_000n * ONE, 2_000_000_000n], ['2000.000001', 2_000n * ONE + 10n ** 12n, 2_000_000_001n]];
  for (const [text, units, minor] of cases) {
    assert.equal(parseBscAmount(text), units, text);
    assert.equal(bscToUsdcMinor(units), minor, text);
    assert.equal(usdcMinorToBsc(minor), units, `${text} round trips`);
    assert.equal(formatBscAmount(units), text);
  }
  // Below one USDC minor unit: refused, never cut off.
  assert.equal(bscToUsdcMinor(parseBscAmount('2000.0000001')), null);
  assert.equal(bscToUsdcMinor(2_000n * ONE + 1n), null);
  assert.equal(bscToUsdcMinor(10n ** 12n - 1n), null);
  assert.equal(bscToUsdcMinor(-ONE), null);
  assert.equal(bscToUsdcMinor(0n), 0n);
  assert.equal(formatBscAmount(2_000n * ONE + 1n), '2000.000000000000000001');
  // The general rule it rests on: a coin with 6 or fewer decimals always fits.
  assert.equal(exactSixDecimals(1_234_567n, 6), 1_234_567n);
  assert.equal(exactSixDecimals(12n, 2), 120_000n);
  assert.equal(exactSixDecimals(1n, 1.5), null);
  for (const bad of ['', '1.', '.5', '-1', '1e3', '1.0000000000000000001', 'abc', 5]) assert.equal(parseBscAmount(bad), null, String(bad));
});

// ─── The payer, read from a BNB Chain node ─────────────────────────────────

const word = (address) => `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}`;
function transferLog({ contract = ONE_CLICK_ASSETS.BSC_USDT.contract, from = PAYER, to = DEPOSIT, amount = 1_000n * ONE } = {}) {
  return { address: contract, topics: [ERC20_TRANSFER_TOPIC, word(from), word(to)], data: `0x${amount.toString(16).padStart(64, '0')}`, removed: false };
}
function bscNode({ receipt, chainId = '0x38', finalized = '0x200', latest = '0x10e' }) {
  const asked = [];
  const fetcher = async (url, init) => {
    const body = JSON.parse(init.body);
    asked.push([String(url), body.method, body.params]);
    const result = { eth_chainId: chainId, eth_getTransactionReceipt: receipt, eth_getBlockByNumber: { number: finalized }, eth_blockNumber: latest }[body.method] ?? null;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetcher, asked };
}
const receiptOf = (logs, patch = {}) => ({ transactionHash: TX, status: '0x1', blockNumber: '0x100', logs, ...patch });

test('the wallet that paid on BNB Chain is read from its own node: chain id 56, finalized, and 15 blocks deep', async () => {
  const read = (node, { origin = 'BSC_USDT', env = {} } = {}) => originReaderFromEnv(env, node.fetcher)({ origin, depositAddress: DEPOSIT, txIds: [TX] });
  // Block 0x100, latest 0x10e: 15 blocks with the block itself.
  const ok = bscNode({ receipt: receiptOf([transferLog()]) });
  assert.deepEqual(await read(ok), { state: 'confirmed', chain: 'BSC', address: PAYER, amountIn: 1_000n * ONE, txIds: [TX], transfers: [{ txId: TX, logIndex: 0 }] });
  assert.equal(ok.asked[0][0], 'https://bsc-dataseed.bnbchain.org');
  assert.deepEqual(ok.asked.map((a) => a[1]), ['eth_chainId', 'eth_getTransactionReceipt', 'eth_getBlockByNumber', 'eth_blockNumber']);
  assert.deepEqual(ok.asked[2][2], ['finalized', false]);
  const usdc = bscNode({ receipt: receiptOf([transferLog({ contract: ONE_CLICK_ASSETS.BSC_USDC.contract, amount: 5n * ONE })]) });
  assert.equal((await read(usdc, { origin: 'BSC_USDC' })).amountIn, 5n * ONE);

  // One block short of 15, not finalized, a node for another chain, a node that is down: ask again.
  assert.equal((await read(bscNode({ receipt: receiptOf([transferLog()]), latest: '0x10d' }))).state, 'pending');
  assert.match((await read(bscNode({ receipt: receiptOf([transferLog()]), latest: '0x10d' }))).reason, /not 15 blocks deep yet/);
  assert.equal((await read(bscNode({ receipt: receiptOf([transferLog()]), finalized: '0xff' }))).state, 'pending');
  const ethereum = bscNode({ receipt: receiptOf([transferLog()]), chainId: '0x1' });
  const wrong = await read(ethereum);
  assert.equal(wrong.state, 'pending');
  assert.match(wrong.reason, /for another chain/);
  assert.deepEqual(ethereum.asked.map((a) => a[1]), ['eth_chainId'], 'no receipt is read from a node for another chain');
  assert.equal((await originReaderFromEnv({}, async () => { throw new Error('down'); })({ origin: 'BSC_USDT', depositAddress: DEPOSIT, txIds: [TX] })).state, 'pending');

  // The wrong coin (USDC for a USDT top-up), two payers, a failed transaction: unconfirmed.
  assert.equal((await read(bscNode({ receipt: receiptOf([transferLog({ contract: ONE_CLICK_ASSETS.BSC_USDC.contract })]) }))).state, 'unconfirmed');
  assert.equal((await read(bscNode({ receipt: receiptOf([transferLog(), transferLog({ from: CHECKSUMMED })]) }))).state, 'unconfirmed');
  assert.equal((await read(bscNode({ receipt: receiptOf([transferLog()], { status: '0x0' }) }))).state, 'unconfirmed');

  // The settings: a node of its own, and a deeper count; a count that is not a whole number from 1 to 1000 keeps 15.
  const set = bscNode({ receipt: receiptOf([transferLog()]), latest: '0x113' });
  assert.equal((await read(set, { env: { BSC_RPC_URL: 'https://bsc.example.test/', BSC_CONFIRMATIONS: '20' } })).state, 'confirmed');
  assert.equal(set.asked[0][0], 'https://bsc.example.test');
  assert.equal((await read(bscNode({ receipt: receiptOf([transferLog()]), latest: '0x112' }), { env: { BSC_CONFIRMATIONS: '20' } })).state, 'pending');
  assert.equal(evmRpcUrl('BSC', { BSC_RPC_URL: 'http://not-https.example' }), 'https://bsc-dataseed.bnbchain.org');
  assert.equal(evmConfirmations('BSC', {}), 15);
  for (const bad of ['0', '-3', '2.5', 'many', '1001']) assert.equal(evmConfirmations('BSC', { BSC_CONFIRMATIONS: bad }), 15, bad);
  assert.equal(evmConfirmations('ARBITRUM', { BSC_CONFIRMATIONS: '40' }), 20, 'Arbitrum has its own count (ARBITRUM_CONFIRMATIONS), not BNB Chain\'s');
});

// ─── The deposit decision, and the gates in front of it ────────────────────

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

const ofacList = (listed) => ({ check: async (address) => ({ listed: listed.includes(address.toLowerCase()) ? { coin: 'ETH', entryUid: '9999', name: 'Listed Person' } : null, publishedOn: '2026-12-18', refreshedAt: T0 }) });

/**
 * A top-up through the route, delivered on Sui by its solver. The quote is the
 * route's real signed Tron answer (a BNB Chain one cannot be made here); the
 * payer is then named on BNB Chain, as the origin reader does once it has read
 * the BNB Chain transaction.
 */
async function world({ listed = [], delivered = '997887927', env = {} } = {}) {
  const { db } = await migratedDb();
  const route = {
    quote: async (request) => [DRY_TRON, FIRM_TRON].find((a) => a.quoteRequest.dry === request.dry),
    status: async () => ({ status: 'SUCCESS', updatedAt: T0.toISOString(), swapDetails: { originChainTxHashes: [], destinationChainTxHashes: [{ hash: DIGEST }], amountOut: delivered } }),
    tokens: async () => TOKENS,
  };
  const deps = {
    db, orgId: 'acme', env: { NODE_ENV: 'test', ...env }, now: () => T0, network: 'mainnet',
    readWallet: async () => ROUTE_WALLET,
    readTransaction: async (digest) => (digest === DIGEST ? { digest, success: true, sender: SOLVER, timestampMs: T0.getTime(), balanceChanges: [{ address: ROUTE_WALLET, coinType: USDC, amount: delivered }, { address: SOLVER, coinType: USDC, amount: `-${delivered}` }], events: [] } : null),
    kyt: kytProviderFromEnv({ NODE_ENV: 'production', OFAC_SANCTIONS_LIST_ENABLED: 'true' }, { now: () => T0, sanctionsList: ofacList(listed) }),
    companyName: async () => 'Acme Trading Sdn. Bhd.', coinTypes: { USDC }, splashAddresses: [], signedPartners: new Set(),
    bookReader: async () => ({ pair: 'USDT_USDC', bid: parseRate('0.9998'), ask: parseRate('1.0002'), mid: parseRate('1'), deviationBps: 0n, source: 'deepbook', asOf: T0.toISOString() }),
    nearRoute: route,
  };
  // The wallet unconverted money goes back to is one the business saved and proved first.
  await savedWallet(db, { chain: 'TRON', address: DRY_TRON.quoteRequest.refundTo });
  const ask = { channel: 'swap', route: 'near_intents', sourceChain: 'TRON', fromToken: 'USDT', amountIn: '1000000000', refundTo: DRY_TRON.quoteRequest.refundTo };
  const make = async (clientKey = 'k-bsc-0001') => {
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

async function opened(w) {
  const made = await w.make();
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.equal((await openNearDeposit(w.near, made.intent.id)).ok, true);
  return made.intent.id;
}
const deliver = (w, intentId, address) => recordDeposit(w.deps, { digest: DIGEST, intentId, routeOrigin: { chain: 'BSC', address } });

test('paid on BNB Chain from an EVM wallet the business has proven: it clears, screened by OFAC\'s list', async () => {
  const w = await world();
  const payer = evmWallet();
  await w.prove(payer);
  const intentId = await opened(w);
  assert.equal((await deliver(w, intentId, payer.address)).ok, true);
  const [deposit] = await listWalletDeposits(w.deps);
  assert.equal(deposit.status, 'cleared');
  assert.deepEqual(deposit.holdReasons, []);
  assert.equal(deposit.originChain, 'BSC');
  assert.equal(deposit.originAddress, payer.address);
  assert.equal((await getFundingIntent(w.deps, intentId)).intent.status, 'arrived');
});

test('paid on BNB Chain from a wallet nobody has proven: held', async () => {
  const w = await world();
  const intentId = await opened(w);
  await deliver(w, intentId, evmWallet().address);
  const [deposit] = await listWalletDeposits(w.deps);
  assert.equal(deposit.status, 'held');
  assert.deepEqual(deposit.holdReasons, ['source_unknown']);
  assert.notEqual((await getFundingIntent(w.deps, intentId)).intent.status, 'arrived');
});

test('paid on BNB Chain from an address on OFAC\'s list: blocked, even from a wallet the business proved', async () => {
  const payer = evmWallet();
  const w = await world({ listed: [payer.address] });
  await w.prove(payer);
  const intentId = await opened(w);
  await deliver(w, intentId, payer.address);
  const [deposit] = await listWalletDeposits(w.deps);
  assert.equal(deposit.status, 'blocked');
  assert.equal(deposit.screening.verdict, 'BLOCK');
  assert.match(deposit.screening.reference, /^ofac-sdn:.*:BSC:/);
});

test('the same delivery recorded twice credits once', async () => {
  const w = await world();
  const payer = evmWallet();
  await w.prove(payer);
  const intentId = await opened(w);
  const first = await deliver(w, intentId, payer.address);
  const again = await deliver(w, intentId, payer.address);
  assert.equal(first.ok, true);
  assert.equal(again.ok, true);
  assert.equal(first.deposits[0].created, true);
  assert.equal(again.deposits[0].created, false);
  assert.equal((await listWalletDeposits(w.deps)).length, 1);
  const progress = (await getFundingIntent(w.deps, intentId)).intent.progress;
  assert.equal(progress.clearedMinor, '997887927');
});

test('a delivery short of the least the top-up promised does not complete it', async () => {
  const w = await world({ delivered: '500000000' });
  const payer = evmWallet();
  await w.prove(payer);
  const intentId = await opened(w);
  await deliver(w, intentId, payer.address);
  const intent = (await getFundingIntent(w.deps, intentId)).intent;
  assert.equal(intent.status, 'arriving', 'held open for a person to look at, never marked arrived');
  assert.ok(BigInt(intent.progress.clearedMinor) < BigInt(intent.progress.expectedMinMinor));
});

test('a BNB Chain price: refused while the lane is off, refused for an amount that does not fit 6 decimals, and asked of the route otherwise', async () => {
  resetLaneChecks();
  try {
    const ask = { channel: 'swap', route: 'near_intents', sourceChain: 'BSC', fromToken: 'USDT', amountIn: (1_000n * ONE).toString(), refundTo: CHECKSUMMED };
    const counted = (w) => {
      const seen = { asked: 0 };
      return { seen, deps: { ...w.deps, nearRoute: { ...w.deps.nearRoute, quote: async () => { seen.asked += 1; return {}; } } } };
    };

    const off = counted(await world());
    const refusedOff = await quoteFunding(off.deps, ask);
    assert.equal(refusedOff.code, 'bad_request');
    assert.match(refusedOff.error, /USDT on BNB Chain is not taken on this server/);
    assert.equal(off.seen.asked, 0);
    assert.equal((await fundingOptions(off.deps)).channels.near.origins.some((o) => o.chain === 'BSC'), false, 'lane hidden');

    const on = counted(await world({ env: ON }));
    assert.deepEqual((await fundingOptions(on.deps)).channels.near.origins.filter((o) => o.chain === 'BSC').map((o) => o.id), ['BSC_USDT', 'BSC_USDC', 'BSC_BNB']);
    for (const amountIn of [(2_000n * ONE + 10n ** 11n).toString(), (5n * ONE + 1n).toString()]) {
      const r = await quoteFunding(on.deps, { ...ask, amountIn });
      assert.equal(r.code, 'bad_request', amountIn);
      assert.match(r.error, /at most 6 decimal places/);
    }
    const badRefund = await quoteFunding(on.deps, { ...ask, refundTo: BAD_CHECKSUM });
    assert.equal(badRefund.code, 'bad_request');
    assert.equal(on.seen.asked, 0, 'nothing reached the route');
    const priced = await quoteFunding(on.deps, { ...ask, fromToken: 'USDC', amountIn: (2_000n * ONE + 10n ** 12n).toString() });
    assert.doesNotMatch(String(priced.error ?? ''), /not taken on this server|decimal places/);
    assert.equal(on.seen.asked, 1, 'the route is asked for a price');

    // A token list that does not pass: hidden and refused, though both switches are on.
    resetLaneChecks();
    const broken = counted(await world({ env: ON }));
    broken.deps.nearRoute.tokens = async () => TOKENS.filter((t) => !t.assetId.startsWith('nep141:bnb-0x8ac76a'));
    const warn = console.warn;
    console.warn = () => {};
    try {
      assert.equal((await fundingOptions(broken.deps)).channels.near.origins.some((o) => o.chain === 'BSC'), false);
      assert.match((await quoteFunding(broken.deps, ask)).error, /not taken on this server/);
    } finally {
      console.warn = warn;
    }
    assert.equal(broken.seen.asked, 0);
  } finally {
    resetLaneChecks();
  }
});
