import assert from 'node:assert/strict';
import test from 'node:test';

import { bcs } from '@mysten/sui/bcs';
import { Transaction } from '@mysten/sui/transactions';
import { fromBase64, normalizeSuiAddress, toBase58 } from '@mysten/sui/utils';

import { V2BuildError, walletTransferOutTx } from '../lib/server/sui-v2-builders.ts';
import { assertPurposeShape } from '../lib/server/wallet-signing.ts';
import { assertSponsorable } from '../lib/server/wallet-sponsor.ts';
import { describeWalletTransaction } from '../lib/wallet/wallet-tx-describe.ts';

/**
 * Money out of the business wallet to one address (saved wallets, 0106): what
 * the bytes hold, what the signing screen reads from them on the device, and
 * what the server refuses to put in front of an owner.
 */

const id = (c) => `0x${c.repeat(64)}`;
const WALLET = id('a');
const SAVED = id('b');
const THIEF = id('c');
const USDC = `${id('5')}::usdc::USDC`;
const sponsor = { owner: id('e'), price: 1000n, budget: 50_000_000n, epoch: 10n, chain: toBase58(new Uint8Array(32).fill(7)), nonce: 1 };
const expect = { corePackageId: id('1'), accountId: id('2'), usdcType: USDC };
const coin = (c, balanceMinor) => ({ objectId: id(c), version: 7, digest: toBase58(new Uint8Array(32).fill(3)), balanceMinor });
const build = (over = {}) => walletTransferOutTx({ wallet: WALLET, recipient: SAVED, usdcType: USDC, amountMinor: 100_000_000n, coins: [], addressBalanceMinor: 500_000_000n, sponsor, ...over });
const shapeOf = (d, context, purpose = 'own_wallet_withdrawal') => assertPurposeShape(purpose, d, context);
const named = { recipient: SAVED, amountMinor: 100_000_000n };

test('from the address balance: one withdrawal and one transfer of exactly the amount', async () => {
  const d = describeWalletTransaction(await build(), expect);
  assert.equal(d.sender, normalizeSuiAddress(WALLET));
  assert.deepEqual(d.actions.map((a) => a.type), ['withdraw', 'send_funds']);
  assert.equal(d.actions[1].recipient, SAVED);
  assert.equal(d.actions[1].amountMinor, '100000000');
  for (const purpose of ['own_wallet_withdrawal', 'deposit_return']) assert.doesNotThrow(() => shapeOf(d, named, purpose));
});

test('from coins: they are gathered, the amount is split off, and what is left goes back to the wallet itself', async () => {
  const d = describeWalletTransaction(await build({ coins: [coin('6', 60_000_000n), coin('7', 70_000_000n)], addressBalanceMinor: 0n }), expect);
  const sends = d.actions.filter((a) => a.type === 'send_funds');
  assert.deepEqual(sends.map((s) => [s.recipient, s.amountMinor]), [[SAVED, '100000000'], [normalizeSuiAddress(WALLET), null]]);
  assert.doesNotThrow(() => shapeOf(d, named));
  assert.doesNotThrow(() => assertSponsorable(d, { sponsor: sponsor.owner, senders: [normalizeSuiAddress(WALLET)] }), 'Splashz pays the network fee for it');
});

test('coins and the address balance together, to the last unit: nothing is left behind', async () => {
  const d = describeWalletTransaction(await build({ coins: [coin('6', 60_000_000n)], addressBalanceMinor: 40_000_000n }), expect);
  assert.deepEqual(d.actions.filter((a) => a.type === 'send_funds').map((s) => [s.recipient, s.amountMinor]), [[SAVED, '100000000']]);
  assert.equal(d.actions.filter((a) => a.type === 'discard_empty_balance').length, 1);
  assert.doesNotThrow(() => shapeOf(d, named));
});

test('nothing is built for zero, for more than there is, or to the wallet itself', async () => {
  const code = async (over) => { try { await build(over); return null; } catch (e) { assert.ok(e instanceof V2BuildError, String(e)); return e.code; } };
  assert.equal(await code({ amountMinor: 0n }), 'bad_amount');
  assert.equal(await code({ amountMinor: -5n }), 'bad_amount');
  assert.equal(await code({ amountMinor: 500_000_001n }), 'insufficient_balance');
  assert.equal(await code({ recipient: WALLET }), 'same_wallet');
  assert.equal(await code({ recipient: WALLET.toUpperCase().replace('0X', '0x') }), 'same_wallet', 'the same address in other letters');
});

test('the server refuses bytes that pay someone else, another amount, two people, or no named address', async () => {
  const d = describeWalletTransaction(await build(), expect);
  assert.throws(() => shapeOf(d, { ...named, recipient: THIEF }));
  assert.throws(() => shapeOf(d, { ...named, amountMinor: 100_000_001n }));
  assert.throws(() => shapeOf(d, { recipient: SAVED }));
  assert.throws(() => shapeOf(d, { amountMinor: 100_000_000n }));
  assert.throws(() => shapeOf(d, { ...named, recipient: WALLET }));

  // The rest goes to a second address instead of back to the wallet.
  const tx = new Transaction();
  const [balance] = tx.moveCall({ target: '0x2::coin::into_balance', typeArguments: [USDC], arguments: [tx.objectRef(coin('6', 0n))] });
  const [part] = tx.moveCall({ target: '0x2::balance::split', typeArguments: [USDC], arguments: [balance, tx.pure.u64(100_000_000n)] });
  tx.moveCall({ target: '0x2::balance::send_funds', typeArguments: [USDC], arguments: [part, tx.pure.address(SAVED)] });
  tx.moveCall({ target: '0x2::balance::send_funds', typeArguments: [USDC], arguments: [balance, tx.pure.address(THIEF)] });
  const model = fromBase64(Buffer.from(await build()).toString('base64'));
  const data = Transaction.from(model).getData();
  tx.setSender(WALLET);
  tx.setGasOwner(data.gasData.owner);
  tx.setGasPrice(data.gasData.price);
  tx.setGasBudget(data.gasData.budget);
  tx.setGasPayment([]);
  tx.setExpiration(data.expiration);
  const two = await tx.build();
  let read = null;
  try { read = describeWalletTransaction(two, expect); } catch { /* refused on the device already */ }
  if (read) assert.throws(() => shapeOf(read, named), 'a second address is never signed for');
  assert.ok(bcs.TransactionData.parse(two), 'the bytes themselves are well formed');
});
