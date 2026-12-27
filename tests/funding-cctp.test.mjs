/**
 * A CCTP V2 top-up from the burn to the mint (lib/server/funding-cctp.ts).
 * PGlite with every migration; Circle's service is a model fed Circle's own
 * recorded answer for a real Base to Sui burn. Nothing reaches a network.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { normalizeStructTag, normalizeSuiAddress, toBase58 } from '@mysten/sui/utils';

import { savedWallet } from './helpers/saved-wallet.mjs';
import { migratedDb } from './helpers/store-db.mjs';
import { kytProviderFromEnv } from '../lib/compliance/kyt.ts';
import { EVM_BURN_CHAINS, TOKEN_MESSENGER_V2 } from '../lib/funding/cctp-evm-burn.ts';
import { SUI_CCTP_MAINNET } from '../lib/funding/cctp-sui-mint.ts';
import { attachCctpBurn, cctpTopUpStatus, CctpInboundUnavailable, inboundIrisFromEnv, IRIS_MAINNET_URL } from '../lib/server/funding-cctp.ts';
import { parseRate } from '../lib/money.ts';
import { createFundingIntent, quoteFunding } from '../lib/server/wallet-funding.ts';

const real = JSON.parse(fs.readFileSync(new URL('./fixtures/iris-base-to-sui-message.json', import.meta.url), 'utf8')).messages[0];
/** The wallet the real burn mints to, and the same message with its destination caller zeroed (bytes 108..140), as Splash builds it. */
const WALLET = normalizeSuiAddress('0xf92ad8000869040935d2ed312845006127adc1b01084eaf73e99abad9603f8d4');
const open = { ...real, message: `${real.message.slice(0, 2 + 108 * 2)}${'0'.repeat(64)}${real.message.slice(2 + 140 * 2)}` };
const HASH = `0x${'ab'.repeat(32)}`;
const USDC = normalizeStructTag(SUI_CCTP_MAINNET.usdcType);
/** The wallet that made the real burn, and a Solana one: each business saved and proved its own. */
const BURNER = '0xc1062b7c5dc8e4b1df9f200fe360cdc0ed6e7741';
const SOLANA_WALLET = toBase58(new Uint8Array(32).fill(9));
const T0 = new Date('2026-12-19T08:00:00Z');

async function world() {
  const { db } = await migratedDb();
  const deps = (orgId = 'acme') => ({
    db, orgId, env: { NODE_ENV: 'test' }, now: () => T0, network: 'mainnet',
    readWallet: async () => WALLET, readTransaction: async () => null,
    kyt: kytProviderFromEnv({ NODE_ENV: 'test' }, { now: () => T0 }),
    companyName: async () => 'Acme Trading Sdn. Bhd.', coinTypes: { USDC }, splashAddresses: [], signedPartners: new Set(),
    bookReader: async () => ({ pair: 'USDT_USDC', bid: parseRate('0.9998'), ask: parseRate('1.0002'), mid: parseRate('1'), deviationBps: 0n, source: 'deepbook', asOf: T0.toISOString() }),
  });
  const cctp = (orgId, messages) => ({ db, orgId, network: 'mainnet', now: () => T0, iris: { messagesForBurn: async (domain, hash) => (typeof messages === 'function' ? messages(domain, hash) : messages) } });
  const saved = {};
  for (const orgId of ['acme', 'northwind']) saved[orgId] = { EVM: (await savedWallet(db, { orgId, chain: 'EVM', address: BURNER })).id, SOLANA: (await savedWallet(db, { orgId, chain: 'SOLANA', address: SOLANA_WALLET })).id };
  const topUp = async (over = {}) => {
    const sourceId = saved[over.orgId ?? 'acme'][over.sourceChain === 'SOLANA' ? 'SOLANA' : 'EVM'];
    const made = await createFundingIntent(deps(over.orgId), { channel: 'cctp', amount: '119.5', sourceChain: 'BASE', speed: 'FAST', userId: 'u', clientKey: over.key ?? 'k-cctp-in-01', sourceId, ...over });
    assert.equal(made.ok, true, JSON.stringify(made));
    return made.intent;
  };
  return { db, deps, cctp, topUp, saved };
}

test('the quote carries the two transactions the business signs on the source chain', async () => {
  const w = await world();
  const q = await quoteFunding(w.deps(), { channel: 'cctp', amount: '250', sourceChain: 'ARBITRUM' });
  assert.equal(q.ok, true, JSON.stringify(q));
  const burn = q.quote.detail.burn;
  assert.equal(burn.chainId, 42161);
  assert.equal(burn.approve.to, EVM_BURN_CHAINS.ARBITRUM.usdc);
  assert.equal(burn.burn.to, TOKEN_MESSENGER_V2);
  assert.equal(burn.amountMinor, '250000000');
  assert.ok(burn.burn.data.includes(WALLET.slice(2)), 'the burn names the business wallet');
  assert.doesNotThrow(() => JSON.stringify(q.quote));

  const usdt = await quoteFunding(w.deps(), { channel: 'cctp', amount: '50', sourceChain: 'ETHEREUM', asset: 'USDT' });
  assert.equal(usdt.ok, true, JSON.stringify(usdt));
  assert.equal(usdt.quote.detail.burn, null, 'USDT swaps first: no burn is prepared');
  const solana = await quoteFunding(w.deps(), { channel: 'cctp', amount: '50', sourceChain: 'SOLANA' });
  assert.equal(solana.quote.detail.burn, null, 'a Solana burn is not built');
});

test('a top-up waits for its burn, then for Circle, then hands back the mint', async () => {
  const w = await world();
  const intent = await w.topUp();
  assert.equal((await cctpTopUpStatus(w.cctp('acme', []), intent.id)).stage, 'awaiting_burn');

  assert.equal((await attachCctpBurn(w.cctp('acme'), { intentId: intent.id, txHash: 'nope' })).code, 'bad_tx_hash');
  const attached = await attachCctpBurn(w.cctp('acme'), { intentId: intent.id, txHash: HASH.toUpperCase().replace('0X', '0x') });
  assert.deepEqual(attached, { ok: true, intentId: intent.id, txHash: HASH });
  assert.equal((await attachCctpBurn(w.cctp('acme'), { intentId: intent.id, txHash: HASH })).ok, true, 'the same hash again is the same answer');

  let asked;
  assert.equal((await cctpTopUpStatus(w.cctp('acme', (d, h) => { asked = [d, h]; return []; }), intent.id)).stage, 'attesting');
  assert.deepEqual(asked, [6, HASH], 'Circle is asked about Base (domain 6) and this hash');
  assert.equal((await cctpTopUpStatus(w.cctp('acme', [{ message: '0x', attestation: 'PENDING', status: 'pending_confirmations' }]), intent.id)).stage, 'attesting');

  const ready = await cctpTopUpStatus(w.cctp('acme', [open]), intent.id);
  assert.equal(ready.stage, 'ready_to_mint', JSON.stringify(ready).slice(0, 300));
  assert.equal(ready.mintsMinor, '119484465');
  assert.equal(ready.burner, '0xc1062b7c5dc8e4b1df9f200fe360cdc0ed6e7741');
  assert.equal(ready.wallet, WALLET);
  assert.equal(ready.matchesTopUp, true);
  const tx = JSON.parse(ready.mint.transaction);
  assert.equal(tx.sender ?? null, null, 'no sender: any Sui wallet may send it');
  assert.deepEqual(tx.commands.map((c) => c.MoveCall.function), ['receive_message', 'prepare_mint', 'mint', 'complete_mint']);
  assert.ok(tx.commands.every((c) => [SUI_CCTP_MAINNET.messageTransmitter, SUI_CCTP_MAINNET.tokenMessengerMinter, SUI_CCTP_MAINNET.stablecoinHandler].includes(c.MoveCall.package)));
});

test('a burn that is not exactly this top-up is named, never minted on Splash word', async () => {
  const w = await world();
  const intent = await w.topUp();
  await attachCctpBurn(w.cctp('acme'), { intentId: intent.id, txHash: HASH });
  const hostage = await cctpTopUpStatus(w.cctp('acme', [real]), intent.id);
  assert.equal(hostage.stage, 'mismatch');
  assert.match(hostage.reason, /destination caller/);
  assert.equal(hostage.mint, undefined);

  // A standard top-up allows Circle no fee: the real message took one.
  const standard = await w.topUp({ key: 'k-cctp-in-02', speed: 'STANDARD' });
  await attachCctpBurn(w.cctp('acme'), { intentId: standard.id, txHash: `0x${'cd'.repeat(32)}` });
  assert.match((await cctpTopUpStatus(w.cctp('acme', [open]), standard.id)).reason, /higher fee than planned/);
});

test("one burn belongs to one top-up, and another business's top-up reads as absent", async () => {
  const w = await world();
  const a = await w.topUp();
  const b = await w.topUp({ key: 'k-cctp-in-03' });
  assert.equal((await attachCctpBurn(w.cctp('acme'), { intentId: a.id, txHash: HASH })).ok, true);
  assert.equal((await attachCctpBurn(w.cctp('acme'), { intentId: b.id, txHash: HASH })).code, 'burn_taken');
  assert.equal((await attachCctpBurn(w.cctp('northwind'), { intentId: a.id, txHash: HASH })).code, 'not_found');
  assert.equal((await cctpTopUpStatus(w.cctp('northwind', [open]), a.id)).code, 'not_found');
  // Another business may report the same public hash on its own top-up; Circle's message still names only one wallet.
  const theirs = await w.topUp({ orgId: 'northwind', key: 'k-cctp-in-04' });
  assert.equal((await attachCctpBurn(w.cctp('northwind'), { intentId: theirs.id, txHash: HASH })).ok, true);
});

test('only a CCTP top-up from a chain a burn is built for is followed', async () => {
  const w = await world();
  const solana = await w.topUp({ key: 'k-cctp-in-05', sourceChain: 'SOLANA', speed: 'STANDARD' });
  assert.equal((await cctpTopUpStatus(w.cctp('acme', []), solana.id)).code, 'burn_not_built');
  assert.equal((await attachCctpBurn(w.cctp('acme'), { intentId: solana.id, txHash: HASH })).code, 'burn_not_built');
  assert.equal((await cctpTopUpStatus(w.cctp('acme', []), 'no-such-id')).code, 'not_found');
});

test("Circle's service: production needs the URL, mainnet never reads the sandbox, an outage is an outage", async () => {
  assert.throws(() => inboundIrisFromEnv('mainnet', { NODE_ENV: 'production', VERCEL_ENV: 'production' }), CctpInboundUnavailable);
  assert.throws(() => inboundIrisFromEnv('mainnet', { NODE_ENV: 'test', CCTP_IRIS_API_URL: 'https://iris-api-sandbox.circle.com/' }), /sandbox/);
  let url;
  const iris = inboundIrisFromEnv('mainnet', { NODE_ENV: 'test' }, async (u) => { url = u; return new Response(JSON.stringify({ messages: [real] }), { status: 200 }); });
  const got = await iris.messagesForBurn(6, HASH);
  assert.equal(url, `${IRIS_MAINNET_URL}/v2/messages/6?transactionHash=${HASH}`);
  assert.equal(got.length, 1);
  assert.deepEqual(await inboundIrisFromEnv('mainnet', { NODE_ENV: 'test' }, async () => new Response('{}', { status: 404 })).messagesForBurn(6, HASH), []);
  await assert.rejects(inboundIrisFromEnv('mainnet', { NODE_ENV: 'test' }, async () => new Response('', { status: 500 })).messagesForBurn(6, HASH), CctpInboundUnavailable);

  const w = await world();
  const intent = await w.topUp();
  await attachCctpBurn(w.cctp('acme'), { intentId: intent.id, txHash: HASH });
  const down = await cctpTopUpStatus(w.cctp('acme', () => { throw new CctpInboundUnavailable('down', 'cctp_unavailable'); }), intent.id);
  assert.deepEqual([down.ok, down.status, down.code], [false, 503, 'cctp_unavailable']);
});

test('a mint is only built for mainnet: on testnet the status says so instead of handing back a wrong transaction', async () => {
  const w = await world();
  const intent = await w.topUp();
  await attachCctpBurn(w.cctp('acme'), { intentId: intent.id, txHash: HASH });
  const r = await cctpTopUpStatus({ ...w.cctp('acme', [open]), network: 'testnet' }, intent.id);
  assert.deepEqual([r.ok, r.status, r.code], [false, 409, 'mint_not_built']);
});

// ─── Splash sends the mint ──────────────────────────────────────────────────

const { Transaction } = await import('@mysten/sui/transactions');
const { assertCircleMint, relayCctpMint, MintRelayRefused, MINT_GAS_BUDGET_CAP_MIST } = await import('../lib/server/funding-cctp-relay.ts');
const { buildSuiMintTransaction } = await import('../lib/funding/cctp-sui-mint.ts');
const { applySponsoredGas } = await import('../lib/server/sui-v2-builders.ts');

const RELAYER = normalizeSuiAddress(`0x${'0e'.repeat(32)}`);
const GAS = { owner: RELAYER, price: 1000n, budget: 20_000_000n, epoch: 900n, chain: toBase58(new Uint8Array(32).fill(7)), nonce: 7 };
function relayer(over = {}) {
  const log = { signed: 0, executed: 0, bytes: null };
  return {
    log,
    address: RELAYER,
    gasFor: async () => GAS,
    sign: async (bytes) => { log.signed += 1; log.bytes = bytes; return 'sig'; },
    simulate: async () => ({ success: true, error: null }),
    execute: async () => { log.executed += 1; return { digest: '9'.repeat(44), success: true, error: null }; },
    ...over,
  };
}
const mintBytes = async (mutate) => {
  const tx = buildSuiMintTransaction({ network: 'mainnet', message: open.message, attestation: open.attestation });
  applySponsoredGas(tx, RELAYER, GAS);
  mutate?.(tx);
  return tx.build();
};

test('the relayer signs exactly Circle mint and nothing else', async () => {
  assertCircleMint(await mintBytes(), RELAYER);
  await assert.rejects(async () => assertCircleMint(await mintBytes(), normalizeSuiAddress('0x1')), MintRelayRefused, 'another sender');
  await assert.rejects(async () => assertCircleMint(await mintBytes((tx) => tx.setGasBudget(MINT_GAS_BUDGET_CAP_MIST + 1n)), RELAYER), /budget/);
  await assert.rejects(async () => assertCircleMint(await mintBytes((tx) => tx.setGasOwner(normalizeSuiAddress('0x2'))), RELAYER), /gas owner/);
  // One more command, of any kind, is not the mint: here a call into another package.
  await assert.rejects(async () => assertCircleMint(await mintBytes((tx) => tx.moveCall({ target: '0x2::clock::timestamp_ms', arguments: [tx.object.clock()] })), RELAYER), /four mint calls/);
  // The same count with one call swapped is still refused.
  const swapped = new Transaction();
  applySponsoredGas(swapped, RELAYER, GAS);
  for (let i = 0; i < 4; i += 1) swapped.moveCall({ target: '0x2::clock::timestamp_ms', arguments: [swapped.object.clock()] });
  await assert.rejects(async () => assertCircleMint(await swapped.build(), RELAYER), /command 1 is not/);
});

test('Splash sends the mint once Circle confirms, dry-runs it first, and never before', async () => {
  const w = await world();
  const intent = await w.topUp();
  const r = relayer();
  assert.equal((await relayCctpMint({ ...w.cctp('acme', []), relayer: r }, intent.id)).code, 'not_ready', 'no burn yet');
  await attachCctpBurn(w.cctp('acme'), { intentId: intent.id, txHash: HASH });
  assert.equal((await relayCctpMint({ ...w.cctp('acme', []), relayer: r }, intent.id)).code, 'not_ready', 'Circle has not confirmed');
  assert.equal((await relayCctpMint({ ...w.cctp('acme', [real]), relayer: r }, intent.id)).code, 'not_ready', 'a burn someone else must relay is never sent');
  assert.equal(r.log.signed, 0);

  const failing = relayer({ simulate: async () => ({ success: false, error: 'MoveAbort' }) });
  assert.equal((await relayCctpMint({ ...w.cctp('acme', [open]), relayer: failing }, intent.id)).code, 'mint_would_fail');
  assert.deepEqual([failing.log.signed, failing.log.executed], [0, 0], 'a mint that would fail costs no gas');

  const sent = await relayCctpMint({ ...w.cctp('acme', [open]), relayer: r }, intent.id);
  assert.equal(sent.ok, true, JSON.stringify(sent));
  assert.equal(sent.wallet, WALLET);
  assert.equal(sent.mintsMinor, '119484465');
  assert.deepEqual([r.log.signed, r.log.executed], [1, 1]);
  assertCircleMint(r.log.bytes, RELAYER);
  assert.equal((await relayCctpMint({ ...w.cctp('northwind', [open]), relayer: r }, intent.id)).code, 'not_found', "another business cannot spend Splash's gas on it");
});
