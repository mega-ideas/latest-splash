/**
 * The receiving account (lib/server/funding-receiving.ts): a business's own
 * account at NEAR Intents, opened and moved out of with one passkey.
 *
 * PGlite with every migration. The move quote and the move itself are the
 * live route's own answers of 2026-12-19, saved (for a throwaway account
 * whose key was never stored). Where a test needs the route to answer for
 * this test's own passkey, a model route answers in the same shape and the
 * test says so. Passkeys are P-256 keys made in the test, signing the way an
 * authenticator does, and thrown away. Nothing reaches a network.
 */
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';

import { eq } from 'drizzle-orm';

import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils';

import { savedWallet } from './helpers/saved-wallet.mjs';
import { migratedDb } from './helpers/store-db.mjs';
import * as schema from '../lib/db/schema.ts';
import { kytProviderFromEnv } from '../lib/compliance/kyt.ts';
import { SUI_CCTP_MAINNET } from '../lib/funding/cctp-sui-mint.ts';
import { intentsAccountOfP256, p256KeyText, webauthnChallenge } from '../lib/funding/intents-account.ts';
import { NearTxError } from '../lib/funding/near-tx.ts';
import { enrolPasskey, revokePasskey } from '../lib/auth/passkey.ts';
import { ONE_CLICK_ASSETS, parseOneClickQuote } from '../lib/funding/near-intents.ts';
import { verifyOneClickQuote } from '../lib/funding/near-intents-signature.ts';
import { isReceivingMovePayload, readReceivingAddresses, reusableAddressesOfList } from '../lib/funding/receiving-account.ts';
import { hex20ToTronAddress, tronAddressToHex20 } from '../lib/funding/tron.ts';
import { nearTopUpStatus, openNearDeposit } from '../lib/server/funding-near.ts';
import { originReaderFromEnv, settleNearDelivery } from '../lib/server/funding-near-origin.ts';
import { approveReceivingMove, openReceivingAccount, prepareReceivingMove, receivingFromEnv, receivingProof, receivingState } from '../lib/server/funding-receiving.ts';
import { approveReceivingKeyChange, prepareReceivingKeyChange, requestReceivingKey } from '../lib/server/funding-receiving-keys.ts';
import { parseRate } from '../lib/money.ts';
import * as store from '../lib/server/wallet-funding-store.ts';
import { addFundingSource, cancelFundingIntent, createFundingIntent, fundingOptions, listWalletDeposits, quoteFunding, recordDeposit, verifyWalletSource, walletSourceChallenge } from '../lib/server/wallet-funding.ts';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const FIRM_MOVE = fixture('one-click-firm-move-tron-usdt');
const DRY_MOVE = fixture('one-click-dry-move-tron-usdt');
const GENERATED = fixture('one-click-generated-move-tron-usdt');
const FIRM_TRON = fixture('one-click-firm-quote-tron-usdt');
const TRON_RECEIPT = fixture('tron-usdt-transfer');
const SOL_TX = fixture('solana-usdc-transfer');

const WALLET = normalizeSuiAddress(FIRM_MOVE.quoteRequest.recipient);
const USDC = normalizeStructTag(SUI_CCTP_MAINNET.usdcType);
const TRON_USDT = ONE_CLICK_ASSETS.TRON_USDT.assetId;
/** The business's permanent Tron address in these tests: a real Tron address, from a saved answer. */
const PERMANENT_TRON = FIRM_TRON.quote.depositAddress;
const PERMANENT_SOL = SOL_TX.recipient;
const T0 = new Date('2026-12-19T02:00:00.000Z');
const SOLVER = normalizeSuiAddress('0x50');
const DIGEST = '5'.repeat(44);
const TRON_TX = TRON_RECEIPT.id;
const PAID = BigInt(parseInt(TRON_RECEIPT.log.find((l) => l.topics.length === 3).data, 16));
const sha = (b) => createHash('sha256').update(b).digest();
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const DECLARATION = { sourceOfFunds: 'business_revenue', ownFunds: true };

/** A passkey for one test, as Splash stores it (compressed key) and as an authenticator answers. */
function passkey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  const assertion = (payload) => {
    const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: webauthnChallenge(payload), origin: 'http://localhost:3001', crossOrigin: false }));
    const authData = Buffer.concat([sha('localhost'), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]);
    const signature = sign('sha256', Buffer.concat([authData, sha(client)]), { key: privateKey, dsaEncoding: 'der' });
    return { clientDataJSON: client.toString('base64url'), authenticatorData: authData.toString('base64url'), signature: signature.toString('base64url') };
  };
  const raw = Buffer.concat([x, y]);
  return { compressed: Buffer.concat([Buffer.from([2 + (y[31] & 1)]), x]).toString('base64'), accountId: intentsAccountOfP256(raw), keyText: p256KeyText(raw), assertion };
}

/** A Tron wallet made for one test. */
function tronWallet() {
  const secret = secp256k1.utils.randomSecretKey();
  const hex20 = hex(keccak_256(secp256k1.getPublicKey(secret, false).subarray(1)).subarray(12));
  const signMessage = (text) => {
    const message = new TextEncoder().encode(text);
    const lead = new TextEncoder().encode(`\x19TRON Signed Message:\n${message.length}`);
    const sig = secp256k1.sign(keccak_256(Buffer.concat([lead, message])), secret, { prehash: false, format: 'recovered' });
    return `0x${hex(sig.subarray(1))}${(27 + sig[0]).toString(16)}`;
  };
  return { tron: hex20ToTronAddress(hex20), signMessage };
}

/** The saved Tron receipt, changed so that `from` paid `to`. */
function receiptPaying(from, to) {
  const copy = structuredClone(TRON_RECEIPT);
  const pad = (address) => `${'0'.repeat(24)}${tronAddressToHex20(address)}`;
  const log = copy.log.find((l) => l.topics.length === 3);
  log.topics[1] = pad(from);
  log.topics[2] = pad(to);
  return copy;
}

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/**
 * A business with one owner who has a passkey, and a model of NEAR Intents:
 * the route (sign-in, addresses, the move) and the contract's ledger.
 */
/** `payerSaved: false` leaves the paying wallet out of the business's saved wallets (0106): nothing it paid in can be moved. */
async function world({ network = 'mainnet', payTo = PERMANENT_TRON, writeMove, payerSaved = true } = {}) {
  const { db } = await migratedDb();
  const owner = passkey();
  const payer = tronWallet();
  const saved = payerSaved ? await savedWallet(db, { chain: 'TRON', address: payer.tron }) : null;
  await db.insert(schema.users).values([{ id: 'u', email: 'owner@acme.test', name: 'Owner', emailVerifiedAt: T0 }, { id: 'v', email: 'other@acme.test', name: 'Other', emailVerifiedAt: T0 }]);
  await db.insert(schema.passkeyCredentials).values({ id: 'pk_owner', userId: 'u', credentialId: 'cred-owner', publicKey: owner.compressed, suiAddress: normalizeSuiAddress('0xa1'), rpId: 'localhost' });
  // Two owners (role admin), as Sky described: u opens the account; v is the second owner.
  await db.insert(schema.memberships).values([{ id: 'm-u', userId: 'u', orgId: 'acme', role: 'admin' }, { id: 'm-v', userId: 'v', orgId: 'acme', role: 'admin' }]);
  const seen = { authenticated: [], listed: 0, created: [], generated: [], submitted: [], quotes: [] };
  const state = { held: PAID, made: null, clock: T0, refuseProof: false, status: null, keys: new Set([owner.keyText]), relay: 'ok', relayed: [] };
  const chainAddresses = [{ blockchain: 'eth', address: '0x76b4c56085ED136a8744D52bE956396624a730E8' }, { blockchain: 'tron', address: PERMANENT_TRON }, { blockchain: 'sol', address: PERMANENT_SOL }, { blockchain: 'stellar', address: 'GEXAMPLE', memo: '1111111' }];
  const DEPOSIT_ACCOUNT = FIRM_MOVE.quote.depositAddress;
  const receiving = {
    route: {
      authenticate: async (signed) => { seen.authenticated.push(signed); return state.refuseProof ? null : 'session-token-1'; },
      listQuotes: async (session) => { assert.equal(session, 'session-token-1'); seen.listed += 1; return { data: state.made ? [{ type: 'quotes', attributes: { originAsset: '1cs_v1:any', destinationAsset: '1cs_v1:original', depositAddress: 'internal.near', recipient: state.made, chainDepositAddresses: chainAddresses } }] : [], links: { next: null } }; },
      createAddresses: async (session, body) => { seen.created.push(body); state.made = body.recipient; return { created: true, body: { quote: { depositAddress: 'internal.near', chainDepositAddresses: chainAddresses }, quoteRequest: body } }; },
      // The move as the live route writes it (tests/fixtures/one-click-generated-move-tron-usdt.json), for this test's account.
      generateIntent: async (body) => {
        seen.generated.push(body);
        const real = JSON.parse(GENERATED.intent.payload);
        const move = { verifying_contract: 'intents.near', signer_id: body.signerId, deadline: new Date(state.clock.getTime() + 72 * 3600_000).toISOString(), nonce: real.nonce, intents: [{ intent: 'transfer', receiver_id: body.depositAddress, tokens: { [TRON_USDT]: PAID.toString() } }] };
        return { intent: { standard: 'webauthn', payload: JSON.stringify(writeMove ? writeMove(move) : move) }, correlationId: 'c-1' };
      },
      submitIntent: async (body) => { seen.submitted.push(body); return { intentHash: 'HMhLCfzNJMbZL4Sg3aqTzjEHiwkd7swMw94KBgDEMH4w' }; },
    },
    ledger: {
      salt: async () => '252812b3',
      balances: async (account, tokens) => tokens.map((t) => (t === TRON_USDT && account === owner.accountId ? state.held : 0n)),
      hasKey: async (account, keyText) => account === owner.accountId && state.keys.has(keyText),
    },
    // A model of intents.near's key rules, as the contract answered in simulation on 19 Dec 2026:
    // the signer's key must be on the account; add and remove apply in order; the last key CAN be removed.
    relay: {
      accountId: 'splash-gas.near',
      execute: async (signed) => {
        state.relayed.push(signed);
        if (state.relay === 'refuse') throw new NearTxError('The contract refused it: model', 'tx_failed');
        if (state.relay === 'lost_unsent') throw new NearTxError('The NEAR node did not answer.', 'relay_unavailable');
        for (const s of signed) {
          const p = JSON.parse(s.payload);
          if (p.signer_id !== owner.accountId || !state.keys.has(s.public_key)) throw new NearTxError('The contract refused it: key not on account', 'tx_failed');
          for (const i of p.intents) {
            if (i.intent === 'add_public_key') state.keys.add(i.public_key);
            if (i.intent === 'remove_public_key') state.keys.delete(i.public_key);
          }
        }
        if (state.relay === 'lost') throw new NearTxError('The NEAR node did not answer.', 'relay_unavailable');
        return { txHash: 'model-tx' };
      },
    },
  };
  // The route's price for a move, in the shape of its saved answer, for what was asked.
  const nearRoute = {
    quote: async (request) => {
      seen.quotes.push(request);
      const out = (BigInt(request.amount) * 9978n) / 10000n;
      return { quote: { amountIn: request.amount, amountOut: out.toString(), minAmountOut: ((out * 995n) / 1000n).toString(), timeEstimate: 27, refundFee: '0', ...(request.dry ? {} : { depositAddress: DEPOSIT_ACCOUNT, deadline: new Date(state.clock.getTime() + 72 * 3600_000).toISOString() }) }, quoteRequest: request, signature: 'ed25519:model', timestamp: state.clock.toISOString(), correlationId: 'q-1' };
    },
    status: async () => state.status,
  };
  const deps = {
    db, orgId: 'acme', env: { NODE_ENV: 'test' }, now: () => state.clock, network,
    readWallet: async () => WALLET,
    readTransaction: async (digest) => (digest === DIGEST ? { digest, success: true, sender: SOLVER, timestampMs: state.clock.getTime(), balanceChanges: [{ address: WALLET, coinType: USDC, amount: '997000000' }, { address: SOLVER, coinType: USDC, amount: '-997000000' }], events: [] } : null),
    kyt: kytProviderFromEnv({ NODE_ENV: 'test' }, { now: () => T0 }),
    companyName: async () => 'Acme Trading Sdn. Bhd.', coinTypes: { USDC }, splashAddresses: [], signedPartners: new Set(),
    bookReader: async () => ({ pair: 'USDT_USDC', bid: parseRate('0.9998'), ask: parseRate('1.0002'), mid: parseRate('1'), deviationBps: 0n, source: 'deepbook', asOf: T0.toISOString() }),
    nearRoute,
    receiving,
    verifyRouteQuote: (body) => body?.signature === 'ed25519:model',
    originReader: originReaderFromEnv({}, async (url, init) => answer(JSON.parse(init.body).value === TRON_TX ? receiptPaying(payer.tron, payTo) : {})),
  };
  const open = async (user = 'u', key = owner) => {
    const proof = await receivingProof(deps, user);
    if (!proof.ok) return proof;
    return openReceivingAccount(deps, user, { payload: proof.payload, assertion: key.assertion(proof.payload) });
  };
  const ask = { channel: 'swap', route: 'near_intents', sourceChain: 'TRON', fromToken: 'USDT', fromReceiving: true, originTxIds: [TRON_TX] };
  const start = async (clientKey = 'k-move-0001') => {
    const q = await quoteFunding(deps, ask);
    if (!q.ok) return q;
    return createFundingIntent(deps, { ...ask, acceptedArrivesMinMinor: q.quote.arrivesMinMinor, declaration: DECLARATION, userId: 'u', clientKey });
  };
  /** Adds the payer's wallet as a funding source; `verify()` then proves it with the wallet's signature. */
  const addPayer = async () => {
    const added = await addFundingSource(deps, 'u', { kind: 'wallet', chain: 'TRON', address: payer.tron });
    const challenge = await walletSourceChallenge(deps, added.source.id);
    return { verify: () => verifyWalletSource(deps, { userId: 'u', sourceId: added.source.id, challengeId: challenge.challenge.id, signature: payer.signMessage(challenge.challenge.message) }) };
  };
  return { db, deps, owner, payer, saved, seen, state, open, ask, start, addPayer };
}

test('the live route\'s own answers: a move is priced, signed, and written as one transfer', () => {
  for (const saved of [DRY_MOVE, FIRM_MOVE]) {
    assert.equal(verifyOneClickQuote(saved), true);
    const q = parseOneClickQuote(saved, saved._request);
    assert.equal(q.amountIn, 1000000000n);
    assert.equal(q.minOutMinor > 0n && q.minOutMinor <= q.estimatedOutMinor, true);
  }
  // Paid from the account, so the "address" is an account at the route, not one on Tron.
  assert.equal(FIRM_MOVE.quoteRequest.depositType, 'INTENTS');
  assert.match(FIRM_MOVE.quote.depositAddress, /^[0-9a-f]{64}$/);
  const expect = { accountId: GENERATED.accountId, depositAccount: FIRM_MOVE.quote.depositAddress, origin: 'TRON_USDT', amountIn: 1000000000n, notAfter: new Date(FIRM_MOVE.quote.deadline), now: new Date(FIRM_MOVE.timestamp) };
  const payload = GENERATED.intent.payload;
  assert.equal(isReceivingMovePayload(payload, expect), true);
  // The same message is not the agreed move for any other account, receiver, coin or amount.
  assert.equal(isReceivingMovePayload(payload, { ...expect, accountId: `0x${'11'.repeat(20)}` }), false);
  assert.equal(isReceivingMovePayload(payload, { ...expect, depositAccount: 'thief.near' }), false);
  assert.equal(isReceivingMovePayload(payload, { ...expect, origin: 'SOL_USDT' }), false);
  assert.equal(isReceivingMovePayload(payload, { ...expect, amountIn: 999999999n }), false);
  // Nor once it is out of time, or open longer than the quote the route signed.
  assert.equal(isReceivingMovePayload(payload, { ...expect, now: new Date(new Date(FIRM_MOVE.quote.deadline).getTime() + 1) }), false);
  assert.equal(isReceivingMovePayload(payload, { ...expect, notAfter: new Date(new Date(FIRM_MOVE.quote.deadline).getTime() - 1) }), false);
  // And a message that does anything more is refused.
  const p = JSON.parse(payload);
  const changed = (fn) => { const c = structuredClone(p); fn(c); return JSON.stringify(c); };
  const refused = (fn) => assert.equal(isReceivingMovePayload(changed(fn), expect), false);
  refused((c) => c.intents.push({ intent: 'transfer', receiver_id: 'thief.near', tokens: { [TRON_USDT]: '1' } }));
  refused((c) => { c.intents[0].tokens['nep141:wrap.near'] = '1'; });
  refused((c) => { c.intents[0].intent = 'ft_withdraw'; });
  refused((c) => { c.intents[0].receiver_id = 'thief.near'; });
  refused((c) => { c.intents[0].tokens[TRON_USDT] = '1000000001'; });
  refused((c) => { c.intents[0].msg = 'call-something'; });
  refused((c) => { c.intents = []; });
  refused((c) => { c.verifying_contract = 'other.near'; });
  refused((c) => { c.extra = true; });
  assert.equal(isReceivingMovePayload('not json', expect), false);
  assert.equal(isReceivingMovePayload({ payload }, expect), false);
});

test('only a real Tron or Solana address without a memo is shown, one per chain', () => {
  const list = [{ blockchain: 'eth', address: '0x76b4c56085ED136a8744D52bE956396624a730E8' }, { blockchain: 'tron', address: PERMANENT_TRON }, { blockchain: 'sol', address: PERMANENT_SOL }, { blockchain: 'stellar', address: 'G', memo: '1' }];
  // Ethereum's is shown only where the server offers Ethereum, for ETH.
  assert.deepEqual(readReceivingAddresses(list, ['TRON', 'SOLANA']).map((a) => [a.chain, a.address, a.coins.join('+')]), [['TRON', PERMANENT_TRON, 'USDT+TRX'], ['SOLANA', PERMANENT_SOL, 'USDC+USDT+SOL']]);
  assert.deepEqual(readReceivingAddresses(list).find((a) => a.chain === 'ETHEREUM')?.coins, ['ETH']);
  // No Tron entry: Tron is simply not offered.
  assert.deepEqual(readReceivingAddresses(list.filter((e) => e.blockchain !== 'tron'), ['TRON', 'SOLANA']).map((a) => a.chain), ['SOLANA']);
  // A memo, a wrong-chain address, or two answers for one chain: not shown.
  assert.deepEqual(readReceivingAddresses([{ blockchain: 'tron', address: PERMANENT_TRON, memo: '7' }]), []);
  assert.deepEqual(readReceivingAddresses([{ blockchain: 'tron', address: PERMANENT_SOL }]), []);
  assert.deepEqual(readReceivingAddresses([{ blockchain: 'sol', address: PERMANENT_SOL }, { blockchain: 'sol', address: SOL_TX.result.transaction.message.accountKeys[0].pubkey ?? PERMANENT_TRON }]), []);
  assert.deepEqual(readReceivingAddresses(null), []);
  // The list is read for this account only.
  const item = (recipient) => ({ type: 'quotes', attributes: { originAsset: '1cs_v1:any', destinationAsset: '1cs_v1:original', recipient, chainDepositAddresses: list } });
  assert.equal(reusableAddressesOfList({ data: [item('0xother')], links: { next: '/v0/quotes?page=2' } }, '0xmine').addresses, null);
  assert.equal(reusableAddressesOfList({ data: [item('0xother')], links: { next: '/v0/quotes?page=2' } }, '0xmine').next, '/v0/quotes?page=2');
  assert.equal(reusableAddressesOfList({ data: [item('0xother'), item('0xmine')], links: { next: null } }, '0xmine').addresses, list);
  assert.equal(reusableAddressesOfList({ data: [{ attributes: { originAsset: 'nep141:x', destinationAsset: '1cs_v1:original', chainDepositAddresses: list } }], links: {} }, '0xmine').addresses, null);
});

test('it is off unless switched on with the route and the partner key', () => {
  assert.equal(receivingFromEnv({}), null);
  assert.equal(receivingFromEnv({ FUNDING_RECEIVING_ACCOUNT_ENABLED: 'true', NEAR_INTENTS_API_KEY: 'k' }), null);
  assert.equal(receivingFromEnv({ FUNDING_NEAR_INTENTS_ENABLED: 'true', FUNDING_RECEIVING_ACCOUNT_ENABLED: 'true' }), null);
  assert.notEqual(receivingFromEnv({ FUNDING_NEAR_INTENTS_ENABLED: 'true', FUNDING_RECEIVING_ACCOUNT_ENABLED: 'true', NEAR_INTENTS_API_KEY: 'k' }), null);
});

test('the live client: the session goes only to the route, and a link is followed only on the route\'s host', async () => {
  const calls = [];
  const live = receivingFromEnv({ FUNDING_NEAR_INTENTS_ENABLED: 'true', FUNDING_RECEIVING_ACCOUNT_ENABLED: 'true', NEAR_INTENTS_API_KEY: 'partner-key' }, async (url, init) => {
    calls.push({ url: String(url), headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    if (String(url).endsWith('/v0/auth/authenticate')) return answer({ accessToken: 'tok', refreshToken: 'never-kept', expiresIn: 3600 });
    if (String(url).startsWith('https://free.rpc.fastnear.com')) {
      const method = JSON.parse(init.body).params.method_name;
      return answer({ result: { result: [...Buffer.from(JSON.stringify(method === 'current_salt' ? '252812b3' : ['5', '0']))] } });
    }
    return answer({ data: [], links: { next: null } });
  });
  assert.equal(await live.route.authenticate({ standard: 'webauthn', payload: '{}' }), 'tok');
  // The person's own proof is sent without the partner key.
  assert.equal(calls[0].headers['X-API-Key'], undefined);
  await live.route.listQuotes('tok', null);
  assert.equal(calls[1].url, 'https://1click.chaindefuser.com/v0/quotes?filter[swapType]=ANY_INPUT');
  assert.equal(calls[1].headers.Authorization, 'Bearer tok');
  assert.equal(calls[1].headers['X-API-Key'], 'partner-key');
  await live.route.listQuotes('tok', '/v0/quotes?page=2');
  assert.equal(calls[2].url, 'https://1click.chaindefuser.com/v0/quotes?page=2');
  await assert.rejects(() => live.route.listQuotes('tok', 'https://evil.example/v0/quotes'), /somewhere else/);
  await assert.rejects(() => live.route.listQuotes('tok', '//evil.example/v0/quotes'), /somewhere else/);
  assert.equal(calls.length, 3);
  assert.equal(await live.ledger.salt(), '252812b3');
  assert.deepEqual(await live.ledger.balances('0xabc', ['a', 'b']), [5n, 0n]);
  // The ledger is read on a NEAR node, with no key and no session.
  assert.equal(calls.at(-1).headers.Authorization, undefined);
  assert.equal(calls.at(-1).headers['X-API-Key'], undefined);
});

test('opening: the passkey proves the account, the route agrees, and only then are addresses stored', async () => {
  const w = await world();
  assert.equal((await fundingOptions(w.deps)).channels.receiving.enabled, true);
  assert.deepEqual(await receivingState(w.deps, 'u'), { ok: true, enabled: true, account: null, passkey: { enrolled: true } });
  // Someone with no passkey cannot open it, and is told why.
  assert.equal((await receivingProof(w.deps, 'v')).code, 'passkey_required');

  const proof = await receivingProof(w.deps, 'u');
  assert.equal(proof.ok, true, JSON.stringify(proof));
  assert.deepEqual(JSON.parse(proof.payload).intents, []);
  assert.equal(JSON.parse(proof.payload).signer_id, w.owner.accountId);
  // No passkey id: what is stored under that name is a Sui address, and a browser given it offers no passkey.
  assert.deepEqual(Object.keys(proof).sort(), ['browserId', 'challenge', 'ok', 'payload', 'rpId']);

  // A message that carries an action is not a proof, whoever signed it.
  const withAction = JSON.stringify({ ...JSON.parse(proof.payload), intents: [{ intent: 'transfer', receiver_id: 'thief.near', tokens: { [TRON_USDT]: '1' } }] });
  assert.equal((await openReceivingAccount(w.deps, 'u', { payload: withAction, assertion: w.owner.assertion(withAction) })).code, 'bad_proof');
  // Another passkey's signature over the right message is refused here, before the route is asked.
  assert.equal((await openReceivingAccount(w.deps, 'u', { payload: proof.payload, assertion: passkey().assertion(proof.payload) })).code, 'bad_assertion');
  assert.equal(w.seen.authenticated.length, 0);
  // The route does not accept it: nothing is stored.
  w.state.refuseProof = true;
  assert.equal((await w.open()).code, 'proof_refused');
  assert.equal((await receivingState(w.deps, 'u')).account, null);
  w.state.refuseProof = false;

  const opened = await w.open();
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.account.accountId, w.owner.accountId);
  assert.deepEqual(opened.account.addresses.map((a) => [a.chain, a.address]), [['TRON', PERMANENT_TRON], ['SOLANA', PERMANENT_SOL]]);
  assert.equal(opened.account.yours, true);
  assert.equal(opened.account.balances.find((b) => b.origin === 'TRON_USDT').amountIn, PAID.toString());
  // What the route was sent: this passkey's signed proof, and one request for addresses made out to this account only.
  assert.equal(JSON.parse(w.seen.authenticated.at(-1).payload).signer_id, w.owner.accountId);
  assert.equal(w.seen.created.length, 1);
  assert.deepEqual([w.seen.created[0].recipient, w.seen.created[0].refundTo, w.seen.created[0].deadline, w.seen.created[0].swapType], [w.owner.accountId, w.owner.accountId, '2038-01-01T00:00:00.000Z', 'ANY_INPUT']);
  // The session is used and dropped: it is in no row.
  const rows = await w.db.select().from(schema.receivingAccounts);
  assert.equal(rows.length, 1);
  assert.equal(JSON.stringify(rows).includes('session-token'), false);
  // Opening again finds the same addresses and makes nothing new.
  assert.equal((await w.open()).ok, true);
  assert.equal(w.seen.created.length, 1);
  assert.equal((await w.db.select().from(schema.receivingAccounts)).length, 1);
  // Another person sees it, and sees that it is not theirs to move.
  assert.equal((await receivingState(w.deps, 'v')).account.yours, false);
  // Another person's passkey cannot take the business's account over.
  const other = passkey();
  await w.db.insert(schema.passkeyCredentials).values({ id: 'pk_other', userId: 'v', credentialId: 'cred-other', publicKey: other.compressed, suiAddress: normalizeSuiAddress('0xb2'), rpId: 'localhost' });
  assert.equal((await w.open('v', other)).code, 'not_account_passkey');
});

test('nothing is opened off mainnet', async () => {
  const w = await world({ network: 'testnet' });
  assert.equal((await w.open()).code, 'route_mainnet_only');
  assert.equal(w.seen.authenticated.length, 0);
});

test('a move: named arrivals are read from Tron, the passkey approves exactly that move, and only for a wallet saved and proven', async () => {
  const w = await world({ payerSaved: false });
  await w.open();
  // The payer is read from Tron. Until that wallet is saved and proven, nothing is priced, and the money stays where it is.
  assert.equal((await quoteFunding(w.deps, w.ask)).code, 'saved_wallet_required');
  assert.equal((await w.start()).code, 'saved_wallet_required');
  const added = await w.addPayer();
  assert.equal((await quoteFunding(w.deps, w.ask)).code, 'wallet_not_proven', 'saved, and not proven yet');
  assert.equal(w.seen.quotes.length, 0, 'the route was not asked');
  assert.equal((await added.verify()).ok, true);
  const q = await quoteFunding(w.deps, w.ask);
  assert.equal(q.ok, true, JSON.stringify(q));
  // The amount is what the named transaction paid. Nobody typed it.
  assert.equal(q.quote.amountMinor, PAID.toString());
  assert.deepEqual([q.quote.detail.source, q.quote.detail.payer, q.quote.detail.receivingAddress, q.quote.detail.refundTo], ['receiving', w.payer.tron, PERMANENT_TRON, w.owner.accountId]);
  // The route was asked to pay from the account and to return the coin there, to this business's own Sui wallet.
  assert.deepEqual([w.seen.quotes[0].depositType, w.seen.quotes[0].refundType, w.seen.quotes[0].refundTo, w.seen.quotes[0].recipient], ['INTENTS', 'INTENTS', w.owner.accountId, WALLET]);

  const made = await w.start();
  assert.equal(made.ok, true, JSON.stringify(made));
  const id = made.intent.id;
  // It has no address to send to.
  assert.equal((await openNearDeposit({ db: w.db, orgId: 'acme', network: 'mainnet', now: w.deps.now, route: w.deps.nearRoute }, id)).code, 'receiving_move');
  // Someone else cannot prepare or approve it.
  // The other owner, with no passkey yet, cannot prepare or approve it.
  assert.equal((await prepareReceivingMove(w.deps, 'v', id)).code, 'passkey_required');

  const prepared = await prepareReceivingMove(w.deps, 'u', id);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(prepared.sign.challenge, webauthnChallenge(prepared.sign.payload));
  assert.deepEqual(w.seen.generated[0], { type: 'swap_transfer', standard: 'webauthn', signerId: w.owner.accountId, depositAddress: FIRM_MOVE.quote.depositAddress });
  // Asked again, it is the same message: the route is not asked twice.
  assert.equal((await prepareReceivingMove(w.deps, 'u', id)).sign.payload, prepared.sign.payload);
  assert.equal(w.seen.generated.length, 1);

  // Another key's approval, or an approval of another message, is not sent on.
  assert.equal((await approveReceivingMove(w.deps, 'u', id, passkey().assertion(prepared.sign.payload))).code, 'bad_assertion');
  assert.equal((await approveReceivingMove(w.deps, 'u', id, w.owner.assertion(`${prepared.sign.payload} `))).code, 'bad_assertion');
  assert.equal((await approveReceivingMove(w.deps, 'v', id, w.owner.assertion(prepared.sign.payload))).code, 'passkey_required');
  assert.equal(w.seen.submitted.length, 0);

  const approved = await approveReceivingMove(w.deps, 'u', id, w.owner.assertion(prepared.sign.payload));
  assert.equal(approved.ok, true, JSON.stringify(approved));
  assert.equal(w.seen.submitted.length, 1);
  assert.equal(w.seen.submitted[0].type, 'swap_transfer');
  assert.equal(w.seen.submitted[0].signedData.payload, prepared.sign.payload);
  assert.equal(w.seen.submitted[0].signedData.standard, 'webauthn');
  // Approving again sends nothing more.
  assert.equal((await approveReceivingMove(w.deps, 'u', id, w.owner.assertion(prepared.sign.payload))).again, true);
  assert.equal((await prepareReceivingMove(w.deps, 'u', id)).code, 'already_approved');
  assert.equal(w.seen.submitted.length, 1);

  const near = { db: w.db, orgId: 'acme', network: 'mainnet', now: w.deps.now, route: w.deps.nearRoute };
  w.state.status = { status: 'PROCESSING', updatedAt: T0.toISOString(), swapDetails: {} };
  const during = await nearTopUpStatus(near, id);
  assert.deepEqual([during.stage, during.move.approved], ['converting', true]);

  // Delivered on Sui. The route names no Tron transaction for money that came from an account: the named arrival is read instead.
  w.state.held = 0n;
  w.state.status = { status: 'SUCCESS', updatedAt: T0.toISOString(), swapDetails: { originChainTxHashes: [], destinationChainTxHashes: [{ hash: DIGEST }], amountOut: '997000000' } };
  const settled = await settleNearDelivery(w.deps, id, recordDeposit);
  assert.equal(settled.recorded, 1);
  assert.deepEqual([settled.origin.state, settled.origin.address], ['confirmed', w.payer.tron]);
  const [deposit] = await listWalletDeposits(w.deps);
  assert.deepEqual([deposit.status, deposit.originChain, deposit.originAddress, deposit.holdReasons], ['cleared', 'TRON', w.payer.tron, []]);
});

test('a paying wallet removed after the price: the move is not written, not sent, and money already on its way is held', async () => {
  const w = await world();
  await w.open();
  const made = await w.start();
  assert.equal(made.ok, true, JSON.stringify(made));
  const set = (status) => w.db.update(schema.fundingSources).set({ status }).where(eq(schema.fundingSources.id, w.saved.id));
  await set('revoked');
  assert.equal((await prepareReceivingMove(w.deps, 'u', made.intent.id)).code, 'saved_wallet_required');
  assert.equal(w.seen.generated.length, 0);
  // Removed between writing the move and approving it.
  await set('verified');
  const prepared = await prepareReceivingMove(w.deps, 'u', made.intent.id);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  await set('revoked');
  assert.equal((await approveReceivingMove(w.deps, 'u', made.intent.id, w.owner.assertion(prepared.sign.payload))).code, 'saved_wallet_required');
  assert.equal(w.seen.submitted.length, 0);
  // Removed after it was sent: it cannot be stopped, so what arrives is held.
  await set('verified');
  assert.equal((await approveReceivingMove(w.deps, 'u', made.intent.id, w.owner.assertion(prepared.sign.payload))).ok, true);
  await set('revoked');
  w.state.status = { status: 'SUCCESS', updatedAt: T0.toISOString(), swapDetails: { originChainTxHashes: [], destinationChainTxHashes: [{ hash: DIGEST }], amountOut: '997000000' } };
  await settleNearDelivery(w.deps, made.intent.id, recordDeposit);
  const [deposit] = await listWalletDeposits(w.deps);
  assert.equal(deposit.status, 'held');
  assert.ok(deposit.holdReasons.length > 0, JSON.stringify(deposit.holdReasons));
});

test('each arrival is moved once', async () => {
  const w = await world();
  await w.open();
  const first = await w.start('k-move-0001');
  assert.equal(first.ok, true, JSON.stringify(first));
  // While that move is open, the same transaction cannot be named again.
  assert.equal((await quoteFunding(w.deps, w.ask)).code, 'arrival_already_moved');
  assert.equal((await w.start('k-move-0002')).code, 'arrival_already_moved');
  // Cancelled before it was ever sent: the arrival is free again.
  assert.equal((await cancelFundingIntent(w.deps, first.intent.id)).ok, true);
  const second = await w.start('k-move-0003');
  assert.equal(second.ok, true, JSON.stringify(second));
  // Sent, then cancelled: the coin has left the account, so the arrival stays taken.
  const prepared = await prepareReceivingMove(w.deps, 'u', second.intent.id);
  assert.equal((await approveReceivingMove(w.deps, 'u', second.intent.id, w.owner.assertion(prepared.sign.payload))).ok, true);
  assert.equal((await cancelFundingIntent(w.deps, second.intent.id)).ok, true);
  assert.equal((await quoteFunding(w.deps, w.ask)).code, 'arrival_already_moved');
  // Unless the route says it returned the coin to the account.
  const third = await world();
  await third.open();
  const move = await third.start();
  const p = await prepareReceivingMove(third.deps, 'u', move.intent.id);
  await approveReceivingMove(third.deps, 'u', move.intent.id, third.owner.assertion(p.sign.payload));
  third.state.status = { status: 'REFUNDED', updatedAt: T0.toISOString(), swapDetails: { refundedAmount: PAID.toString(), refundReason: 'QUOTE_EXPIRED' } };
  const near = { db: third.db, orgId: 'acme', network: 'mainnet', now: third.deps.now, route: third.deps.nearRoute };
  const refunded = await nearTopUpStatus(near, move.intent.id);
  assert.deepEqual([refunded.stage, refunded.refundCause], ['refunded', 'late']);
  assert.match((await store.getIntent(third.db, 'acme', move.intent.id)).failure, /ran out before the move went through.*receiving account/);
  assert.equal((await quoteFunding(third.deps, third.ask)).ok, true);
});

test('a move is never for more than the account holds, or than the arrivals paid', async () => {
  const w = await world();
  await w.open();
  w.state.held = PAID / 2n;
  assert.equal((await quoteFunding(w.deps, w.ask)).quote.amountMinor, (PAID / 2n).toString());
  w.state.held = PAID * 5n;
  assert.equal((await quoteFunding(w.deps, w.ask)).quote.amountMinor, PAID.toString());
  w.state.held = 0n;
  assert.equal((await quoteFunding(w.deps, w.ask)).code, 'nothing_to_move');
  // The balance fell between the price and the approval: nothing is written to sign.
  w.state.held = PAID;
  const made = await w.start();
  w.state.held = PAID - 1n;
  assert.equal((await prepareReceivingMove(w.deps, 'u', made.intent.id)).code, 'nothing_to_move');
  assert.equal(w.seen.generated.length, 0);
});

test('a transaction that did not pay this business\'s address is not an arrival', async () => {
  const elsewhere = await world({ payTo: hex20ToTronAddress('11'.repeat(20)) });
  await elsewhere.open();
  assert.equal((await quoteFunding(elsewhere.deps, elsewhere.ask)).code, 'arrival_not_found');
  const w = await world();
  // No account yet.
  assert.equal((await quoteFunding(w.deps, w.ask)).code, 'no_receiving_account');
  await w.open();
  assert.equal((await quoteFunding(w.deps, { ...w.ask, originTxIds: [] })).code, 'arrivals_required');
  assert.equal((await quoteFunding(w.deps, { ...w.ask, originTxIds: [TRON_TX, TRON_TX] })).code, 'arrivals_required');
  // A transaction the Tron node does not have (yet): not final, so nothing is priced.
  assert.equal((await quoteFunding(w.deps, { ...w.ask, originTxIds: ['f'.repeat(64)] })).code, 'arrival_not_final');
  // A reader that cannot be reached prices nothing.
  assert.equal((await quoteFunding({ ...w.deps, originReader: null }, w.ask)).code, 'origin_reader_missing');
});

test('a move the route wrote differently is never shown to the passkey', async () => {
  for (const writeMove of [
    (m) => ({ ...m, intents: [{ ...m.intents[0], receiver_id: 'thief.near' }] }),
    (m) => ({ ...m, intents: [{ ...m.intents[0], tokens: { [TRON_USDT]: (PAID + 1n).toString() } }] }),
    (m) => ({ ...m, intents: [...m.intents, { intent: 'transfer', receiver_id: 'thief.near', tokens: { [TRON_USDT]: '1' } }] }),
    (m) => ({ ...m, signer_id: `0x${'22'.repeat(20)}` }),
  ]) {
    const w = await world({ writeMove });
    await w.open();
    const made = await w.start();
    const prepared = await prepareReceivingMove(w.deps, 'u', made.intent.id);
    assert.equal(prepared.code, 'bad_move', JSON.stringify(prepared));
    assert.equal(prepared.sign, undefined);
    // Nothing was kept to sign later either.
    assert.equal((await approveReceivingMove(w.deps, 'u', made.intent.id, w.owner.assertion('{}'))).code, 'not_prepared');
    assert.equal(w.seen.submitted.length, 0);
  }
});

test('a move left unapproved runs out of time', async () => {
  const w = await world();
  await w.open();
  const made = await w.start();
  const prepared = await prepareReceivingMove(w.deps, 'u', made.intent.id);
  w.state.clock = new Date(T0.getTime() + 73 * 3600_000);
  assert.equal((await approveReceivingMove(w.deps, 'u', made.intent.id, w.owner.assertion(prepared.sign.payload))).code, 'move_closed');
  assert.equal(w.seen.submitted.length, 0);
});

test('a move is not sent after the deadline asked for, though the route keeps its message signable for 72 hours more', async () => {
  const w = await world();
  await w.open();
  const made = await w.start();
  const prepared = await prepareReceivingMove(w.deps, 'u', made.intent.id);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  w.state.clock = new Date(w.state.clock.getTime() + 21 * 60_000);
  assert.equal((await prepareReceivingMove(w.deps, 'u', made.intent.id)).code, 'move_closed');
  assert.equal((await approveReceivingMove(w.deps, 'u', made.intent.id, w.owner.assertion(prepared.sign.payload))).code, 'move_closed');
  assert.equal(w.seen.submitted.length, 0);
});

// ─── Owners' passkeys (Sky, 19 Dec 2026) ─────────────────────────────────

/** Give a person a Splash passkey on this site, the way enrolment stores it. */
async function enrol(w, userId, id) {
  const key = passkey();
  await w.db.insert(schema.passkeyCredentials).values({ id, userId, credentialId: `cred-${id}`, publicKey: key.compressed, suiAddress: normalizeSuiAddress(`0x${(w.n = (w.n ?? 0xc0) + 1).toString(16)}`), rpId: 'localhost' });
  return key;
}
const keyRows = async (w) => (await receivingState(w.deps, 'u')).account.keys.keys;
const keyOf = async (w, name, status) => (await keyRows(w)).find((k) => k.name === name && (!status || k.status === status));

/** One owner approves a change with their passkey. */
async function approve(w, userId, key, keyId, action) {
  const prepared = await prepareReceivingKeyChange(w.deps, userId, keyId, action);
  if (!prepared.ok) return prepared;
  assert.equal(prepared.sign.challenge, webauthnChallenge(prepared.sign.payload));
  return approveReceivingKeyChange(w.deps, userId, keyId, key.assertion(prepared.sign.payload));
}

test('every owner adds their passkey: one asks, an owner already on the account approves, and the contract shows it', async () => {
  const w = await world();
  await w.open();
  // The opener's key is on the account from the start.
  let keys = await keyRows(w);
  assert.deepEqual(keys.map((k) => [k.name, k.status, k.signer]), [['Owner', 'active', true]]);
  assert.equal((await receivingState(w.deps, 'u')).account.keys.signers, 1);

  // The second owner sets up a passkey and asks. Until it is approved they cannot move money.
  const vKey = await enrol(w, 'v', 'pk_v1');
  assert.equal((await receivingState(w.deps, 'v')).account.keys.you.canAsk, true);
  assert.equal((await requestReceivingKey(w.deps, 'v')).ok, true);
  assert.equal((await requestReceivingKey(w.deps, 'v')).ok, true, 'asking twice is one request');
  const asked = await keyOf(w, 'Other', 'requested');
  assert.ok(asked);
  assert.equal((await quoteFunding(w.deps, w.ask)).ok, true);
  const made = await w.start();
  assert.equal((await prepareReceivingMove(w.deps, 'v', made.intent.id)).code, 'not_account_passkey');
  // They cannot approve their own request: their passkey is not on the account.
  assert.equal((await prepareReceivingKeyChange(w.deps, 'v', asked.id, 'add')).code, 'not_account_passkey');
  assert.equal(w.state.relayed.length, 0);

  // The first owner approves with their own passkey. Splash's gas account sends it; the contract adds the key.
  const added = await approve(w, 'u', w.owner, asked.id, 'add');
  assert.equal(added.ok, true, JSON.stringify(added));
  assert.equal(w.state.keys.has(vKey.keyText), true);
  const sent = JSON.parse(w.state.relayed[0][0].payload);
  assert.deepEqual([sent.signer_id, sent.intents], [w.owner.accountId, [{ intent: 'add_public_key', public_key: vKey.keyText }]]);
  assert.equal(w.state.relayed[0][0].public_key, w.owner.keyText, 'signed by the approving owner\'s key');
  keys = await keyRows(w);
  assert.deepEqual(keys.map((k) => [k.name, k.status, k.signer]), [['Owner', 'active', true], ['Other', 'active', true]]);
  // Now either owner can move money out.
  assert.equal((await prepareReceivingMove(w.deps, 'v', made.intent.id)).ok, true);
  assert.equal((await requestReceivingKey(w.deps, 'v')).code, 'already_on_account');
});

test('an owner who loses their passkey is added back by the other owner, the lost one is removed, and no money moves', async () => {
  const w = await world();
  await w.open();
  const v1 = await enrol(w, 'v', 'pk_v1');
  await requestReceivingKey(w.deps, 'v');
  assert.equal((await approve(w, 'u', w.owner, (await keyOf(w, 'Other', 'requested')).id, 'add')).ok, true);
  const heldBefore = w.state.held;

  // v loses the passkey: signs in, revokes it, sets up a new one. The lost key is still on the account, and the screen says so.
  await revokePasskey(w.db, 'pk_v1');
  const v2 = await enrol(w, 'v', 'pk_v2');
  const lost = await keyOf(w, 'Other', 'active');
  assert.deepEqual([lost.problem, lost.signer], ['passkey_replaced', false]);
  // The new passkey cannot sign until it is added.
  assert.equal((await receivingProof(w.deps, 'v')).code, 'not_account_passkey');

  // v asks again with the new passkey; u adds it; then u removes the lost one.
  assert.equal((await requestReceivingKey(w.deps, 'v')).ok, true);
  assert.equal((await approve(w, 'u', w.owner, (await keyOf(w, 'Other', 'requested')).id, 'add')).ok, true);
  const removed = await approve(w, 'u', w.owner, lost.id, 'remove');
  assert.equal(removed.ok, true, JSON.stringify(removed));
  assert.deepEqual([...w.state.keys].sort(), [w.owner.keyText, v2.keyText].sort());
  assert.equal(w.state.keys.has(v1.keyText), false, 'the lost passkey can no longer move the money');
  const keys = await keyRows(w);
  assert.deepEqual(keys.map((k) => [k.name, k.status, k.problem]), [['Owner', 'active', null], ['Other', 'active', null]]);
  // The account and its money are the same throughout.
  assert.equal(w.state.held, heldBefore);
  assert.equal((await receivingState(w.deps, 'v')).account.accountId, w.owner.accountId);
  assert.equal((await receivingProof(w.deps, 'v')).ok, true, 'v signs with the new passkey');
});

test('an owner who removes their passkey and restores the same one can move the money again', async () => {
  const w = await world();
  await w.open();
  await revokePasskey(w.db, 'pk_owner');
  assert.equal((await receivingState(w.deps, 'u')).account.yours, false);
  assert.equal((await receivingProof(w.deps, 'u')).code, 'passkey_required');
  const back = await enrolPasskey(w.db, { userId: 'u', credentialId: 'cred-owner', publicKey: w.owner.compressed, rpId: 'localhost' });
  assert.equal(back.id, 'pk_owner', 'the same row, so the account it opened still names it');
  assert.equal((await receivingState(w.deps, 'u')).account.yours, true);
  assert.deepEqual((await keyRows(w)).map((k) => [k.name, k.problem, k.signer]), [['Owner', null, true]]);
  const made = await w.start();
  const move = await prepareReceivingMove(w.deps, 'u', made.intent.id);
  assert.equal(move.ok, true, JSON.stringify(move));
  assert.deepEqual(Object.keys(move.sign).sort(), ['browserId', 'challenge', 'payload', 'rpId']);
});

test('an owner made an employee keeps a key that can move the money until it is removed; the last working key is never removed', async () => {
  const w = await world();
  await w.open();
  const v1 = await enrol(w, 'v', 'pk_v1');
  await requestReceivingKey(w.deps, 'v');
  await approve(w, 'u', w.owner, (await keyOf(w, 'Other', 'requested')).id, 'add');

  // u becomes an employee (maker). Their key is still on the account: shown as one to remove, and Splash no longer lets them sign.
  await w.db.update(schema.memberships).set({ role: 'maker' }).where(eq(schema.memberships.userId, 'u'));
  const demoted = await keyOf(w, 'Owner', 'active');
  assert.deepEqual([demoted.problem, demoted.signer], ['not_owner', false]);
  assert.equal((await receivingProof(w.deps, 'u')).code, 'owner_only');
  // v removes it.
  assert.equal((await approve(w, 'v', v1, demoted.id, 'remove')).ok, true);
  assert.deepEqual([...w.state.keys], [v1.keyText]);
  // v's key is now the last one an owner can use: Splash will not write its removal (the contract would accept it and lock the money).
  const last = await keyOf(w, 'Other', 'active');
  assert.equal((await prepareReceivingKeyChange(w.deps, 'v', last.id, 'remove')).code, 'last_signer');
  assert.equal(w.state.keys.has(v1.keyText), true);
});

test('a key change is sent only as signed, by the owner it was written for, and counts only once the contract shows it', async () => {
  const w = await world();
  await w.open();
  const v1 = await enrol(w, 'v', 'pk_v1');
  await requestReceivingKey(w.deps, 'v');
  const asked = await keyOf(w, 'Other', 'requested');

  // Another key's signature over the right message: refused here, nothing sent.
  let prepared = await prepareReceivingKeyChange(w.deps, 'u', asked.id, 'add');
  assert.equal((await approveReceivingKeyChange(w.deps, 'u', asked.id, passkey().assertion(prepared.sign.payload))).code, 'bad_assertion');
  assert.equal(w.state.relayed.length, 0);

  // NEAR refuses it: nothing changed, the key is still asked for, and it can be tried again.
  w.state.relay = 'refuse';
  assert.equal((await approveReceivingKeyChange(w.deps, 'u', asked.id, w.owner.assertion(prepared.sign.payload))).code, 'change_refused');
  assert.equal((await keyOf(w, 'Other')).status, 'requested');
  assert.match((await keyOf(w, 'Other')).change.failure, /refused/);

  // The answer is lost after it ran: the contract is read, and the key counts as added.
  w.state.relay = 'lost';
  prepared = await prepareReceivingKeyChange(w.deps, 'u', asked.id, 'add');
  assert.equal((await approveReceivingKeyChange(w.deps, 'u', asked.id, w.owner.assertion(prepared.sign.payload))).ok, true);
  assert.equal((await keyOf(w, 'Other')).status, 'active');

  // The answer is lost and it never ran: it stays on its way, then is given up once its message closed.
  w.state.relay = 'lost_unsent';
  await w.db.insert(schema.users).values({ id: 'w', email: 'third@acme.test', name: 'Third', emailVerifiedAt: T0 });
  await w.db.insert(schema.memberships).values({ id: 'm-w', userId: 'w', orgId: 'acme', role: 'admin' });
  const v2 = await enrol(w, 'w', 'pk_w1');
  assert.equal((await requestReceivingKey(w.deps, 'w')).ok, true);
  const third = await keyOf(w, 'Third', 'requested');
  prepared = await prepareReceivingKeyChange(w.deps, 'u', third.id, 'add');
  assert.equal((await approveReceivingKeyChange(w.deps, 'u', third.id, w.owner.assertion(prepared.sign.payload))).ok, true);
  assert.deepEqual([(await keyOf(w, 'Third')).status, (await keyOf(w, 'Third')).change.sent], ['requested', true]);
  assert.equal((await prepareReceivingKeyChange(w.deps, 'v', third.id, 'add')).code, 'change_in_progress');
  w.state.clock = new Date(T0.getTime() + 10 * 60_000);
  const given = await keyOf(w, 'Third');
  assert.deepEqual([given.status, given.change.sent], ['requested', false]);
  assert.equal(w.state.keys.has(v2.keyText), false);

  // A change written for one owner's passkey cannot be approved by another owner.
  w.state.relay = 'ok';
  prepared = await prepareReceivingKeyChange(w.deps, 'u', third.id, 'add');
  assert.equal((await approveReceivingKeyChange(w.deps, 'v', third.id, v1.assertion(prepared.sign.payload))).code, 'not_your_change');
  // A change left unsigned runs out of time.
  w.state.clock = new Date(w.state.clock.getTime() + 5 * 60_000);
  assert.equal((await approveReceivingKeyChange(w.deps, 'u', third.id, w.owner.assertion(prepared.sign.payload))).code, 'change_closed');
});

test('a request can be withdrawn, a person who is not an owner cannot ask, and with no gas account nothing is changed', async () => {
  const w = await world();
  await w.open();
  await enrol(w, 'v', 'pk_v1');
  await requestReceivingKey(w.deps, 'v');
  const asked = await keyOf(w, 'Other', 'requested');
  assert.equal((await prepareReceivingKeyChange(w.deps, 'v', asked.id, 'withdraw')).withdrawn, true);
  assert.equal(await keyOf(w, 'Other'), undefined);
  assert.equal((await prepareReceivingKeyChange(w.deps, 'u', asked.id, 'add')).code, 'not_found');

  await w.db.update(schema.memberships).set({ role: 'maker' }).where(eq(schema.memberships.userId, 'v'));
  assert.equal((await requestReceivingKey(w.deps, 'v')).code, 'owner_only');
  await w.db.update(schema.memberships).set({ role: 'admin' }).where(eq(schema.memberships.userId, 'v'));

  await requestReceivingKey(w.deps, 'v');
  const again = await keyOf(w, 'Other', 'requested');
  const off = { ...w.deps, receiving: { ...w.deps.receiving, relay: null } };
  assert.equal((await prepareReceivingKeyChange(off, 'u', again.id, 'add')).code, 'relay_not_configured');
  assert.equal((await receivingState(off, 'u')).account.keys.relay, false);
  assert.equal(w.state.relayed.length, 0);
  // A key that was on the account and came off is never asked for again.
  w.state.relay = 'ok';
  await approve(w, 'u', w.owner, again.id, 'add');
  await approve(w, 'u', w.owner, again.id, 'remove');
  assert.equal((await requestReceivingKey(w.deps, 'v')).code, 'key_removed');
});

// ─── Review fixes: one key change at a time, and never the last key ──────

async function twoOwners() {
  const w = await world();
  await w.open();
  const v1 = await enrol(w, 'v', 'pk_v1');
  await requestReceivingKey(w.deps, 'v');
  assert.equal((await approve(w, 'u', w.owner, (await keyOf(w, 'Other', 'requested')).id, 'add')).ok, true);
  return { w, v1, uKey: await keyOf(w, 'Owner', 'active'), vKey: await keyOf(w, 'Other', 'active') };
}

test('one owner cannot remove both keys: while removing the other key is on its way, their own removal is refused', async () => {
  const { w, uKey, vKey } = await twoOwners();
  // u removes v; the answer is lost and NEAR has not run it yet.
  w.state.relay = 'lost_unsent';
  assert.equal((await approve(w, 'u', w.owner, vKey.id, 'remove')).ok, true);
  assert.equal((await keyOf(w, 'Other')).change.sent, true);
  // Straight away, u tries to remove their own key: refused, nothing sent.
  const sent = w.state.relayed.length;
  assert.equal((await prepareReceivingKeyChange(w.deps, 'u', uKey.id, 'remove')).code, 'change_in_progress');
  assert.equal(w.state.relayed.length, sent);
  assert.equal(w.state.keys.size, 2);
});

test('two owners removing their own keys at once: the second is refused, so one key always stays', async () => {
  const { w, v1, uKey, vKey } = await twoOwners();
  const first = await prepareReceivingKeyChange(w.deps, 'u', uKey.id, 'remove');
  assert.equal(first.ok, true);
  assert.equal((await prepareReceivingKeyChange(w.deps, 'v', vKey.id, 'remove')).code, 'change_in_progress');
  assert.equal((await approveReceivingKeyChange(w.deps, 'u', uKey.id, w.owner.assertion(first.sign.payload))).ok, true);
  // u's key is gone; v's is now the last one and cannot be removed.
  assert.deepEqual([...w.state.keys], [v1.keyText]);
  assert.equal((await prepareReceivingKeyChange(w.deps, 'v', vKey.id, 'remove')).code, 'last_signer');
});

test('a removal is sent only if the contract shows another working key on the account, as it is sent', async () => {
  const { w, v1, uKey } = await twoOwners();
  const prepared = await prepareReceivingKeyChange(w.deps, 'u', uKey.id, 'remove');
  assert.equal(prepared.ok, true);
  // v's key came off the account outside Splash: Splash's table still lists it.
  w.state.keys.delete(v1.keyText);
  const sent = w.state.relayed.length;
  assert.equal((await approveReceivingKeyChange(w.deps, 'u', uKey.id, w.owner.assertion(prepared.sign.payload))).code, 'last_signer');
  assert.equal(w.state.relayed.length, sent);
  assert.equal(w.state.keys.has(w.owner.keyText), true);
});

test('a request cannot be withdrawn under an add that is on its way, and a withdrawn request is never sent', async () => {
  const w = await world();
  await w.open();
  await enrol(w, 'v', 'pk_v1');
  await requestReceivingKey(w.deps, 'v');
  const asked = await keyOf(w, 'Other', 'requested');
  // Withdrawn after it was prepared and before it was approved: the approval sends nothing.
  const prepared = await prepareReceivingKeyChange(w.deps, 'u', asked.id, 'add');
  assert.equal((await prepareReceivingKeyChange(w.deps, 'v', asked.id, 'withdraw')).withdrawn, true);
  assert.equal((await approveReceivingKeyChange(w.deps, 'u', asked.id, w.owner.assertion(prepared.sign.payload))).ok, false);
  assert.equal(w.state.relayed.length, 0);
  // Asked again, approved, and the answer lost: it cannot be withdrawn while it may land.
  await requestReceivingKey(w.deps, 'v');
  w.state.relay = 'lost_unsent';
  assert.equal((await approve(w, 'u', w.owner, asked.id, 'add')).ok, true);
  assert.equal((await prepareReceivingKeyChange(w.deps, 'v', asked.id, 'withdraw')).code, 'change_in_progress');
  assert.equal((await keyOf(w, 'Other')).status, 'requested');
});

test('another owner cannot overwrite a change that one owner prepared', async () => {
  const { w, v1 } = await twoOwners();
  await w.db.insert(schema.users).values({ id: 'w', email: 'third@acme.test', name: 'Third', emailVerifiedAt: T0 });
  await w.db.insert(schema.memberships).values({ id: 'm-w', userId: 'w', orgId: 'acme', role: 'admin' });
  await enrol(w, 'w', 'pk_w1');
  await requestReceivingKey(w.deps, 'w');
  const third = await keyOf(w, 'Third', 'requested');
  const byU = await prepareReceivingKeyChange(w.deps, 'u', third.id, 'add');
  assert.equal(byU.ok, true);
  assert.equal((await prepareReceivingKeyChange(w.deps, 'v', third.id, 'add')).code, 'change_in_progress');
  assert.equal((await approveReceivingKeyChange(w.deps, 'u', third.id, w.owner.assertion(byU.sign.payload))).ok, true);
  assert.equal((await keyOf(w, 'Third')).status, 'active');
  void v1;
});
