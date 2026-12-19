/**
 * The receiving account's passkey rules (lib/funding/intents-account.ts).
 * The first test is NEAR's own published example; the rest use a key made
 * here and thrown away, signing the way a browser's passkey does. Nothing
 * reaches a network.
 */
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';

import { fromBase58 } from '@mysten/sui/utils';

import { hasDuplicateKeys, IntentsAccountError, intentsAccountOfP256, isKeyChangePayload, isOwnershipPayload, keyChangePayload, ownershipPayload, p256KeyText, p256RawKey, readPasskeyAssertion, versionedNonce, webauthnChallenge } from '../lib/funding/intents-account.ts';

const sha = (b) => createHash('sha256').update(b).digest();
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const NOW = new Date('2026-12-19T08:00:00.000Z');

/** A passkey for one test: its key, and an assertion the way an authenticator makes one. */
function passkey(rpId = 'localhost') {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const raw = Buffer.concat([Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  const assert_ = (payload, over = {}) => {
    const client = Buffer.from(JSON.stringify({ type: over.type ?? 'webauthn.get', challenge: over.challenge ?? webauthnChallenge(payload), origin: over.origin ?? 'http://localhost:3001', crossOrigin: over.crossOrigin ?? false }));
    const authData = Buffer.concat([sha(over.rpId ?? rpId), Buffer.from([over.flags ?? 0x05]), Buffer.from([0, 0, 0, 1])]);
    let sig = sign('sha256', Buffer.concat([authData, sha(client)]), { key: privateKey, dsaEncoding: over.der === false ? 'ieee-p1363' : 'der' });
    if (over.highS) {
      // The same signature, written with the higher s (bare form).
      const p1363 = sign('sha256', Buffer.concat([authData, sha(client)]), { key: privateKey, dsaEncoding: 'ieee-p1363' });
      let s = BigInt(`0x${p1363.subarray(32).toString('hex')}`);
      if (s <= N / 2n) s = N - s;
      Buffer.from(s.toString(16).padStart(64, '0'), 'hex').copy(p1363, 32);
      sig = p1363;
    }
    return { clientDataJSON: client.toString('base64url'), authenticatorData: authData.toString('base64url'), signature: sig.toString('base64url') };
  };
  return { raw, account: intentsAccountOfP256(raw), assertion: assert_ };
}

test('the account a passkey controls, by NEAR\'s own published example', () => {
  const key = fromBase58('2V8Np9vGqLiwVZ8qmMmpkxU7CTRqje4WtwFeLimSwuuyF1rddQK5fELiMgxUnYbVjbZHCNnGc6fAe4JeDcVxgj3Q');
  assert.equal(intentsAccountOfP256(key), '0x3602b546589a8fcafdce7fad64a46f91db0e4d50');
  assert.equal(p256KeyText(key), 'p256:2V8Np9vGqLiwVZ8qmMmpkxU7CTRqje4WtwFeLimSwuuyF1rddQK5fELiMgxUnYbVjbZHCNnGc6fAe4JeDcVxgj3Q');
  // The same key however it is written: bare, with its 04 prefix, or compressed (as Splash stores a passkey).
  const compressed = Uint8Array.from([2 + (key[63] & 1), ...key.subarray(0, 32)]);
  assert.deepEqual([...p256RawKey(compressed)], [...key]);
  assert.equal(intentsAccountOfP256(Uint8Array.from([4, ...key])), '0x3602b546589a8fcafdce7fad64a46f91db0e4d50');
  assert.throws(() => p256RawKey(new Uint8Array(64).fill(1)), IntentsAccountError);
  assert.throws(() => p256RawKey(new Uint8Array(20)), IntentsAccountError);
});

test('the nonce carries the salt, the deadline and the start time where the contract reads them', () => {
  const deadline = new Date(NOW.getTime() + 240_000);
  const nonce = Buffer.from(versionedNonce({ saltHex: '252812b3', deadline, start: NOW, random: new Uint8Array(7).fill(9) }), 'base64');
  assert.equal(nonce.length, 32);
  assert.equal(nonce.subarray(0, 5).toString('hex'), '5628f6c600');
  assert.equal(nonce.subarray(5, 9).toString('hex'), '252812b3');
  assert.equal(nonce.readBigUInt64LE(9), BigInt(deadline.getTime()) * 1_000_000n);
  assert.equal(nonce.readBigInt64LE(17), BigInt(NOW.getTime()) * 1_000_000n);
  assert.equal(nonce.subarray(25).toString('hex'), '09'.repeat(7));
  assert.throws(() => versionedNonce({ saltHex: 'zz', deadline, start: NOW, random: new Uint8Array(7) }), IntentsAccountError);
});

test('the proof of ownership has no actions, and nothing with an action passes for one', () => {
  const k = passkey();
  const payload = ownershipPayload({ accountId: k.account, saltHex: '252812b3', now: NOW, random: new Uint8Array(7).fill(1) });
  assert.deepEqual(JSON.parse(payload).intents, []);
  assert.equal(isOwnershipPayload(payload, k.account, NOW), true);
  const p = JSON.parse(payload);
  assert.equal(isOwnershipPayload(JSON.stringify({ ...p, intents: [{ intent: 'transfer', receiver_id: 'thief.near', tokens: {} }] }), k.account, NOW), false);
  assert.equal(isOwnershipPayload(JSON.stringify({ ...p, extra: 1 }), k.account, NOW), false);
  assert.equal(isOwnershipPayload(JSON.stringify({ ...p, verifying_contract: 'other.near' }), k.account, NOW), false);
  assert.equal(isOwnershipPayload(payload, passkey().account, NOW), false);
  // Late, or dated too far ahead.
  assert.equal(isOwnershipPayload(payload, k.account, new Date(NOW.getTime() + 10 * 60_000)), false);
  assert.equal(isOwnershipPayload(payload, k.account, new Date(NOW.getTime() - 60 * 60_000)), false);
  assert.equal(isOwnershipPayload('not json', k.account, NOW), false);
});

test('a passkey\'s answer is taken only when it is this key, this payload, this site, and the person was verified', () => {
  const k = passkey();
  const payload = ownershipPayload({ accountId: k.account, saltHex: '252812b3', now: NOW, random: new Uint8Array(7).fill(2) });
  const read = (assertion, over = {}) => readPasskeyAssertion({ payload: over.payload ?? payload, publicKey: over.key ?? k.raw, rpId: over.rpId ?? 'localhost', assertion });
  const signed = read(k.assertion(payload));
  assert.equal(signed.standard, 'webauthn');
  assert.equal(signed.payload, payload);
  assert.equal(signed.public_key, p256KeyText(k.raw));
  assert.equal(JSON.parse(signed.client_data_json).challenge, webauthnChallenge(payload));
  // Always the lower s, whichever the authenticator gave, in DER or bare.
  for (const over of [{}, { der: false }, { highS: true }]) {
    const s = BigInt(`0x${Buffer.from(fromBase58(read(k.assertion(payload, over)).signature.slice(5))).subarray(32).toString('hex')}`);
    assert.equal(s <= N / 2n, true);
  }
  const refused = (fn) => assert.throws(fn, (e) => e instanceof IntentsAccountError && e.code === 'bad_assertion');
  refused(() => read(k.assertion(payload), { key: passkey().raw }));
  refused(() => read(k.assertion(payload), { payload: payload.replace('"intents":[]', '"intents":[{"intent":"transfer"}]') }));
  refused(() => read(k.assertion(payload, { challenge: 'AAAA' })));
  refused(() => read(k.assertion(payload, { type: 'webauthn.create' })));
  refused(() => read(k.assertion(payload, { origin: 'https://evil.example' })));
  refused(() => read(k.assertion(payload, { origin: 'http://splashz.xyz' }), { rpId: 'splashz.xyz' }));
  refused(() => read(k.assertion(payload, { crossOrigin: true })));
  refused(() => read(k.assertion(payload, { rpId: 'evil.example' })));
  refused(() => read(k.assertion(payload, { flags: 0x01 })));
  refused(() => read({ clientDataJSON: '!!', authenticatorData: '', signature: '' }));
  // A subdomain of the site the passkey belongs to is the same site.
  const site = passkey('splashz.xyz');
  const p2 = ownershipPayload({ accountId: site.account, saltHex: '252812b3', now: NOW, random: new Uint8Array(7).fill(3) });
  assert.equal(readPasskeyAssertion({ payload: p2, publicKey: site.raw, rpId: 'splashz.xyz', assertion: site.assertion(p2, { origin: 'https://app.splashz.xyz' }) }).standard, 'webauthn');
});

test('a key change is one add or remove of one passkey key, for this account, in time, and nothing else', () => {
  const raw = (() => { const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' }); return Buffer.concat([Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]); })();
  const account = intentsAccountOfP256(raw);
  const keyText = p256KeyText(raw);
  const now = new Date('2026-12-19T03:00:00.000Z');
  const payload = keyChangePayload({ accountId: account, saltHex: '252812b3', now, random: Buffer.alloc(7, 1), change: { action: 'add', keyText } });
  assert.deepEqual(JSON.parse(payload).intents, [{ intent: 'add_public_key', public_key: keyText }]);
  const expect = { accountId: account, change: { action: 'add', keyText }, now };
  assert.equal(isKeyChangePayload(payload, expect), true);
  assert.equal(isKeyChangePayload(payload, { ...expect, change: { action: 'remove', keyText } }), false);
  assert.equal(isKeyChangePayload(payload, { ...expect, accountId: `0x${'11'.repeat(20)}` }), false);
  assert.equal(isKeyChangePayload(payload, { ...expect, now: new Date(now.getTime() + 5 * 60_000) }), false, 'out of time');
  const p = JSON.parse(payload);
  const changed = (fn) => { const c = structuredClone(p); fn(c); return JSON.stringify(c); };
  for (const fn of [
    (c) => c.intents.push({ intent: 'transfer', receiver_id: 'thief.near', tokens: { 'nep141:x': '1' } }),
    (c) => { c.intents[0].public_key = 'p256:' + '2'.repeat(88); },
    (c) => { c.intents[0].extra = 1; },
    (c) => { c.intents = []; },
    (c) => { c.verifying_contract = 'other.near'; },
  ]) assert.equal(isKeyChangePayload(changed(fn), expect), false);
  const removal = keyChangePayload({ accountId: account, saltHex: '252812b3', now, random: Buffer.alloc(7, 2), change: { action: 'remove', keyText } });
  assert.deepEqual(JSON.parse(removal).intents, [{ intent: 'remove_public_key', public_key: keyText }]);
  assert.throws(() => keyChangePayload({ accountId: account, saltHex: '252812b3', now, random: Buffer.alloc(7), change: { action: 'add', keyText: 'ed25519:abc' } }), IntentsAccountError);
});

test('a message that names a key twice in one object is refused: two parsers could read it two ways', () => {
  assert.equal(hasDuplicateKeys('{"a":1,"b":{"c":[1,{"d":"x\\"}"}]}}'), false);
  assert.equal(hasDuplicateKeys('{"a":1,"a":2}'), true);
  assert.equal(hasDuplicateKeys('{"a":[{"x":1},{"y":{"z":1,"z":2}}]}'), true);
  assert.equal(hasDuplicateKeys('{"a\\u0062":1,"ab":2}'), true, 'escapes are read as the contract reads them');
  assert.equal(hasDuplicateKeys('[{"a":1},{"a":1}]'), false, 'the same key in two objects is fine');
  const raw = (() => { const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' }); return Buffer.concat([Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]); })();
  const account = intentsAccountOfP256(raw);
  const keyText = p256KeyText(raw);
  const now = new Date('2026-12-19T03:00:00.000Z');
  const payload = keyChangePayload({ accountId: account, saltHex: '252812b3', now, random: Buffer.alloc(7, 3), change: { action: 'add', keyText } });
  const twice = payload.replace('"signer_id"', '"signer_id":"thief.near","signer_id"');
  assert.equal(isKeyChangePayload(twice, { accountId: account, change: { action: 'add', keyText }, now }), false);
});
