/**
 * Native BNB on BNB Chain and ETH on Ethereum in the NEAR Intents top-up lane
 * (lib/funding/near-origins.ts, lib/funding/route-tokens.ts,
 * lib/server/funding-near.ts, lib/server/funding-near-origin.ts), and "Check
 * again" on a delivery whose payer was not final yet. The token list is the
 * route's own answer on 2026-12-22, trimmed. Nodes are models that answer
 * JSON-RPC, keys are throwaway: nothing reaches a network, nothing is sent.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';

import { migratedDb } from './helpers/store-db.mjs';
import { kytProviderFromEnv } from '../lib/compliance/kyt.ts';
import { SUI_CCTP_MAINNET } from '../lib/funding/cctp-sui-mint.ts';
import { checkBscTokenList } from '../lib/funding/bsc.ts';
import { isOriginAddress } from '../lib/funding/near-intents.ts';
import { EVM_CHAIN_ID, ONE_CLICK_ASSETS, PRICE_EXPOSED_LIMITS, evmConfirmations, evmRpcUrl, laneSwitchedOn, oneClickOriginOf, originContract, originReadable } from '../lib/funding/near-origins.ts';
import { checkLaneTokenList } from '../lib/funding/route-tokens.ts';
import { confirmedLanes, nearOrigins, resetLaneChecks } from '../lib/server/funding-near.ts';
import { originReaderFromEnv, settleHeldNearDeposit } from '../lib/server/funding-near-origin.ts';
import * as store from '../lib/server/wallet-funding-store.ts';
import { addFundingSource, listWalletDeposits, recheckDeposit, recordDeposit, verifyWalletSource, walletSourceChallenge } from '../lib/server/wallet-funding.ts';

const TOKENS = JSON.parse(fs.readFileSync(new URL('./fixtures/one-click-tokens-bsc.json', import.meta.url), 'utf8'));
const NEAR_ON = { FUNDING_NEAR_INTENTS_ENABLED: 'true' };
const ETH_ON = { ...NEAR_ON, FUNDING_NEAR_ETHEREUM_ENABLED: 'true' };
const DEPOSIT = '0x1111111111111111111111111111111111111111';
const PAYER = '0x2222222222222222222222222222222222222222';
const TX = `0x${'ab'.repeat(32)}`;
const ONE = 10n ** 18n;

/** A model EVM node holding one native payment, in block 0x100. */
function node({ chainId, finalized = '0x200', latest = '0x200', tx = {}, receipt = {} }) {
  const asked = [];
  const fetcher = async (url, init) => {
    const { method } = JSON.parse(init.body);
    asked.push([String(url), method]);
    const result = {
      eth_chainId: chainId,
      eth_getTransactionReceipt: { transactionHash: TX, status: '0x1', blockNumber: '0x100', logs: [], ...receipt },
      eth_getBlockByNumber: { number: finalized },
      eth_blockNumber: latest,
      eth_getTransactionByHash: { hash: TX, from: PAYER, to: DEPOSIT, value: `0x${ONE.toString(16)}`, ...tx },
    }[method] ?? null;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200 });
  };
  return { fetcher, asked };
}
const read = (n, origin, env = {}) => originReaderFromEnv(env, n.fetcher)({ origin, depositAddress: DEPOSIT, txIds: [TX] });

test('BNB and ETH on Ethereum are the chains\' own coins, whose price moves, under the volatile limit', () => {
  const eth = oneClickOriginOf('ethereum', 'eth');
  const bnb = oneClickOriginOf('bsc', 'bnb');
  assert.deepEqual([bnb.id, bnb.kind, bnb.decimals, originContract('BSC_BNB')], ['BSC_BNB', 'volatile', 18, null]);
  assert.deepEqual([eth.id, eth.kind, eth.decimals, originContract('ETH_ETH')], ['ETH_ETH', 'volatile', 18, null]);
  assert.match(eth.note, /about 15 minutes to make a payment final, and the money is held until then/);
  assert.equal(PRICE_EXPOSED_LIMITS[eth.kind].maxOutMinor, 5_000n * 1_000_000n);
  // USDC on Ethereum comes in by Circle; no other coin is taken there by this route.
  for (const token of ['USDC', 'USDT', 'WETH']) assert.equal(oneClickOriginOf('ETHEREUM', token), null, token);
  assert.equal(isOriginAddress('ETH_ETH', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'), true);
  assert.equal(isOriginAddress('ETH_ETH', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD'), false, 'a failed checksum');
  assert.equal(isOriginAddress('BSC_BNB', 'TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW'), false);
});

test('Ethereum is off until both switches are on and the token list confirms ETH', async () => {
  assert.equal(laneSwitchedOn('ETHEREUM', {}), false);
  assert.equal(laneSwitchedOn('ETHEREUM', { FUNDING_NEAR_ETHEREUM_ENABLED: 'true' }), false);
  assert.equal(laneSwitchedOn('ETHEREUM', NEAR_ON), false);
  assert.equal(originReadable('ETH_ETH', ETH_ON), false, 'not checked yet');
  assert.equal(nearOrigins(ETH_ON).some((o) => o.chain === 'ETHEREUM'), false);
  const { info, warn } = console;
  console.info = () => {};
  console.warn = () => {};
  try {
    resetLaneChecks();
    const route = (body) => ({ quote: async () => ({}), status: async () => null, tokens: async () => body });
    const on = await confirmedLanes(route(TOKENS), ETH_ON, 0);
    assert.deepEqual([...on], ['ETHEREUM'], 'BNB Chain has its own switch, still off');
    assert.deepEqual(nearOrigins(ETH_ON, on).filter((o) => o.chain === 'ETHEREUM').map((o) => o.id), ['ETH_ETH']);
    resetLaneChecks();
    assert.equal((await confirmedLanes(route(TOKENS.filter((t) => t.blockchain !== 'eth')), ETH_ON, 0)).size, 0);
  } finally {
    Object.assign(console, { info, warn });
    resetLaneChecks();
  }
});

test('the token list check covers a chain\'s own coin: its id, symbol and decimals, and no token contract', () => {
  assert.deepEqual(checkLaneTokenList('ETHEREUM', TOKENS), { ok: true, assetIds: ['nep141:eth.omft.near'] });
  assert.deepEqual(checkLaneTokenList('BSC', TOKENS).assetIds, [ONE_CLICK_ASSETS.BSC_USDT, ONE_CLICK_ASSETS.BSC_USDC, ONE_CLICK_ASSETS.BSC_BNB].map((a) => a.assetId));
  const patched = (assetId, patch) => TOKENS.map((t) => (t.assetId === assetId ? { ...t, ...patch } : t));
  const refused = (chain, list, pattern) => { const r = checkLaneTokenList(chain, list); assert.equal(r.ok, false); assert.match(r.reason, pattern); };
  refused('ETHEREUM', patched('nep141:eth.omft.near', { contractAddress: PAYER }), /ETH on Ethereum .* with a token contract/);
  refused('ETHEREUM', patched('nep141:eth.omft.near', { decimals: 8 }), /8 decimals, not 18/);
  refused('ETHEREUM', patched('nep141:eth.omft.near', { blockchain: 'arb' }), /another chain than eth/);
  refused('ETHEREUM', null, /could not be read/);
  // Only BNB's DEPRECATED twin left: refused.
  const noBnb = TOKENS.filter((t) => t.assetId !== 'nep141:bnb.omdep.near');
  refused('BSC', noBnb, /BNB on BNB Chain .* is not on the route's token list/);
  assert.equal(checkBscTokenList(noBnb).ok, true, 'the dollar coins\' own check does not ask about BNB');
});

test('who paid ETH is read from an Ethereum node: chain id 1, finalized, and 32 blocks deep', async () => {
  assert.equal(EVM_CHAIN_ID.ETHEREUM, 1);
  assert.equal(evmRpcUrl('ETHEREUM', {}), 'https://ethereum-rpc.publicnode.com');
  assert.equal(evmRpcUrl('ETHEREUM', { ETHEREUM_RPC_URL: 'http://plain.example' }), 'https://ethereum-rpc.publicnode.com');
  assert.deepEqual([evmConfirmations('ETHEREUM', {}), evmConfirmations('ETHEREUM', { ETHEREUM_CONFIRMATIONS: '64' })], [32, 64]);
  const ok = node({ chainId: '0x1', latest: '0x11f' });
  assert.deepEqual(await read(ok, 'ETH_ETH'), { state: 'confirmed', chain: 'ETHEREUM', address: PAYER, amountIn: ONE, txIds: [TX], transfers: [{ txId: TX, logIndex: -1 }] });
  assert.equal(ok.asked[0][0], 'https://ethereum-rpc.publicnode.com');
  assert.match((await read(node({ chainId: '0x1', finalized: '0xff' }), 'ETH_ETH')).reason, /Ethereum transaction is not final yet/);
  assert.match((await read(node({ chainId: '0x1', latest: '0x11e' }), 'ETH_ETH')).reason, /not 32 blocks deep yet/);
  const arbitrum = await read(node({ chainId: '0xa4b1' }), 'ETH_ETH');
  assert.deepEqual([arbitrum.state, /for another chain/.test(arbitrum.reason)], ['pending', true]);
  assert.equal((await read(node({ chainId: '0x1', receipt: { status: '0x0' } }), 'ETH_ETH')).state, 'unconfirmed');
  assert.equal((await read(node({ chainId: '0x1', tx: { to: PAYER } }), 'ETH_ETH')).state, 'unconfirmed', 'passed on by a contract');
  assert.match((await read(node({ chainId: '0x1', tx: { value: '0x0' } }), 'ETH_ETH')).reason, /sent no ETH/);
});

test('who paid BNB is read from a BNB Chain node, and the reason names BNB', async () => {
  const ok = await read(node({ chainId: '0x38' }), 'BSC_BNB');
  assert.deepEqual([ok.state, ok.chain, ok.address, ok.amountIn], ['confirmed', 'BSC', PAYER, ONE]);
  assert.match((await read(node({ chainId: '0x38', tx: { value: '0x0' } }), 'BSC_BNB')).reason, /sent no BNB/);
  assert.equal((await read(node({ chainId: '0x1' }), 'BSC_BNB')).state, 'pending', 'an Ethereum node cannot read BNB Chain');
});

// ─── "Check again" ─────────────────────────────────────────────────────────

const WALLET = `0x${'a'.repeat(64)}`;
const SOLVER = `0x${'b'.repeat(64)}`;
const DIGEST = 'E'.repeat(44);
const T0 = new Date('2026-12-23T04:00:00.000Z');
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

/** A top-up of 1 coin from `payer`, delivered by the route as 1,500 USDC on Sui. The reader can be changed later. */
async function world(origin, payer) {
  const { db } = await migratedDb();
  const chain = origin === 'ETH_ETH' ? { chainId: '0x1' } : { chainId: '0x38' };
  let n = node({ ...chain, tx: { from: payer }, finalized: '0xff' });
  const route = {
    quote: async () => { throw new Error('no quote is asked here'); },
    status: async () => ({ status: 'SUCCESS', updatedAt: T0.toISOString(), swapDetails: { originChainTxHashes: [{ hash: TX }], destinationChainTxHashes: [{ hash: DIGEST }], amountOut: '1500000000' } }),
  };
  const deps = {
    db, orgId: 'acme', env: { NODE_ENV: 'test' }, now: () => T0, network: 'mainnet', readWallet: async () => WALLET,
    readTransaction: async (digest) => (digest === DIGEST ? { digest, success: true, sender: SOLVER, timestampMs: T0.getTime(), balanceChanges: [{ address: WALLET, coinType: USDC, amount: '1500000000' }, { address: SOLVER, coinType: USDC, amount: '-1500000000' }], events: [] } : null),
    kyt: kytProviderFromEnv({ NODE_ENV: 'test' }, { now: () => T0 }),
    companyName: async () => 'Acme Trading Sdn. Bhd.', coinTypes: { USDC }, splashAddresses: [], signedPartners: new Set(),
    nearRoute: route, originReader: (input) => originReaderFromEnv({}, n.fetcher)(input), alert: async () => {},
  };
  const deposit = { address: DEPOSIT, deadline: T0.toISOString(), minOutMinor: '1490000000', estimatedOutMinor: '1500000000', refundFeeIn: null, signature: 's', timestamp: 't', correlationId: 'c' };
  return { db, deps, deposit, finalize: () => { n = node({ ...chain, tx: { from: payer } }); } };
}

async function prove(deps, w) {
  const added = await addFundingSource(deps, 'u', { kind: 'wallet', chain: 'EVM', address: w.address });
  const challenge = await walletSourceChallenge(deps, added.source.id);
  const verified = await verifyWalletSource(deps, { userId: 'u', sourceId: added.source.id, challengeId: challenge.challenge.id, signature: w.sign(challenge.challenge.message) });
  assert.equal(verified.ok, true, JSON.stringify(verified));
}

async function topUp(w, origin) {
  const { row } = await store.insertIntent(w.db, {
    id: 'fi_1', orgId: 'acme', clientKey: 'k1', channel: 'swap', provider: 'near_intents', asset: origin === 'ETH_ETH' ? 'ETH' : 'BNB', amountMinor: ONE, walletAddress: WALLET, status: 'awaiting_funds', purpose: 'top_up', createdBy: 'u', expiresAt: new Date(T0.getTime() + 3_600_000),
    quote: { arrivesMinMinor: '1490000000', detail: { route: 'near_intents', origin, refundTo: PAYER, slippageBps: 50 } },
    instructions: { deposit: w.deposit },
  });
  return row.id;
}
const first = async (w) => (await listWalletDeposits(w.deps))[0];

test('ETH that was not final when the page was closed: held, then "Check again" reads Ethereum and clears it', async () => {
  const payer = evmWallet();
  const w = await world('ETH_ETH', payer.address);
  await prove(w.deps, payer);
  const intentId = await topUp(w, 'ETH_ETH');
  // The page was open once: delivered on Sui, not final on Ethereum.
  await recordDeposit(w.deps, { digest: DIGEST, intentId });
  let deposit = await first(w);
  assert.equal(deposit.status, 'held');
  assert.ok(deposit.holdReasons.includes('origin_unconfirmed'));
  // Asked too early: still held.
  await settleHeldNearDeposit(w.deps, deposit.id, recordDeposit);
  await recheckDeposit(w.deps, deposit.id);
  assert.equal((await first(w)).status, 'held');
  // Final now.
  w.finalize();
  await settleHeldNearDeposit(w.deps, deposit.id, recordDeposit);
  deposit = await first(w);
  assert.equal(deposit.status, 'cleared');
  assert.deepEqual([deposit.originChain, deposit.originAddress], ['ETHEREUM', payer.address]);
  // Cleared: nothing is read or recorded again, nor for a deposit that is not there.
  const never = async () => assert.fail('recorded again');
  await settleHeldNearDeposit(w.deps, deposit.id, never);
  await settleHeldNearDeposit(w.deps, 'none', never);
});

test('the page closed before the USDC landed: the watcher\'s untied deposit is tied to its own top-up by "Check again"', async () => {
  const payer = evmWallet();
  const w = await world('ETH_ETH', payer.address);
  w.finalize();
  await prove(w.deps, payer);
  await recordDeposit(w.deps, { digest: DIGEST });
  let deposit = await first(w);
  assert.deepEqual([deposit.status, deposit.intentId ?? null], ['held', null]);
  // No top-up of this business: it stays a stranger's money.
  await settleHeldNearDeposit(w.deps, deposit.id, recordDeposit);
  assert.equal((await first(w)).status, 'held');
  const intentId = await topUp(w, 'ETH_ETH');
  await settleHeldNearDeposit(w.deps, deposit.id, recordDeposit);
  deposit = await first(w);
  assert.deepEqual([deposit.status, deposit.originChain, (await store.getDeposit(w.db, 'acme', deposit.id)).intentId], ['cleared', 'ETHEREUM', intentId]);
});

test('a stranger\'s transfer is never tied to a top-up whose route names another Sui transaction', async () => {
  const payer = evmWallet();
  const w = await world('ETH_ETH', payer.address);
  w.finalize();
  await prove(w.deps, payer);
  await topUp(w, 'ETH_ETH');
  const other = 'F'.repeat(44);
  const real = w.deps.readTransaction;
  w.deps.readTransaction = async (d) => (d === other ? { ...(await real(DIGEST)), digest: other } : real(d));
  await recordDeposit(w.deps, { digest: other });
  const stranger = await first(w);
  await settleHeldNearDeposit(w.deps, stranger.id, recordDeposit);
  assert.equal((await store.getDeposit(w.db, 'acme', stranger.id)).intentId, null);
  assert.equal((await listWalletDeposits(w.deps)).find((d) => d.id === stranger.id).status, 'held');
});

for (const origin of ['BSC_BNB', 'ETH_ETH']) {
  test(`${origin}: paid from a wallet proven only afterwards, "Check again" finds it and clears`, async () => {
    const payer = evmWallet();
    const w = await world(origin, payer.address);
    w.finalize();
    const intentId = await topUp(w, origin);
    await recordDeposit(w.deps, { digest: DIGEST, intentId, routeOrigin: { chain: origin === 'ETH_ETH' ? 'ETHEREUM' : 'BSC', address: payer.address } });
    const held = await first(w);
    assert.deepEqual([held.status, held.holdReasons], ['held', ['source_unknown']]);
    await recheckDeposit(w.deps, held.id);
    assert.equal((await first(w)).status, 'held', 'not proven yet');
    await prove(w.deps, payer);
    await recheckDeposit(w.deps, held.id);
    assert.equal((await first(w)).status, 'cleared');
  });
}
