/**
 * Native TRX on Tron and native SOL on Solana, taken through NEAR Intents as
 * coins whose price moves (Sky, 20 Dec 2026), and the readers that name who
 * paid: a final transaction, straight to this top-up's address, one signer,
 * who is the payer. Anything else stays held. Nothing reaches a network:
 * every node is a model.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildOneClickQuoteRequest } from '../lib/funding/near-intents.ts';
import { ONE_CLICK_ASSETS, PRICE_EXPOSED_LIMITS, oneClickOriginOf, originById } from '../lib/funding/near-origins.ts';
import { readSolTransfer } from '../lib/funding/solana-origin.ts';
import { readTrxTransfer, tronAddressToHex20 } from '../lib/funding/tron.ts';
import { originReaderFromEnv } from '../lib/server/funding-near-origin.ts';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const WALLET = `0x${'a'.repeat(64)}`;

// ─── The catalogue ─────────────────────────────────────────────────────────

test('TRX and SOL are the route\'s own native ids, volatile, under the 5,000 USDC cap', () => {
  // Copied from GET /v0/tokens (20 Dec 2026): blockchain tron / sol, no contract.
  assert.equal(ONE_CLICK_ASSETS.TRON_TRX.assetId, 'nep141:tron.omft.near');
  assert.equal(ONE_CLICK_ASSETS.SOL_SOL.assetId, 'nep141:sol.omft.near');
  assert.deepEqual([originById('TRON_TRX').kind, originById('SOL_SOL').kind], ['volatile', 'volatile']);
  assert.deepEqual([originById('TRON_TRX').decimals, originById('SOL_SOL').decimals], [6, 9]);
  assert.equal(oneClickOriginOf('tron', 'trx').id, 'TRON_TRX');
  assert.equal(oneClickOriginOf('SOLANA', 'SOL').id, 'SOL_SOL');
  assert.equal(PRICE_EXPOSED_LIMITS.volatile.maxOutMinor, 5_000n * 1_000_000n);
  // A memecoin is not on the list under any chain.
  for (const [chain, token] of [['ROBINHOOD', 'PONS'], ['ROBINHOOD', 'CASHCAT'], ['SOLANA', 'BONK'], ['TRON', 'SUN']]) {
    assert.equal(oneClickOriginOf(chain, token), null, `${token} on ${chain}`);
  }
  const sent = buildOneClickQuoteRequest({ dry: true, origin: 'SOL_SOL', amountIn: 10n ** 9n, recipient: WALLET, refundTo: 'So11111111111111111111111111111111111111112', slippageBps: 300, deadline: new Date(NOW.getTime() + 30 * 60_000), now: NOW });
  assert.equal(sent.originAsset, 'nep141:sol.omft.near');
  assert.equal(sent.swapType, 'EXACT_INPUT');
  assert.equal(sent.destinationAsset, ONE_CLICK_ASSETS.SUI_USDC.assetId);
});

// ─── Tron ──────────────────────────────────────────────────────────────────

const DEPOSIT_TRON = 'TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW';
const PAYER_TRON = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const TRON_TX = 'ab'.repeat(32);
const hex41 = (address) => `41${tronAddressToHex20(address)}`;

function trxTx(patch = {}, contractPatch = {}) {
  return {
    txID: TRON_TX,
    ret: [{ contractRet: 'SUCCESS' }],
    signature: ['sig'],
    raw_data: {
      contract: [{
        type: 'TransferContract',
        parameter: { value: { owner_address: hex41(PAYER_TRON), to_address: hex41(DEPOSIT_TRON), amount: 25_000_000 } },
        ...contractPatch,
      }],
    },
    ...patch,
  };
}

function tronNode(answer) {
  const asked = [];
  const fetcher = async (url, init) => {
    asked.push([String(url), JSON.parse(init.body)]);
    return new Response(JSON.stringify(answer), { status: 200 });
  };
  return { fetcher, asked };
}

test('a TRX transfer is read as one TransferContract, signed once, straight to the deposit address', () => {
  assert.deepEqual(readTrxTransfer(trxTx()), { state: 'success', txId: TRON_TX, from: PAYER_TRON, to: DEPOSIT_TRON, amount: 25_000_000n });
  assert.equal(readTrxTransfer({}).state, 'not_final', 'a solidity node has nothing until it is final');
  assert.equal(readTrxTransfer(trxTx({ ret: [{ contractRet: 'REVERT' }] })).state, 'failed');
  assert.equal(readTrxTransfer(trxTx({ signature: ['a', 'b'] })).state, 'not_direct', 'two keys signed');
  assert.equal(readTrxTransfer(trxTx({}, { Permission_id: 2 })).state, 'not_direct', 'a shared permission signed');
  assert.equal(readTrxTransfer(trxTx({}, { type: 'TriggerSmartContract' })).state, 'not_direct', 'a contract call, not a transfer');
  assert.equal(readTrxTransfer(trxTx({ raw_data: { contract: [trxTx().raw_data.contract[0], trxTx().raw_data.contract[0]] } })).state, 'not_direct');
  assert.equal(readTrxTransfer(trxTx({}, { parameter: { value: { owner_address: hex41(PAYER_TRON), to_address: hex41(DEPOSIT_TRON), amount: 0 } } })).state, 'not_direct');
});

test('the TRX reader asks the solidity node and names the payer, or holds', async () => {
  const read = (answer, depositAddress = DEPOSIT_TRON) => {
    const node = tronNode(answer);
    return { node, reading: originReaderFromEnv({}, node.fetcher)({ origin: 'TRON_TRX', depositAddress, txIds: [TRON_TX] }) };
  };
  const ok = read(trxTx());
  assert.deepEqual(await ok.reading, { state: 'confirmed', chain: 'TRON', address: PAYER_TRON, amountIn: 25_000_000n, txIds: [TRON_TX], transfers: [{ txId: TRON_TX, logIndex: -1 }] });
  assert.equal(ok.node.asked[0][0], 'https://api.trongrid.io/walletsolidity/gettransactionbyid');
  assert.deepEqual(ok.node.asked[0][1], { value: TRON_TX, visible: false });
  assert.equal((await read({}).reading).state, 'pending', 'not final yet');
  assert.equal((await read(trxTx(), PAYER_TRON).reading).state, 'unconfirmed', 'paid another address');
  assert.equal((await read(trxTx({ txID: 'cd'.repeat(32) })).reading).state, 'unconfirmed', 'about another transaction');
  assert.equal((await read(trxTx({ signature: ['a', 'b'] })).reading).state, 'unconfirmed', 'more than one signer: held');
  // USDT on Tron still reads its TRC-20 receipt, not this.
  const usdt = tronNode({});
  await originReaderFromEnv({}, usdt.fetcher)({ origin: 'TRON_USDT', depositAddress: DEPOSIT_TRON, txIds: [TRON_TX] });
  assert.match(usdt.asked[0][0], /gettransactioninfobyid$/);
});

// ─── Solana ────────────────────────────────────────────────────────────────

const DEPOSIT_SOL = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const PAYER_SOL = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const OTHER_SOL = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T';
const SIG = '5'.repeat(88);

function solTx({ signers = [PAYER_SOL], lamports = 2_000_000_000, source = PAYER_SOL, err = null, delta = lamports, extra = [] } = {}) {
  const keys = [...new Set([...signers, DEPOSIT_SOL, OTHER_SOL, '11111111111111111111111111111111'])].map((pubkey) => ({ pubkey, signer: signers.includes(pubkey), writable: true }));
  const at = keys.findIndex((k) => k.pubkey === DEPOSIT_SOL);
  const pre = keys.map(() => 10_000_000_000);
  const post = pre.map((b, i) => (i === at ? b + delta : b));
  return {
    meta: { err, preBalances: pre, postBalances: post, preTokenBalances: [], postTokenBalances: [] },
    transaction: {
      signatures: [SIG],
      message: {
        accountKeys: keys,
        instructions: [
          { program: 'compute-budget', programId: 'ComputeBudget111111111111111111111111111111', parsed: { type: 'setComputeUnitPrice', info: {} } },
          { program: 'system', programId: '11111111111111111111111111111111', parsed: { type: 'transfer', info: { source, destination: DEPOSIT_SOL, lamports } } },
          ...extra,
        ],
      },
    },
  };
}

test('a SOL transfer is read from System Program transfers by the one signer, and the balances must agree', () => {
  assert.deepEqual(readSolTransfer(solTx(), DEPOSIT_SOL), { state: 'success', from: PAYER_SOL, received: 2_000_000_000n });
  assert.equal(readSolTransfer(null, DEPOSIT_SOL).state, 'not_final');
  assert.equal(readSolTransfer(solTx({ err: { InstructionError: [1, 'Custom'] } }), DEPOSIT_SOL).state, 'failed');
  assert.equal(readSolTransfer(solTx({ signers: [PAYER_SOL, OTHER_SOL] }), DEPOSIT_SOL).state, 'not_direct', 'two signers');
  assert.equal(readSolTransfer(solTx({ source: OTHER_SOL }), DEPOSIT_SOL).state, 'not_direct', 'from an account that did not sign');
  assert.equal(readSolTransfer(solTx({ delta: 1 }), DEPOSIT_SOL).state, 'not_direct', 'balances disagree');
  assert.equal(readSolTransfer(solTx(), OTHER_SOL).state, 'not_direct', 'nothing to that address');
  // SOL passed on inside another program's call is not a direct transfer.
  const viaProgram = solTx();
  viaProgram.transaction.message.instructions[1] = { programId: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', data: 'x', accounts: [] };
  assert.equal(readSolTransfer(viaProgram, DEPOSIT_SOL).state, 'not_direct');
  // Keys without signer flags (not jsonParsed) cannot name a signer.
  const bare = solTx();
  bare.transaction.message.accountKeys = bare.transaction.message.accountKeys.map((k) => k.pubkey);
  assert.equal(readSolTransfer(bare, DEPOSIT_SOL).state, 'not_direct');
});

test('the SOL reader asks for the finalized transaction and names the payer, or holds', async () => {
  const read = (result) => {
    const asked = [];
    const fetcher = async (_url, init) => {
      asked.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200 });
    };
    return { asked, reading: originReaderFromEnv({}, fetcher)({ origin: 'SOL_SOL', depositAddress: DEPOSIT_SOL, txIds: [SIG] }) };
  };
  const ok = read(solTx());
  assert.deepEqual(await ok.reading, { state: 'confirmed', chain: 'SOLANA', address: PAYER_SOL, amountIn: 2_000_000_000n, txIds: [SIG], transfers: [{ txId: SIG, logIndex: -1 }] });
  assert.equal(ok.asked[0].method, 'getTransaction');
  assert.equal(ok.asked[0].params[1].commitment, 'finalized');
  assert.equal(ok.asked[0].params[1].encoding, 'jsonParsed');
  assert.equal((await read(null).reading).state, 'pending', 'not final yet');
  assert.equal((await read(solTx({ signers: [PAYER_SOL, OTHER_SOL] })).reading).state, 'unconfirmed', 'two signers: held');
  const other = solTx();
  other.transaction.signatures = ['6'.repeat(88)];
  assert.equal((await read(other).reading).state, 'unconfirmed', 'about another transaction');
});
