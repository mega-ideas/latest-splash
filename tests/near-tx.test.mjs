/**
 * lib/funding/near-tx.ts and lib/server/near-relay.ts: the NEAR transaction
 * that hands passkey-signed key changes to intents.near, paid by Splash's gas
 * account. Keys here are made in the test and thrown away. Nothing reaches a
 * network: the NEAR node is a model that answers like the RPC docs show.
 *
 * Not checked here, and not yet checked anywhere: a transaction built this
 * way accepted by a real NEAR node. That is the first live key change.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { ed25519 } from '@noble/curves/ed25519.js';
import { fromBase58, toBase58 } from '@mysten/sui/utils';

import { functionCallTransaction, NearTxError, parseNearSecretKey, signTransaction } from '../lib/funding/near-tx.ts';
import { failureOf, intentsRelayFromEnv } from '../lib/server/near-relay.ts';

const seed = ed25519.utils.randomSecretKey();
const pub = ed25519.getPublicKey(seed);
const SECRET = `ed25519:${toBase58(Buffer.concat([seed, pub]))}`;
const BLOCK = Buffer.alloc(32, 7);

/** An independent reader of the bytes, written from NEAR's spec, to check the writer. */
function decode(buf) {
  let at = 0;
  const take = (n) => { const out = buf.subarray(at, at + n); at += n; return out; };
  const u32 = () => take(4).readUInt32LE();
  const u64 = () => take(8).readBigUInt64LE();
  const str = () => take(u32()).toString('utf8');
  const tx = {};
  tx.signerId = str();
  tx.keyType = take(1)[0];
  tx.publicKey = Buffer.from(take(32));
  tx.nonce = u64();
  tx.receiverId = str();
  tx.blockHash = Buffer.from(take(32));
  tx.actionCount = u32();
  tx.action = take(1)[0];
  tx.method = str();
  tx.args = take(u32()).toString('utf8');
  tx.gas = u64();
  const lo = u64();
  const hi = u64();
  tx.deposit = lo + (hi << 64n);
  tx.rest = buf.length - at;
  return { tx, at };
}

test('a NEAR secret key is read as NEAR tools write it, and a bad one is refused', () => {
  const key = parseNearSecretKey(SECRET);
  assert.deepEqual(Buffer.from(key.publicKey), Buffer.from(pub));
  assert.equal(key.publicKeyText, `ed25519:${toBase58(pub)}`);
  assert.deepEqual(Buffer.from(parseNearSecretKey(`ed25519:${toBase58(seed)}`).publicKey), Buffer.from(pub), 'a bare 32-byte seed');
  const other = ed25519.getPublicKey(ed25519.utils.randomSecretKey());
  assert.throws(() => parseNearSecretKey(`ed25519:${toBase58(Buffer.concat([seed, other]))}`), NearTxError, 'halves that do not match');
  assert.throws(() => parseNearSecretKey('secp256k1:abc'), NearTxError);
  assert.throws(() => parseNearSecretKey('ed25519:0OIl'), NearTxError);
});

test('one function call is written as a TransactionV0, field by field, and signed over its sha256', () => {
  const key = parseNearSecretKey(SECRET);
  const args = new TextEncoder().encode(JSON.stringify({ signed: [{ standard: 'webauthn' }] }));
  const bytes = Buffer.from(functionCallTransaction({ signerId: 'splash-gas.near', publicKey: key.publicKey, nonce: 42n, receiverId: 'intents.near', blockHash: BLOCK, methodName: 'execute_intents', args, gas: 100_000_000_000_000n, deposit: 0n }));
  // A V0 has no version byte: it starts with the signer id's length, so its second byte is 0.
  assert.equal(bytes[1], 0);
  const { tx } = decode(bytes);
  assert.deepEqual(
    [tx.signerId, tx.keyType, tx.nonce, tx.receiverId, tx.actionCount, tx.action, tx.method, tx.gas, tx.deposit, tx.rest],
    ['splash-gas.near', 0, 42n, 'intents.near', 1, 2, 'execute_intents', 100_000_000_000_000n, 0n, 0],
  );
  assert.deepEqual(tx.publicKey, Buffer.from(pub));
  assert.deepEqual(tx.blockHash, BLOCK);
  assert.deepEqual(JSON.parse(tx.args), { signed: [{ standard: 'webauthn' }] });
  // u128 deposits are written low half first.
  const withDeposit = decode(Buffer.from(functionCallTransaction({ signerId: 'a.near', publicKey: key.publicKey, nonce: 1n, receiverId: 'intents.near', blockHash: BLOCK, methodName: 'm', args: new Uint8Array(), gas: 1n, deposit: (1n << 64n) + 5n }))).tx;
  assert.equal(withDeposit.deposit, (1n << 64n) + 5n);

  const signed = signTransaction(bytes, key);
  const all = Buffer.from(signed.signedBase64, 'base64');
  assert.deepEqual(all.subarray(0, bytes.length), bytes);
  assert.equal(all[bytes.length], 0, 'ed25519 signature type');
  const signature = all.subarray(bytes.length + 1);
  assert.equal(signature.length, 64);
  const digest = createHash('sha256').update(bytes).digest();
  assert.equal(ed25519.verify(signature, digest, pub), true);
  assert.equal(signed.hash, toBase58(digest), 'the transaction id is the base58 sha256 of the unsigned bytes');
});

test('nothing out of range is written', () => {
  const key = parseNearSecretKey(SECRET);
  const ok = { signerId: 'a.near', publicKey: key.publicKey, nonce: 1n, receiverId: 'intents.near', blockHash: BLOCK, methodName: 'execute_intents', args: new Uint8Array(), gas: 1n, deposit: 0n };
  for (const bad of [{ signerId: 'A.NEAR' }, { receiverId: '' }, { nonce: 0n }, { nonce: 1n << 64n }, { gas: 0n }, { deposit: -1n }, { deposit: 1n << 128n }, { blockHash: Buffer.alloc(31) }, { methodName: 'bad method' }]) {
    assert.throws(() => functionCallTransaction({ ...ok, ...bad }), NearTxError, JSON.stringify(Object.keys(bad)));
  }
});

const answer = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

function node(sendResult, permission = { FunctionCall: { receiver_id: 'intents.near', method_names: ['execute_intents'] } }) {
  const calls = [];
  const fetcher = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    if (body.method === 'query') return answer({ jsonrpc: '2.0', id: body.id, result: { nonce: 41, permission, block_height: 1, block_hash: toBase58(BLOCK) } });
    if (body.method === 'send_tx') return answer(typeof sendResult === 'function' ? sendResult(body) : sendResult);
    return answer({ error: { name: 'UNKNOWN' } });
  };
  return { calls, fetcher };
}

test('the relay: off without both settings, and a key it cannot read is off too', () => {
  assert.equal(intentsRelayFromEnv({}), null);
  assert.equal(intentsRelayFromEnv({ NEAR_RELAYER_ACCOUNT_ID: 'splash-gas.near' }), null);
  assert.equal(intentsRelayFromEnv({ NEAR_RELAYER_ACCOUNT_ID: 'splash-gas.near', NEAR_RELAYER_PRIVATE_KEY: 'not-a-key' }), null);
  assert.notEqual(intentsRelayFromEnv({ NEAR_RELAYER_ACCOUNT_ID: 'splash-gas.near', NEAR_RELAYER_PRIVATE_KEY: SECRET }), null);
});

test('the relay sends execute_intents to intents.near with the next nonce, no deposit, and the signed messages as they are', async () => {
  const signed = [{ standard: 'webauthn', payload: '{"intents":[]}', public_key: 'p256:x', signature: 'p256:y', client_data_json: '{}', authenticator_data: 'AA' }];
  const n = node({ jsonrpc: '2.0', id: 'splash', result: { status: { SuccessValue: '' }, receipts_outcome: [{ outcome: { status: { SuccessValue: '' } } }] } });
  const relay = intentsRelayFromEnv({ NEAR_RELAYER_ACCOUNT_ID: 'splash-gas.near', NEAR_RELAYER_PRIVATE_KEY: SECRET, NEAR_RPC_URL: 'https://rpc.example' }, n.fetcher);
  const { txHash } = await relay.execute(signed);
  assert.deepEqual(n.calls.map((c) => [c.url, c.body.method]), [['https://rpc.example', 'query'], ['https://rpc.example', 'send_tx']]);
  assert.deepEqual(n.calls[0].body.params, { request_type: 'view_access_key', finality: 'optimistic', account_id: 'splash-gas.near', public_key: `ed25519:${toBase58(pub)}` });
  const sent = Buffer.from(n.calls[1].body.params.signed_tx_base64, 'base64');
  const { tx, at } = decode(sent.subarray(0, sent.length - 65));
  assert.equal(at, sent.length - 65);
  assert.deepEqual([tx.signerId, tx.nonce, tx.receiverId, tx.method, tx.deposit], ['splash-gas.near', 42n, 'intents.near', 'execute_intents', 0n]);
  assert.deepEqual(tx.blockHash, BLOCK);
  assert.deepEqual(JSON.parse(tx.args), { signed });
  assert.equal(n.calls[1].body.params.wait_until, 'EXECUTED_OPTIMISTIC');
  assert.equal(txHash, toBase58(createHash('sha256').update(sent.subarray(0, sent.length - 65)).digest()));
  assert.deepEqual(Buffer.from(fromBase58(txHash)).length, 32);
});

test('the relay tells a refusal (nothing happened) from a lost answer (read the contract)', async () => {
  const env = { NEAR_RELAYER_ACCOUNT_ID: 'splash-gas.near', NEAR_RELAYER_PRIVATE_KEY: SECRET };
  // The contract panicked in its receipt.
  const panicked = node({ jsonrpc: '2.0', id: 'splash', result: { status: { SuccessValue: '' }, receipts_outcome: [{ outcome: { status: { Failure: { ActionError: { kind: { FunctionCallError: { ExecutionError: 'public key doesn\'t exist' } } } } } } }] } });
  await assert.rejects(() => intentsRelayFromEnv(env, panicked.fetcher).execute([]), (e) => e instanceof NearTxError && e.code === 'tx_failed');
  // The node called the transaction invalid.
  const invalid = node({ jsonrpc: '2.0', id: 'splash', error: { name: 'HANDLER_ERROR', cause: { name: 'INVALID_TRANSACTION', info: { InvalidTransaction: { InvalidNonce: {} } } } } });
  await assert.rejects(() => intentsRelayFromEnv(env, invalid.fetcher).execute([]), (e) => e.code === 'tx_failed');
  // The node timed out waiting: it may have run.
  const timeout = node({ jsonrpc: '2.0', id: 'splash', error: { name: 'HANDLER_ERROR', cause: { name: 'TIMEOUT_ERROR' } } });
  await assert.rejects(() => intentsRelayFromEnv(env, timeout.fetcher).execute([]), (e) => e.code === 'relay_unavailable');
  // No answer at all.
  await assert.rejects(() => intentsRelayFromEnv(env, async () => { throw new Error('down'); }).execute([]), (e) => e.code === 'relay_unavailable');
  assert.equal(failureOf({ status: { SuccessValue: '' }, receipts_outcome: [] }), null);
});

test('the relay uses only a gas key limited to intents.near / execute_intents', async () => {
  const env = { NEAR_RELAYER_ACCOUNT_ID: 'splash-gas.near', NEAR_RELAYER_PRIVATE_KEY: SECRET };
  const ok = { jsonrpc: '2.0', id: 'splash', result: { status: { SuccessValue: '' }, receipts_outcome: [] } };
  for (const permission of ['FullAccess', { FunctionCall: { receiver_id: 'wrap.near', method_names: [] } }, { FunctionCall: { receiver_id: 'intents.near', method_names: ['ft_withdraw'] } }]) {
    const n = node(ok, permission);
    await assert.rejects(() => intentsRelayFromEnv(env, n.fetcher).execute([]), (e) => e.code === 'tx_failed' && /not limited/.test(e.message));
    assert.deepEqual(n.calls.map((c) => c.body.method), ['query'], 'nothing sent');
  }
  // Any method on intents.near (an empty list) is allowed by NEAR's rules and accepted.
  const any = node(ok, { FunctionCall: { receiver_id: 'intents.near', method_names: [] } });
  assert.ok((await intentsRelayFromEnv(env, any.fetcher).execute([])).txHash);
});
