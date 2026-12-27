/**
 * Whose money a NEAR Intents top-up was (lib/server/funding-near-origin.ts):
 * the wallet that paid on Tron or Solana is read from that chain, and only
 * then can the delivery on Sui leave its hold. PGlite with every migration.
 * The Tron receipt and the Solana transaction are real mainnet ones, saved;
 * where a test needs them to pay this top-up's own address, the copy is
 * changed and the test says so. Wallet keys are made in the test and thrown
 * away. Nothing reaches a network.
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
import { SOLANA_MINTS, readSplPayment } from '../lib/funding/solana-origin.ts';
import { hex20ToTronAddress, tronAddressToHex20 } from '../lib/funding/tron.ts';
import { recoverSignerHex20, signedByWallet } from '../lib/funding/wallet-proof-secp.ts';
import { openNearDeposit, nearTopUpStatus } from '../lib/server/funding-near.ts';
import { originReaderFromEnv, settleNearDelivery } from '../lib/server/funding-near-origin.ts';
import { parseRate } from '../lib/money.ts';
import { addFundingSource, createFundingIntent, listWalletDeposits, quoteFunding, recordDeposit, verifyWalletSource, walletSourceChallenge } from '../lib/server/wallet-funding.ts';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const DRY_TRON = fixture('one-click-dry-quote-tron-usdt');
const FIRM_TRON = fixture('one-click-firm-quote-tron-usdt');
const TRON_RECEIPT = fixture('tron-usdt-transfer');
const SOL_TX = fixture('solana-usdc-transfer');

const WALLET = normalizeSuiAddress(DRY_TRON.quoteRequest.recipient);
const USDC = normalizeStructTag(SUI_CCTP_MAINNET.usdcType);
const DEPOSIT = FIRM_TRON.quote.depositAddress;
const T0 = new Date(new Date(FIRM_TRON.quote.deadline).getTime() - 20 * 60 * 1000);
const SOLVER = normalizeSuiAddress('0x50');
const DIGEST = '5'.repeat(44);
const TRON_TX = TRON_RECEIPT.id;
const hex = (bytes) => Buffer.from(bytes).toString('hex');

/** A wallet made for one test: its 20 address bytes, and a signer in the way an EVM or Tron wallet signs a message. */
function wallet() {
  const secret = secp256k1.utils.randomSecretKey();
  const hex20 = hex(keccak_256(secp256k1.getPublicKey(secret, false).subarray(1)).subarray(12));
  const sign = (chain, text) => {
    const message = new TextEncoder().encode(text);
    const lead = new TextEncoder().encode(`${chain === 'TRON' ? '\x19TRON Signed Message:\n' : '\x19Ethereum Signed Message:\n'}${message.length}`);
    const sig = secp256k1.sign(keccak_256(Buffer.concat([lead, message])), secret, { prehash: false, format: 'recovered' });
    return `0x${hex(sig.subarray(1))}${(27 + sig[0]).toString(16)}`;
  };
  return { hex20, evm: `0x${hex20}`, tron: hex20ToTronAddress(hex20), sign };
}

/** The saved Tron receipt, changed so that `from` paid this top-up's address. */
function receiptPaying(from, to = DEPOSIT) {
  const copy = structuredClone(TRON_RECEIPT);
  const pad = (address) => `${'0'.repeat(24)}${tronAddressToHex20(address)}`;
  const log = copy.log.find((l) => l.topics.length === 3);
  log.topics[1] = pad(from);
  log.topics[2] = pad(to);
  return copy;
}

const answer = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

async function world({ origin } = {}) {
  const { db } = await migratedDb();
  const route = {
    quote: async (request) => [DRY_TRON, FIRM_TRON].find((a) => a.quoteRequest.dry === request.dry),
    status: async () => ({ status: 'SUCCESS', updatedAt: T0.toISOString(), swapDetails: { originChainTxHashes: [{ hash: TRON_TX }], destinationChainTxHashes: [{ hash: DIGEST }], amountOut: '997887927' } }),
  };
  const deps = {
    db, orgId: 'acme', env: { NODE_ENV: 'test' }, now: () => T0, network: 'mainnet',
    readWallet: async () => WALLET,
    // What the route's solver delivered on Sui.
    readTransaction: async (digest) => (digest === DIGEST ? { digest, success: true, sender: SOLVER, timestampMs: T0.getTime(), balanceChanges: [{ address: WALLET, coinType: USDC, amount: '997887927' }, { address: SOLVER, coinType: USDC, amount: '-997887927' }], events: [] } : null),
    kyt: kytProviderFromEnv({ NODE_ENV: 'test' }, { now: () => T0 }),
    companyName: async () => 'Acme Trading Sdn. Bhd.', coinTypes: { USDC }, splashAddresses: [], signedPartners: new Set(),
    bookReader: async () => ({ pair: 'USDT_USDC', bid: parseRate('0.9998'), ask: parseRate('1.0002'), mid: parseRate('1'), deviationBps: 0n, source: 'deepbook', asOf: T0.toISOString() }),
    nearRoute: route,
    originReader: origin,
  };
  // The wallet unconverted money goes back to is one the business saved and proved first.
  await savedWallet(db, { chain: 'TRON', address: DRY_TRON.quoteRequest.refundTo });
  const ask = { channel: 'swap', route: 'near_intents', sourceChain: 'TRON', fromToken: 'USDT', amountIn: '1000000000', refundTo: DRY_TRON.quoteRequest.refundTo };
  const q = await quoteFunding(deps, ask);
  assert.equal(q.ok, true, JSON.stringify(q));
  const made = await createFundingIntent(deps, { ...ask, acceptedArrivesMinMinor: q.quote.arrivesMinMinor, declaration: { sourceOfFunds: 'business_revenue', ownFunds: true }, userId: 'u', clientKey: 'k-origin-0001' });
  assert.equal(made.ok, true, JSON.stringify(made));
  const near = { db, orgId: 'acme', network: 'mainnet', now: () => T0, route };
  const opened = await openNearDeposit(near, made.intent.id);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const prove = async (w, chain = 'TRON') => {
    const added = await addFundingSource(deps, 'u', { kind: 'wallet', chain, address: chain === 'TRON' ? w.tron : w.evm });
    assert.equal(added.ok, true, JSON.stringify(added));
    const challenge = await walletSourceChallenge(deps, added.source.id);
    assert.equal(challenge.ok, true, JSON.stringify(challenge));
    return { added, challenge, verify: (signature) => verifyWalletSource(deps, { userId: 'u', sourceId: added.source.id, challengeId: challenge.challenge.id, signature }) };
  };
  const stage = async () => (await nearTopUpStatus(near, made.intent.id)).stage;
  return { deps, id: made.intent.id, prove, stage, deposits: () => listWalletDeposits(deps) };
}

/** An origin reader over a model Tron node that holds one receipt. */
const tronReader = (receipt) => originReaderFromEnv({}, async (url, init) => {
  assert.match(String(url), /^https:\/\/api\.trongrid\.io\/walletsolidity\/gettransactioninfobyid$/);
  return answer(JSON.parse(init.body).value === TRON_TX ? receipt : {});
});

test('a signature names the wallet that made it, on EVM and on Tron', () => {
  // A published vector: ethers' documentation signs "Hello World" with its sample key.
  const published = Buffer.from('e0ed34fbbe927a58267ce2e8067a611c69869e20e731bc99187a8bc97058664c16de07f7660f06ce0985d1d8e063726783033fda59b307897f26a21392d62b3a1c', 'hex');
  assert.equal(recoverSignerHex20('EVM', new TextEncoder().encode('Hello World'), published), '14791697260e4c9a71f18484c9f997b308e59325');
  const w = wallet();
  const text = new TextEncoder().encode('Splashz funding source\nNonce: 1');
  const bytes = (sig) => Buffer.from(sig.slice(2), 'hex');
  assert.equal(signedByWallet('TRON', w.tron, text, bytes(w.sign('TRON', 'Splashz funding source\nNonce: 1'))), true);
  assert.equal(signedByWallet('EVM', w.evm, text, bytes(w.sign('EVM', 'Splashz funding source\nNonce: 1'))), true);
  // An EVM signature is not a Tron one, another wallet is not this one, another message is not this one.
  assert.equal(signedByWallet('TRON', w.tron, text, bytes(w.sign('EVM', 'Splashz funding source\nNonce: 1'))), false);
  assert.equal(signedByWallet('TRON', wallet().tron, text, bytes(w.sign('TRON', 'Splashz funding source\nNonce: 1'))), false);
  assert.equal(signedByWallet('TRON', w.tron, text, bytes(w.sign('TRON', 'Splashz funding source\nNonce: 2'))), false);
  // The same signature written with the other s is refused, and so is a short one.
  const sig = bytes(w.sign('TRON', 'Splashz funding source\nNonce: 1'));
  const n = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const flipped = Buffer.concat([sig.subarray(0, 32), Buffer.from((n - BigInt(`0x${hex(sig.subarray(32, 64))}`)).toString(16).padStart(64, '0'), 'hex'), Buffer.from([sig[64] === 27 ? 28 : 27])]);
  assert.equal(signedByWallet('TRON', w.tron, text, flipped), false);
  assert.equal(signedByWallet('TRON', w.tron, text, sig.subarray(0, 64)), false);
});

test('a real Solana transfer: who received, and the one wallet that paid', () => {
  const reading = readSplPayment(SOL_TX.result, SOLANA_MINTS.USDC, SOL_TX.recipient);
  assert.equal(reading.state, 'success');
  assert.equal(reading.received > 0n, true);
  assert.equal(reading.payers.length, 1);
  assert.equal(reading.payers[0].amount, reading.received);
  assert.notEqual(reading.payers[0].owner, SOL_TX.recipient);
  // Another coin, or another recipient, received nothing here.
  assert.equal(readSplPayment(SOL_TX.result, SOLANA_MINTS.USDT, SOL_TX.recipient).received, 0n);
  assert.equal(readSplPayment(SOL_TX.result, SOLANA_MINTS.USDC, '11111111111111111111111111111111').received, 0n);
  // Not final yet is not a failure; a failed transaction moved nothing.
  assert.deepEqual(readSplPayment(null, SOLANA_MINTS.USDC, SOL_TX.recipient), { state: 'not_final' });
  assert.deepEqual(readSplPayment({ ...SOL_TX.result, meta: { ...SOL_TX.result.meta, err: { InstructionError: [0, 'Custom'] } } }, SOLANA_MINTS.USDC, SOL_TX.recipient), { state: 'failed' });
});

test('the origin chain is read for the payer, and anything short of one payer is not a confirmation', async () => {
  const payer = wallet();
  const read = (receipt, txIds = [TRON_TX]) => tronReader(receipt)({ origin: 'TRON_USDT', depositAddress: DEPOSIT, txIds });
  const ok = await read(receiptPaying(payer.tron));
  assert.equal(ok.state, 'confirmed');
  assert.equal(ok.chain, 'TRON');
  assert.equal(ok.address, payer.tron);
  // The real receipt pays a stranger's address, not this top-up's.
  assert.equal((await read(TRON_RECEIPT)).state, 'unconfirmed');
  // Not final yet, a node that is down, and no transaction named: ask again.
  assert.equal((await read({})).state, 'pending');
  assert.equal((await read(receiptPaying(payer.tron), [])).state, 'pending');
  assert.equal((await originReaderFromEnv({}, async () => { throw new Error('down'); })({ origin: 'TRON_USDT', depositAddress: DEPOSIT, txIds: [TRON_TX] })).state, 'pending');
  // A transaction that did not succeed, and a thing that is not a transaction.
  assert.equal((await read({ ...receiptPaying(payer.tron), receipt: { result: 'OUT_OF_ENERGY' } })).state, 'unconfirmed');
  assert.equal((await read(receiptPaying(payer.tron), ['not-a-hash'])).state, 'unconfirmed');
  // A Transfer event from another contract names nobody.
  const forged = receiptPaying(payer.tron);
  forged.log.forEach((l) => { l.address = '00'.repeat(20); });
  assert.equal((await read(forged)).state, 'unconfirmed');

  // Solana: the same question, of a Solana node, about the real transfer.
  const asked = [];
  const sol = originReaderFromEnv({ SOLANA_RPC_URL: 'https://rpc.example.test' }, async (url, init) => {
    asked.push([String(url), JSON.parse(init.body)]);
    return answer({ jsonrpc: '2.0', id: 1, result: SOL_TX.result });
  });
  const paid = await sol({ origin: 'SOL_USDC', depositAddress: SOL_TX.recipient, txIds: [SOL_TX.signature] });
  assert.equal(paid.state, 'confirmed');
  assert.equal(paid.chain, 'SOLANA');
  assert.equal(asked[0][0], 'https://rpc.example.test');
  assert.equal(asked[0][1].params[1].commitment, 'finalized');
  // The node's answer must be about the transaction asked for, and must pay this address.
  assert.equal((await sol({ origin: 'SOL_USDC', depositAddress: SOL_TX.recipient, txIds: ['4'.repeat(88)] })).state, 'unconfirmed');
  assert.equal((await sol({ origin: 'SOL_USDC', depositAddress: '11111111111111111111111111111111', txIds: [SOL_TX.signature] })).state, 'unconfirmed');
  assert.equal((await sol({ origin: 'SOL_USDT', depositAddress: SOL_TX.recipient, txIds: [SOL_TX.signature] })).state, 'unconfirmed');
});

test('paid from a wallet the business has proven: it arrives and is not held', async () => {
  const payer = wallet();
  const w = await world({ origin: tronReader(receiptPaying(payer.tron)) });
  const proof = await w.prove(payer);
  // A signature from another wallet does not prove this one, and spends the message.
  assert.equal((await proof.verify(wallet().sign('TRON', proof.challenge.challenge.message))).code, 'bad_signature');
  const again = await walletSourceChallenge(w.deps, proof.added.source.id);
  const verified = await verifyWalletSource(w.deps, { userId: 'u', sourceId: proof.added.source.id, challengeId: again.challenge.id, signature: payer.sign('TRON', again.challenge.message) });
  assert.equal(verified.ok, true, JSON.stringify(verified));

  const settled = await settleNearDelivery(w.deps, w.id, recordDeposit);
  assert.equal(settled.origin.state, 'confirmed');
  assert.equal(settled.recorded, 1);
  const [deposit] = await w.deposits();
  assert.equal(deposit.status, 'cleared');
  assert.deepEqual(deposit.holdReasons, []);
  assert.equal(deposit.originChain, 'TRON');
  assert.equal(deposit.originAddress, payer.tron);
  assert.equal(await w.stage(), 'arrived');
  // Asked again, nothing is read or written twice.
  assert.deepEqual(await settleNearDelivery(w.deps, w.id, recordDeposit), { recorded: 0, origin: null });
  assert.equal((await w.deposits()).length, 1);
});

test('paid from a wallet nobody has proven: the payer is known, and it stays held', async () => {
  const stranger = wallet();
  const w = await world({ origin: tronReader(receiptPaying(stranger.tron)) });
  await settleNearDelivery(w.deps, w.id, recordDeposit);
  const [deposit] = await w.deposits();
  assert.equal(deposit.status, 'held');
  assert.deepEqual(deposit.holdReasons, ['source_unknown']);
  assert.equal(deposit.originAddress, stranger.tron);
  assert.equal(await w.stage(), 'checking');
});

test('paid from a wallet added but not yet proven: held, and proving it releases the money', async () => {
  const payer = wallet();
  const w = await world({ origin: tronReader(receiptPaying(payer.tron)) });
  const proof = await w.prove(payer);
  await settleNearDelivery(w.deps, w.id, recordDeposit);
  let [deposit] = await w.deposits();
  assert.equal(deposit.status, 'held');
  assert.deepEqual(deposit.holdReasons, ['source_unverified']);
  const verified = await proof.verify(payer.sign('TRON', proof.challenge.challenge.message));
  assert.equal(verified.ok, true, JSON.stringify(verified));
  [deposit] = await w.deposits();
  assert.equal(deposit.status, 'cleared');
  assert.equal(await w.stage(), 'arrived');
});

test('the origin is not final yet: held first, released when the chain confirms the payer', async () => {
  const payer = wallet();
  let receipt = {};
  const w = await world({ origin: (input) => tronReader(receipt)(input) });
  const proof = await w.prove(payer);
  assert.equal((await proof.verify(payer.sign('TRON', proof.challenge.challenge.message))).ok, true);
  const first = await settleNearDelivery(w.deps, w.id, recordDeposit);
  assert.equal(first.origin.state, 'pending');
  let [deposit] = await w.deposits();
  assert.equal(deposit.status, 'held');
  // Nobody's yet: the top-up names its saved wallet, but who paid is not known, so it clears nothing.
  assert.deepEqual(deposit.holdReasons, ['origin_unconfirmed']);
  assert.equal(await w.stage(), 'checking');
  // Tron finalises it.
  receipt = receiptPaying(payer.tron);
  const second = await settleNearDelivery(w.deps, w.id, recordDeposit);
  assert.equal(second.origin.state, 'confirmed');
  const all = await w.deposits();
  assert.equal(all.length, 1);
  assert.equal(all[0].id, deposit.id);
  assert.equal(all[0].status, 'cleared');
  assert.equal(all[0].originAddress, payer.tron);
  assert.equal(await w.stage(), 'arrived');
});

test('with no reader, or a payer the chain does not confirm, a proven wallet named on the top-up clears nothing', async () => {
  const payer = wallet();
  for (const origin of [undefined, tronReader(TRON_RECEIPT)]) {
    const w = await world({ origin });
    const proof = await w.prove(payer);
    assert.equal((await proof.verify(payer.sign('TRON', proof.challenge.challenge.message))).ok, true);
    await settleNearDelivery(w.deps, w.id, recordDeposit);
    const [deposit] = await w.deposits();
    assert.equal(deposit.status, 'held');
    assert.equal(deposit.holdReasons.includes('origin_unconfirmed'), true);
    assert.equal(deposit.originChain, 'SUI');
  }
});

test('an EVM wallet can be proven by its signature too', async () => {
  const w = await world();
  const payer = wallet();
  const proof = await w.prove(payer, 'EVM');
  assert.equal((await proof.verify(payer.sign('TRON', proof.challenge.challenge.message))).code, 'bad_signature');
  const again = await walletSourceChallenge(w.deps, proof.added.source.id);
  const verified = await verifyWalletSource(w.deps, { userId: 'u', sourceId: proof.added.source.id, challengeId: again.challenge.id, signature: payer.sign('EVM', again.challenge.message) });
  assert.equal(verified.ok, true, JSON.stringify(verified));
  assert.equal(verified.source.status, 'verified');
});
