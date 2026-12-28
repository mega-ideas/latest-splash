/**
 * A single payment made up from the business wallet's USDC coins.
 *
 * Money sent from an ordinary Sui wallet arrives as coin objects. A payment
 * spends the wallet's address balance, so the first payment after such a top up
 * gathers the coins in the same transaction (gatherUsdc, one function shared
 * with money out to a saved wallet).
 *
 * What must hold:
 *   - when the address balance is enough, the bytes are what they were before;
 *   - the payment gets exactly the amount and the highest fee, and everything
 *     left goes back to the same wallet: any other shape is refused, by the
 *     server and by the reader on the owner's own device;
 *   - a coin another payment used first ends as "start it again", with nothing
 *     sent and nothing stuck, and never while the outcome is not known;
 *   - every path that spends the address balance only says so in one sentence.
 *
 * PGlite with every migration, a model chain and software passkeys. Nothing
 * reaches a network and nothing is signed for any network.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { Transaction, TransactionDataBuilder } from '@mysten/sui/transactions';
import { fromBase64, normalizeSuiAddress, toBase58 } from '@mysten/sui/utils';

import { approveFacts } from '../lib/approve/facts.ts';
import { requestOpenIntentPayment, requestPartnerTestDeposit, requestWalletBatch, requestWalletPayment, startBusinessWallet, usdcStillInCoins } from '../lib/server/business-wallet.ts';
import { createOwnWithdrawal, listOwnWithdrawals } from '../lib/server/own-wallet-withdrawals.ts';
import { payBatchFromWalletTx, payFromWalletTx, payOpenIntentFromWalletTx, V2BuildError, V2_KIND, walletTransferOutTx } from '../lib/server/sui-v2-builders.ts';
import { assertPurposeShape, cancelSigningRequest, MONEY_TAKEN_WORDS, moneyTaken, openSigningRequest, signingInbox, submitPartialSignature } from '../lib/server/wallet-signing.ts';
import { readSigningRequest } from '../lib/server/wallet-signing-store.ts';
import { assertSponsorable } from '../lib/server/wallet-sponsor.ts';
import * as T from '../lib/server/wallet-transfers.ts';
import { buildBusinessMultisig } from '../lib/wallet/business-multisig.ts';
import { reviewOnDevice } from '../lib/wallet/review-on-device.ts';
import { describeWalletTransaction, MAX_GATHERED_COINS } from '../lib/wallet/wallet-tx-describe.ts';
import { signingItems } from '../lib/wallet-page/actions.ts';
import { savedWorld } from './fixtures/saved-wallet-world.mjs';
import { input, setup as staffWorld, STAFF, staffKey, U } from './fixtures/staff-rule-world.mjs';
import { ACCOUNT, chainCfg, CHAIN_ID, expect, T0, USDC, world } from './fixtures/wallet-world.mjs';

const id = (c) => `0x${c.repeat(64)}`;
const fill = (n) => new Uint8Array(32).fill(n);
const digestOf = (n) => toBase58(fill(n));
const WALLET = id('a');
const PAYEE = id('b');
const THIEF = id('c');
const gas = { owner: id('e'), price: 1000n, budget: 50_000_000n, epoch: 10n, chain: CHAIN_ID, nonce: 1 };
const account = { objectId: ACCOUNT, initialSharedVersion: 9 };
const coin = (c, balanceMinor) => ({ objectId: id(c), version: 7, digest: digestOf(3), balanceMinor });

// ─── The bytes ──────────────────────────────────────────────────────────────

/** 100 USDC and at most 0.5 USDC of fee: the payment needs 100.5 USDC. */
const NEED = 100_500_000n;
const pay = (over = {}) => ({
  wallet: WALLET, account, paymentRef: fill(1), recipient: PAYEE, beneficiaryRef: new Uint8Array(), amountMinor: 100_000_000n, targetCurrency: 'USDC', fxRateUsdLocal: 1_000_000n,
  commitment: fill(2), kind: 1, railCommitment: fill(3), expiresAtMs: 2_000_000_000_000n, maxFeeMinor: 500_000n, settleByMs: 1_999_999_000_000n, contentHash: fill(4), walrusBlobId: fill(5), gas, ...over,
});
const out = (over) => walletTransferOutTx({ wallet: WALLET, recipient: PAYEE, usdcType: USDC, amountMinor: 100_000_000n, coins: [], addressBalanceMinor: 500_000_000n, sponsor: gas, ...over });
const from = (coins, addressBalanceMinor = 0n) => ({ coins, addressBalanceMinor });
const read = (bytes, usdcCoins) => describeWalletTransaction(bytes, { ...expect, ...(usdcCoins ? { usdcCoins } : {}) });
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('the bytes of every payment that does not need the coins are what they were before coins could be gathered', async () => {
  // Hashes taken from the builders as they stood before this change, for these same inputs.
  const plain = await payFromWalletTx(chainCfg, pay());
  assert.equal(sha(plain), '2c371be4727b219ebe7d62ec1e545aa3f1205d3795a2c8694dc41e2bf87cd376');
  assert.deepEqual(await payFromWalletTx(chainCfg, pay(), from([], NEED)), plain, 'exactly enough in the address balance');
  assert.deepEqual(await payFromWalletTx(chainCfg, pay(), from([coin('6', 900_000_000n)], NEED)), plain, 'coins that are not needed are not touched');

  const { wallet, account: a, gas: g, ...one } = pay();
  assert.equal(sha(await payBatchFromWalletTx(chainCfg, { wallet, account: a, gas: g, payments: [one, { ...one, paymentRef: fill(9), recipient: THIEF }] })), '6b9c6c9c265f0140c737705d5af61d4fccf1c74f7384298f1e2303aae6749056');
  assert.equal(
    sha(await payOpenIntentFromWalletTx(chainCfg, { wallet, account, intent: { objectId: id('d'), initialSharedVersion: 5 }, amountMinor: 100_000_000n, maxFeeMinor: 500_000n, settleByMs: 1_999_999_000_000n, contentHash: fill(4), walrusBlobId: fill(5), gas })),
    '0cda2600444569f0617b7702d2e12fa42f52bf0cad880d27bd8da62d7680f778',
  );
  for (const [over, hash] of [
    [{}, 'ed2e0293944906f1fefff55279aedc0ba7e6bf653b887426ba499231765c71be'],
    [{ coins: [coin('6', 60_000_000n), coin('7', 70_000_000n)], addressBalanceMinor: 0n }, '7bc25e27b92b24598dc23f16e75e01e1ac719d52e2343238cbbd8edbe0d0bdab'],
    [{ coins: [coin('6', 60_000_000n), coin('7', 30_000_000n)], addressBalanceMinor: 40_000_000n }, 'fdacc4c87def738c71940699c15f825c92b78a541c9f025439c16dff4d2e1ebc'],
    [{ coins: [coin('6', 60_000_000n)], addressBalanceMinor: 40_000_000n }, '11814447dd9965d0967b3e4bad7ef31a4f9eda86130ce331b13522f8d2998173'],
    [{ coins: [coin('6', 160_000_000n)], addressBalanceMinor: 4n }, 'b88234d11a226f31aed1c8616511eecb5868693bfb143475bd590f9a49109bd5'],
  ]) assert.equal(sha(await out(over)), hash, 'money out to a saved wallet, on the shared gathering');
});

const nameOf = (c) => (c.$kind === 'MoveCall' ? `${c.MoveCall.module}::${c.MoveCall.function}` : c.$kind);
const PAYMENT = ['payment_intent::create_for_wallet', 'payment_intent::confirm_from_business_wallet_balance', 'audit_anchor::anchor', 'payment_intent::delete_finalized'];
const u64 = (n) => Buffer.from(new BigUint64Array([n]).buffer).toString('base64');

test('coins only, coins with the address balance, and to the last unit: the payment gets exactly the amount and the fee, the rest goes back to the wallet', async () => {
  const plain = read(await payFromWalletTx(chainCfg, pay()));
  for (const [label, sources, ends] of [
    ['one coin', from([coin('6', 160_000_000n)]), 'send_funds'],
    ['two coins', from([coin('6', 60_000_000n), coin('7', 70_000_000n)]), 'send_funds'],
    ['coins and part of the address balance', from([coin('6', 60_000_000n), coin('7', 30_000_000n)], 40_000_000n), 'destroy_zero'],
    ['coins that cover it alone, with money in the address balance', from([coin('6', 160_000_000n)], 4n), 'send_funds'],
    ['exactly, from coins', from([coin('6', NEED)]), 'destroy_zero'],
    ['exactly, from both', from([coin('6', 60_000_000n)], 40_500_000n), 'destroy_zero'],
  ]) {
    const bytes = await payFromWalletTx(chainCfg, pay(), sources);
    const { commands, inputs } = Transaction.from(bytes).getData();
    const names = commands.map(nameOf);
    const split = names.indexOf('balance::split');
    assert.equal(names.filter((n) => n === 'balance::split').length, 1, `${label}: split once`);
    assert.equal(inputs[commands[split].MoveCall.arguments[1].Input].Pure.bytes, u64(NEED), `${label}: exactly the amount and the highest fee`);
    assert.equal(names.at(-1), `balance::${ends}`, label);
    assert.deepEqual(names.slice(split + 1, -1), PAYMENT, `${label}: one payment, between the split and the rest`);

    const d = read(bytes, sources.coins.map((c) => c.objectId));
    assert.deepEqual(d.actions[0], { type: 'withdraw', asset: plain.actions[0].asset, amountMinor: String(NEED), fromCoins: sources.coins.length }, label);
    assert.deepEqual(d.actions.slice(1), plain.actions.slice(1), `${label}: the payment itself reads the same as one from the address balance`);
    assert.doesNotThrow(() => assertPurposeShape('wallet_payment', d, {}), label);
    assert.doesNotThrow(() => assertSponsorable(d, { sponsor: normalizeSuiAddress(gas.owner), senders: [normalizeSuiAddress(WALLET)] }), 'Splashz pays the network fee for it');
  }
});

test('an owner reads the same words for a payment made up from coins as for any other', async () => {
  const plain = read(await payFromWalletTx(chainCfg, pay()));
  const gathered = read(await payFromWalletTx(chainCfg, pay(), from([coin('6', 60_000_000n), coin('7', 70_000_000n)])), [id('6'), id('7')]);
  const facts = (d) => ({ ...approveFacts({ ...d, code: 'aaaa bbbb cccc dddd' }) });
  assert.deepEqual(facts(gathered), facts(plain));
  assert.equal(facts(gathered).kind, 'payment');
  assert.deepEqual(signingItems(gathered.actions), signingItems(plain.actions));
});

test('nothing is built when the money is not there, or sits in more coins than one payment gathers', async () => {
  const code = async (sources) => { try { await payFromWalletTx(chainCfg, pay(), sources); return null; } catch (e) { assert.ok(e instanceof V2BuildError, String(e)); return e.code; } };
  assert.equal(await code(from([])), 'insufficient_balance');
  assert.equal(await code(from([coin('6', 60_000_000n)], 40_499_999n)), 'insufficient_balance', 'one unit short');
  const many = Array.from({ length: MAX_GATHERED_COINS + 1 }, (_, i) => ({ ...coin('6', 1_000_000n), objectId: `0x7${i.toString(16).padStart(63, '0')}` }));
  assert.equal(await code(from(many)), 'too_many_coins');
  const most = many.slice(1);
  assert.equal(read(await payFromWalletTx(chainCfg, pay(), from(most)), most.map((c) => c.objectId)).actions[0].fromCoins, MAX_GATHERED_COINS);
});

// ─── What the reader refuses ────────────────────────────────────────────────

/** The bytes of a payment from two coins and part of the address balance, changed by `edit`, and why the reader refuses them. */
async function refusedWhen(edit, { sources = from([coin('6', 60_000_000n), coin('7', 30_000_000n)], 60_000_000n), usdcCoins = [id('6'), id('7'), id('8')] } = {}) {
  const b = TransactionDataBuilder.fromBytes(await payFromWalletTx(chainCfg, pay(), sources));
  const at = (name) => b.commands.findIndex((c) => nameOf(c) === name);
  edit(b, at);
  let d;
  try {
    d = read(b.build(), usdcCoins);
  } catch (error) {
    return error.code;
  }
  return `accepted: ${JSON.stringify(d.actions.map((a) => a.type))}`;
}
/** A coin and an address split over the coins only, so there is a rest that goes back. */
const LEFT = { sources: from([coin('6', 60_000_000n), coin('7', 70_000_000n)]) };
const setPure = (b, arg, base64) => { b.inputs[arg.Input] = { $kind: 'Pure', Pure: { bytes: base64 } }; };
const addressBytes = (a) => Buffer.from(normalizeSuiAddress(a).slice(2), 'hex').toString('base64');

test('unchanged bytes are accepted, so each refusal below is for the one thing changed', async () => {
  assert.match(await refusedWhen(() => {}), /^accepted/);
  assert.match(await refusedWhen(() => {}, LEFT), /^accepted/);
});

test('a coin that is not the wallet’s, or that nobody read as its USDC, is refused', async () => {
  assert.equal(await refusedWhen(() => {}, { usdcCoins: [id('6')] }), 'foreign_coin');
  assert.equal(await refusedWhen(() => {}, { usdcCoins: [] }), 'foreign_coin');
  const bytes = await payFromWalletTx(chainCfg, pay(), from([coin('6', 160_000_000n)]));
  assert.throws(() => read(bytes), (e) => e.code === 'coins_unchecked', 'bytes that gather coins are never shown without the list the server read');
});

test('a coin of any other type is refused', async () => {
  const other = `${id('5')}::usdc::USDC`;
  for (const call of ['coin::into_balance', 'balance::redeem_funds', 'balance::join', 'balance::split']) {
    assert.equal(await refusedWhen((b, at) => { b.commands[at(call)].MoveCall.typeArguments = [other]; }), 'wrong_asset', call);
  }
  assert.equal(await refusedWhen((b, at) => { b.commands[at('balance::send_funds')].MoveCall.typeArguments = [other]; }, LEFT), 'wrong_asset');
});

test('what is left goes back to the same wallet and to nobody else', async () => {
  assert.equal(await refusedWhen((b, at) => setPure(b, b.commands[at('balance::send_funds')].MoveCall.arguments[1], addressBytes(THIEF)), LEFT), 'wrong_recipient');
  assert.equal(await refusedWhen((b, at) => setPure(b, b.commands[at('balance::send_funds')].MoveCall.arguments[1], addressBytes(PAYEE)), LEFT), 'wrong_recipient', 'not even to the payee');
  assert.notEqual(await refusedWhen((b) => { b.commands.pop(); }, LEFT), 'accepted', 'and it cannot be left out');
});

test('a second split, a second payment, a transfer, a reused or an unused input: anything but that one shape is refused', async () => {
  const refusals = {
    'more than the payment needs is split off': [(b, at) => setPure(b, b.commands[at('balance::split')].MoveCall.arguments[1], u64(NEED + 1n)), LEFT],
    'less than the payment needs is split off': [(b, at) => setPure(b, b.commands[at('balance::split')].MoveCall.arguments[1], u64(NEED - 1n)), LEFT],
    'the payment is given everything': [(b, at) => { b.commands[at('payment_intent::confirm_from_business_wallet_balance')].MoveCall.arguments[5] = b.commands[at('balance::split')].MoveCall.arguments[0]; }, LEFT],
    'a coin is handed to someone after it': [(b) => { b.commands.push({ $kind: 'TransferObjects', TransferObjects: { objects: [{ $kind: 'Input', Input: 0, type: 'object' }], address: { $kind: 'Input', Input: 1, type: 'pure' } } }); }, LEFT],
    'the rest is sent twice': [(b) => { b.commands.push(structuredClone(b.commands.at(-1))); }, LEFT],
    'a coin is merged with itself': [(b) => { b.commands[0].MergeCoins.sources = [b.commands[0].MergeCoins.destination]; }, LEFT],
    'the gas coin is merged in': [(b) => { b.commands[0].MergeCoins.sources = [{ $kind: 'GasCoin', GasCoin: true }]; }, LEFT],
    'an input nothing uses is carried along': [(b) => { b.inputs.push({ $kind: 'Pure', Pure: { bytes: u64(1n) } }); }, LEFT],
    'the withdrawal is from the gas sponsor': [(b) => { const w = b.inputs.find((i) => i.$kind === 'FundsWithdrawal'); w.FundsWithdrawal.withdrawFrom = { $kind: 'Sponsor', Sponsor: true }; }, undefined],
  };
  for (const [what, [edit, options]] of Object.entries(refusals)) {
    const said = await refusedWhen(edit, options);
    assert.ok(said && !said.startsWith('accepted'), `${what}: ${said}`);
  }
});

test('gathering coins belongs to a single payment: the same bytes are refused for every other kind of request', async () => {
  const d = read(await payFromWalletTx(chainCfg, pay(), from([coin('6', 160_000_000n)])), [id('6')]);
  for (const purpose of ['wallet_batch', 'partner_payout', 'near_bsc_payout', 'own_wallet_withdrawal', 'deposit_return', 'staff_rule_payment', 'wallet_migration']) {
    assert.throws(() => assertPurposeShape(purpose, d, { recipient: PAYEE, amountMinor: 100_000_000n }), purpose);
  }
});

// ─── A business that was topped up with coins ───────────────────────────────

const sign = async (key, view) => (await key.keypair.signTransaction(fromBase64(view.transactionBytes))).signature;
const PAY_TO = normalizeSuiAddress(`0x${'77'.repeat(32)}`);
let ref = 40;
const payment = (over = {}) => ({
  paymentRef: fill(++ref), recipient: PAY_TO, beneficiaryRef: new Uint8Array(), amountMinor: 250_000_000n, targetCurrency: 'USDC', fxRateUsdLocal: 1_000_000n, commitment: fill(2), kind: 1, railCommitment: fill(3),
  expiresAtMs: BigInt(T0.getTime() + 7 * 24 * 3_600_000), maxFeeMinor: 250_000n, settleByMs: BigInt(T0.getTime() + 5 * 60_000), contentHash: fill(4), walrusBlobId: new TextEncoder().encode('blob-1'), ...over,
});

const NODE_SAYS = {
  changed: (c) => `Transaction needs to be rebuilt because object ${c} version 0x7 is unavailable for consumption, current version: 0x8`,
  gone: (c) => `Could not find the referenced object ${c} at version Some(SequenceNumber(7))`,
  locked: (c) => `Object ${c} already locked by a different transaction: TransactionDigest(abc)`,
  reserved: (c) => `Transaction is rejected as invalid by more than 1/3 of validators by stake (non-retriable). Object ${c} is reserved for another transaction`,
};

/**
 * The model chain keeps no coins. This gives the wallet some and applies the
 * one rule that matters here: bytes that name a coin another transaction has
 * used are refused, in the node's own words.
 */
function giveCoins(w, wallet, coins, addressBalanceMinor = 0n) {
  const held = new Map(coins.map((c) => [normalizeSuiAddress(c.objectId), c]));
  const chain = w.signing.chain;
  const { simulate, execute } = chain;
  const total = () => [...held.values()].reduce((s, c) => s + c.balanceMinor, 0n);
  const sync = (addressBalance) => w.balances.set(wallet, { coinMinor: total(), addressBalanceMinor: addressBalance });
  sync(addressBalanceMinor);
  w.ctx.listUsdcCoins = async () => ({ coins: [...held.values()], more: false });
  const named = (bytes) => Transaction.from(bytes).getData().inputs.flatMap((i) => (i.Object?.ImmOrOwnedObject ? [normalizeSuiAddress(i.Object.ImmOrOwnedObject.objectId)] : []));
  const missing = (bytes) => named(bytes).find((c) => !held.has(c));
  chain.simulate = async (bytes) => (missing(bytes) ? { success: false, error: NODE_SAYS.gone(missing(bytes)) } : simulate(bytes));
  chain.execute = async (bytes, signatures) => {
    if (missing(bytes)) throw new Error(NODE_SAYS.gone(missing(bytes)));
    const result = await execute(bytes, signatures);
    const used = named(bytes);
    if (result.success && used.length > 0) {
      const spent = used.reduce((s, c) => s + held.get(c).balanceMinor, 0n);
      for (const c of used) held.delete(c);
      sync(w.balances.get(wallet).addressBalanceMinor + spent - 250_250_000n);
    }
    return result;
  };
  return { held, take: (c) => { held.delete(normalizeSuiAddress(c)); sync(w.balances.get(wallet).addressBalanceMinor); }, total };
}

async function business({ coins = [coin('6', 200_000_000n), coin('7', 100_000_000n)], addressBalanceMinor = 0n } = {}) {
  const w = await world();
  const started = await startBusinessWallet(w.ctx, { orgId: 'acme', requestedBy: 'u-founder', founder: { userId: 'u-founder', passkeyPublicKey: w.keys.founder.publicKey }, owners: w.owners });
  assert.equal(started.ok, true, JSON.stringify(started));
  const submit = async (who, view) => submitPartialSignature(w.signing, { orgId: 'acme', userId: who === 'founder' ? 'u-founder' : `u-${who}`, id: view.id, signature: await sign(w.keys[who], view), digest: view.digest });
  await submit('founder', started.request);
  const [register] = await signingInbox(w.signing, { orgId: 'acme', userId: 'u-two' });
  await submit('two', register);
  assert.equal((await submit('three', register)).request.status, 'executed');
  const built = buildBusinessMultisig({ members: w.owners });
  const members = { multisigPublicKey: built.multisigPublicKey, members: built.members.map((m) => ({ userId: m.userId, publicKey: m.suiPublicKey, weight: m.weight })) };
  await w.screenClear(PAY_TO);
  await w.saveRecipient(PAY_TO);
  const waits = [];
  w.signing.pause = async (ms) => { waits.push(ms); };
  const ledger = giveCoins(w, normalizeSuiAddress(built.address), coins, addressBalanceMinor);
  const open = (over) => requestWalletPayment(w.ctx, { orgId: 'acme', requestedBy: 'u-founder', wallet: members, payment: payment(over) });
  const stored = (view) => readSigningRequest(w.db, 'acme', view.id);
  return { w, wallet: normalizeSuiAddress(built.address), members, submit, open, stored, ledger, waits };
}

test('the first payment after a top up in coins: owners sign, it is sent, and the rest is in the payment balance for the next one', async () => {
  const t = await business();
  const opened = await t.open();
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const mine = reviewOnDevice(opened.request);
  assert.equal(mine.actions[0].fromCoins, 2, 'the owner’s own device reads and accepts the gathering');
  assert.equal(mine.actions[0].amountMinor, '250250000');
  assert.throws(() => reviewOnDevice({ ...opened.request, expect: { ...opened.request.expect, usdcCoins: undefined } }), (e) => e.code === 'coins_unchecked');

  assert.equal((await t.submit('founder', opened.request)).ok, true);
  const last = await t.submit('two', opened.request);
  assert.equal(last.request.status, 'executed', JSON.stringify(last));
  assert.deepEqual(t.w.balances.get(t.wallet), { coinMinor: 0n, addressBalanceMinor: 49_750_000n });

  const next = await t.open({ amountMinor: 40_000_000n });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(reviewOnDevice(next.request).actions[0].fromCoins, undefined, 'the next payment needs no gathering');
  await t.w.client.close();
});

test('coins that are not needed are not even read, and a wallet that is short, spread too thin or unreadable is told so', async () => {
  const t = await business({ addressBalanceMinor: 250_250_000n });
  const list = t.w.ctx.listUsdcCoins;
  t.w.ctx.listUsdcCoins = async () => assert.fail('the address balance covers it');
  assert.equal((await t.open()).ok, true);
  t.w.ctx.listUsdcCoins = list;

  const short = await t.open({ amountMinor: 600_000_000n });
  assert.deepEqual([short.status, short.code, short.error], [409, 'insufficient_balance', 'Your Splashz wallet does not hold enough USDC for this.']);
  t.w.ctx.listUsdcCoins = async () => ({ coins: [coin('6', 1_000_000n)], more: true });
  const thin = await t.open({ amountMinor: 400_000_000n });
  assert.deepEqual([thin.status, thin.code], [409, 'too_many_coins']);
  assert.match(thin.error, /too many small parts/);
  t.w.ctx.listUsdcCoins = async () => ({ coins: [coin('6', 900_000_000n)], more: true });
  assert.equal((await t.open({ amountMinor: 400_000_000n })).ok, true, 'more coins than one payment gathers is fine when the first ones cover it');
  t.w.ctx.listUsdcCoins = async () => { throw new Error('the node is down'); };
  assert.equal((await t.open({ amountMinor: 400_000_000n })).code, 'balance_unreadable');
  await t.w.client.close();
});

test('the server does not open bytes whose coins it did not list itself', async () => {
  const t = await business();
  const opened = await t.open();
  const again = (over) => openSigningRequest(t.w.signing, { orgId: 'acme', requestedBy: 'u-founder', purpose: 'wallet_payment', dedupeKey: `other-${++ref}`, transactionBytes: fromBase64(opened.request.transactionBytes), signer: { kind: 'multisig', ...t.members }, gasMode: 'sponsored', ...over });
  assert.equal((await cancelSigningRequest(t.w.signing, { orgId: 'acme', userId: 'u-founder', id: opened.request.id })).ok, true);
  assert.equal((await again({})).code, 'coins_unchecked');
  assert.equal((await again({ usdcCoins: [id('6')] })).code, 'foreign_coin');
  assert.equal((await again({ usdcCoins: [id('6'), id('7')], purpose: 'wallet_batch', batch: [] })).code, 'coins_unchecked', 'only a single payment is given a list at all');
  assert.equal((await again({ usdcCoins: [id('6'), id('7')] })).code, 'request_open', 'with the right list the bytes are read and accepted; the same bytes are only never stored twice');
  await t.w.client.close();
});

// ─── Someone else used the coin first ───────────────────────────────────────

test('two payments opened on the same coins: the first is sent, the second ends as "start it again" and then can be', async () => {
  const t = await business();
  const one = await t.open();
  const payTwo = { paymentRef: fill(200), amountMinor: 45_000_000n };
  const two = await t.open(payTwo);
  assert.equal(two.ok, true, JSON.stringify(two));
  for (const who of ['founder', 'two']) await t.submit(who, one.request);
  assert.equal((await t.stored(one.request)).status, 'executed');

  await t.submit('founder', two.request);
  const sent = t.w.executed.length;
  const last = await t.submit('two', two.request);
  assert.equal(last.request.status, 'failed');
  const row = await t.stored(two.request);
  assert.equal(row.error, MONEY_TAKEN_WORDS);
  assert.equal(t.w.executed.length, sent, 'nothing was sent');

  const again = await t.open(payTwo);
  assert.equal(again.ok, true, `the same payment can be started again at once: ${JSON.stringify(again)}`);
  assert.notEqual(again.request.id, two.request.id);
  for (const who of ['founder', 'two']) await t.submit(who, again.request);
  assert.equal((await t.stored(again.request)).status, 'executed');
  await t.w.client.close();
});

test('the coin is taken in the moment the payment is sent: closed as "start it again" for every way the network says it, after the digest was read twice', async () => {
  const t = await business();
  const chain = t.w.signing.chain;
  const { execute, read: readBack } = chain;
  for (const [name, says] of Object.entries(NODE_SAYS)) {
    const opened = await t.open();
    await t.submit('founder', opened.request);
    let reads = 0;
    chain.execute = async () => { throw new Error(says(id('6'))); };
    chain.read = async (d) => { if (d === opened.request.digest) reads += 1; return readBack(d); };
    const last = await t.submit('two', opened.request);
    assert.equal(last.request.status, 'failed', name);
    assert.equal((await t.stored(opened.request)).error, MONEY_TAKEN_WORDS, name);
    assert.equal(reads, 2, `${name}: the digest is asked for, and once more after a wait`);
  }
  assert.equal(t.waits.length, Object.keys(NODE_SAYS).length);
  assert.ok(t.waits.every((ms) => ms > 0));
  Object.assign(chain, { execute, read: readBack });
  assert.equal((await t.open()).ok, true);
  await t.w.client.close();
});

test('our own payment that landed is never called failed, and an answer that never came stays unknown', async () => {
  const t = await business({ coins: [coin('6', 900_000_000n)] });
  const chain = t.w.signing.chain;
  const { execute, read: readBack } = chain;

  // It landed, the node answers late: the first read sees nothing, the second does.
  const landed = await t.open();
  await t.submit('founder', landed.request);
  let reads = 0;
  chain.execute = async (bytes, signatures) => { await execute(bytes, signatures); throw new Error(NODE_SAYS.changed(id('6'))); };
  chain.read = async (d) => (reads++ === 0 ? null : readBack(d));
  assert.equal((await t.submit('two', landed.request)).request.status, 'executed');
  assert.equal(reads, 2);
  chain.read = readBack;

  t.w.ctx.listUsdcCoins = async () => ({ coins: [coin('7', 900_000_000n)], more: false });
  t.w.balances.set(t.wallet, { coinMinor: 900_000_000n, addressBalanceMinor: 0n });
  t.ledger.held.set(normalizeSuiAddress(id('7')), coin('7', 900_000_000n));
  const lost = await t.open();
  await t.submit('founder', lost.request);
  chain.execute = async () => { throw new Error(`timeout while object ${id('7')} is unavailable for consumption`); };
  assert.equal((await t.submit('two', lost.request)).request.status, 'unknown', 'a timeout is not an answer, whatever else it mentions');
  await t.w.client.close();
});

test('a coin taken before anyone is asked to sign: the person is told to start again, whether the dry run says it or throws it', async () => {
  const t = await business();
  const chain = t.w.signing.chain;
  const { simulate } = chain;
  for (const dryRun of [async () => ({ success: false, error: NODE_SAYS.changed(id('6')) }), async () => { throw new Error(NODE_SAYS.gone(id('6'))); }]) {
    chain.simulate = dryRun;
    const refused = await t.open();
    assert.deepEqual([refused.ok, refused.status, refused.code, refused.error], [false, 409, 'money_used', MONEY_TAKEN_WORDS]);
  }
  chain.simulate = async () => ({ success: false, error: 'MoveAbort(E_FROZEN)' });
  assert.equal((await t.open()).code, 'simulation_failed', 'any other refusal is said as before');
  chain.simulate = simulate;
  assert.equal((await t.open()).ok, true);
  await t.w.client.close();
});

test('a dropped connection is never read as a used coin', () => {
  for (const text of ['fetch failed', 'timeout', 'Request timed out', 'socket hang up', '503 Service Unavailable', 'the operation was aborted: object is unavailable for consumption', 'DEADLINE_EXCEEDED: could not find the referenced object']) {
    assert.equal(moneyTaken(new Error(text)), false, text);
  }
  for (const says of Object.values(NODE_SAYS)) assert.equal(moneyTaken(new Error(says(id('6')))), true, says(id('6')));
  assert.equal(moneyTaken(undefined), false);
});

test('money out to a saved wallet, made from coins another payment used first, ends the same way and can be asked for again', async () => {
  const w = await savedWorld();
  const to = await w.savedOut('Treasury');
  await w.deliver({ sender: to.address, amount: 300_000_000n });
  const ledger = giveCoins(w, w.wallet, [coin('6', 200_000_000n), coin('7', 100_000_000n)]);
  const ask = (n) => createOwnWithdrawal(w.out(), { userId: 'u-founder', clientKey: `wd-coins-key-00000${n}`, sourceId: to.id, amountMinor: '100000000' });
  const made = await ask(1);
  assert.equal(made.ok, true, JSON.stringify(made));
  await w.sign('u-founder', made.request);
  ledger.take(id('6'));
  const last = await w.sign('u-two', made.request);
  assert.equal(last.request.status, 'failed', JSON.stringify(last));
  assert.equal((await readSigningRequest(w.db, 'acme', made.request.id)).error, MONEY_TAKEN_WORDS);
  assert.equal((await listOwnWithdrawals(w.out()))[0].status, 'failed');
  const again = await ask(2);
  assert.equal(again.ok, true, JSON.stringify(again));
  await w.client.close();
});

// ─── The paths that spend the address balance only ──────────────────────────

const SENTENCE = 'Some of your USDC still has to be moved into your payment balance. The next single payment an owner signs does that by itself.';

test('a batch, a waiting payment, a payout and a test deposit do not gather coins: one plain sentence, and nothing for the owners to sign', async () => {
  const t = await business();
  const simulated = t.w.simulated.length;
  const batch = () => requestWalletBatch(t.w.ctx, { orgId: 'acme', requestedBy: 'u-founder', wallet: t.members, batchId: `b${++ref}`, payments: [payment({ amountMinor: 20_000_000n }), payment({ amountMinor: 30_000_000n })] });
  const refused = await batch();
  assert.deepEqual([refused.ok, refused.status, refused.code, refused.error], [false, 409, 'usdc_in_coins', SENTENCE]);

  t.w.model.addIntent({ id: id('d'), account: ACCOUNT, recipient: PAY_TO, amountMinor: 20_000_000n, asset: USDC, kind: 1, targetCurrency: 'USDC', fxRateUsdLocal: 1_000_000n, status: 0, expiresAtMs: BigInt(T0.getTime() + 86_400_000), initialSharedVersion: 5 });
  const waiting = await requestOpenIntentPayment(t.w.ctx, { orgId: 'acme', requestedBy: 'u-founder', wallet: t.members, intentId: id('d'), maxFeeMinor: 20_000n, settleByMs: BigInt(T0.getTime() + 60_000), contentHash: fill(4), walrusBlobId: new TextEncoder().encode('blob-1') });
  assert.deepEqual([waiting.ok, waiting.status, waiting.code, waiting.error], [false, 409, 'usdc_in_coins', SENTENCE]);

  const asked = { orgId: 'acme', requestedBy: 'u-founder', wallet: t.members };
  for (const [what, refusal] of Object.entries({
    'a bank payout': await requestWalletPayment(t.w.ctx, { ...asked, payment: payment({ amountMinor: 20_000_000n, kind: V2_KIND.BANK_PAYOUT }), withdrawal: { depositAddress: PAY_TO, beneficiaryRef: 'ref' } }),
    'a payout on BNB Chain': await requestWalletPayment(t.w.ctx, { ...asked, payment: payment({ amountMinor: 20_000_000n, kind: V2_KIND.EXCHANGE }), nearBsc: { depositAddress: PAY_TO, summaryText: { headline: 'x', lines: [] } } }),
    'a test deposit': await requestPartnerTestDeposit(t.w.ctx, { ...asked, depositAddress: PAY_TO, amountMinor: 1_000_000n, dedupeKey: 'test-deposit' }),
  })) assert.deepEqual([refusal.ok, refusal.status, refusal.code, refusal.error], [false, 409, 'usdc_in_coins', SENTENCE], what);
  assert.equal(t.w.simulated.length, simulated, 'nothing was built');

  // Only a payment larger than the payment balance gathers, so with some in it the sentence says how large.
  t.w.balances.set(t.wallet, { coinMinor: 300_000_000n, addressBalanceMinor: 12_500_000n });
  assert.equal((await batch()).error, 'Some of your USDC still has to be moved into your payment balance. The next single payment above 12.50 USDC an owner signs does that by itself.');
  t.w.balances.set(t.wallet, { coinMinor: 300_000_000n, addressBalanceMinor: 60_000_000n });
  const enough = await batch();
  assert.equal(enough.ok, true, JSON.stringify(enough));
  await t.w.client.close();
});

test('the sentence is only said when it is true: enough in all, and not enough in the payment balance', async () => {
  const ctx = (coinMinor, addressBalanceMinor) => ({ readUsdc: async () => ({ coinMinor, addressBalanceMinor }) });
  assert.equal(await usdcStillInCoins(ctx(0n, 100n), WALLET, 100n), null);
  assert.equal(await usdcStillInCoins(ctx(50n, 49n), WALLET, 100n), null, 'the money is not there at all: said elsewhere, as it was');
  assert.equal((await usdcStillInCoins(ctx(51n, 49n), WALLET, 100n)).code, 'usdc_in_coins');
  assert.equal(await usdcStillInCoins({}, WALLET, 100n), null);
  assert.equal(await usdcStillInCoins({ readUsdc: async () => { throw new Error('down'); } }, WALLET, 100n), null);
});

test('a team member’s payment under a rule says the same sentence and keeps nothing', async () => {
  const t = await staffWorld();
  await t.give(t.rule(staffKey.address));
  t.w.balances.set(t.wallet.address, { coinMinor: U(5_000), addressBalanceMinor: 0n });
  const refused = await T.createTransfer(t.deps(), STAFF, input(t.recipientId));
  assert.deepEqual([refused.ok, refused.status, refused.code, refused.error], [false, 409, 'usdc_in_coins', SENTENCE]);
  t.w.balances.set(t.wallet.address, { coinMinor: 0n, addressBalanceMinor: U(5_000) });
  const paid = await T.createTransfer(t.deps(), STAFF, input(t.recipientId));
  assert.equal(paid.ok, true, `the same press works once the money is there: ${JSON.stringify(paid)}`);
  await t.w.client.close();
});
