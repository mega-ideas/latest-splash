/**
 * Converting a kept coin (suiUSDe) to USDC from the business wallet (Sky,
 * 20 Dec 2026): the swap Splash builds (lib/server/sui-v2-builders.ts
 * heldConversionTx), the strict reader that decides what a signer is shown and
 * refuses anything else (lib/wallet/wallet-tx-describe.ts, expect.deepbookSwap),
 * the signing purpose, the words on the signing screen, and the cost lines a
 * payer sees before sending (lib/wallet/fee-lines.ts). Offline: no network,
 * nothing is signed or sent.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { toBase58 } from '@mysten/sui/utils';

import { softPasskey } from './fixtures/soft-passkey.mjs';
import { buildBusinessMultisig } from '../lib/wallet/business-multisig.ts';
import { describeWalletTransaction, WalletTxRefused } from '../lib/wallet/wallet-tx-describe.ts';
import { heldConversionTx } from '../lib/server/sui-v2-builders.ts';
import { assertPurposeShape } from '../lib/server/wallet-signing.ts';
import { assertSponsorable } from '../lib/server/wallet-sponsor.ts';
import { HELD_CONVERSION_ROUTES } from '../lib/server/funding-conversion.ts';
import { RENDERED_ACTION_TYPES, signingItems } from '../lib/wallet-page/actions.ts';
import { cents, conversionFeeLines, feeCents, topUpFeeLines } from '../lib/wallet/fee-lines.ts';

const route = HELD_CONVERSION_ROUTES.SUI_USDE;
const CORE = '0x' + 'c0'.repeat(32);
const ACCOUNT = '0x' + 'ac'.repeat(32);
const OTHER_POOL = '0x' + '0b'.repeat(32);
const sponsor = Ed25519Keypair.fromSecretKey(new Uint8Array(32).fill(0x5a)).toSuiAddress();
const gas = { owner: sponsor, price: 1000n, budget: 20_000_000n, epoch: 900n, chain: toBase58(new Uint8Array(32).fill(7)), nonce: 42 };
const wallet = buildBusinessMultisig({ members: [softPasskey(), softPasskey(), softPasskey()].map((k, i) => ({ userId: `u${i}`, publicKey: k.publicKey })) });
const stranger = Ed25519Keypair.fromSecretKey(new Uint8Array(32).fill(0x11)).toSuiAddress();
const pool = { objectId: route.poolId, initialSharedVersion: 389750322 };
const AMOUNT = 500_000_000n;
const MIN = 496_000_000n;

const swap = (patch = {}) => ({
  packageId: route.packageId, poolId: route.poolId, baseType: route.baseType, quoteType: route.quoteType, deepType: route.deepType,
  baseSymbol: 'suiUSDe', quoteSymbol: 'USDC', amountInMinor: AMOUNT.toString(), minOutMinor: MIN.toString(), wallet: wallet.address, ...patch,
});
const expect = (patch = {}) => ({ corePackageId: CORE, accountId: ACCOUNT, deepbookSwap: swap(patch) });
const built = (patch = {}) => heldConversionTx({ wallet: wallet.address, deepbookPackageId: route.packageId, pool, baseType: route.baseType, quoteType: route.quoteType, deepType: route.deepType, amountInMinor: AMOUNT, minOutMinor: MIN, gas, ...patch });

/** The same swap built by hand, with one thing changed: what a compromised client might hand a signer. */
async function handBuilt(change = {}) {
  const c = { pool: route.poolId, min: MIN, amount: AMOUNT, to: wallet.address, proceedsTo: wallet.address, base: route.baseType, extra: null, skipDestroy: false, sender: wallet.address, ...change };
  const tx = new Transaction();
  const [sold] = tx.moveCall({ target: '0x2::balance::redeem_funds', typeArguments: [c.base], arguments: [tx.withdrawal({ amount: c.amount, type: c.base })] });
  const [coinIn] = tx.moveCall({ target: '0x2::coin::from_balance', typeArguments: [c.base], arguments: [sold] });
  const [noDeep] = tx.moveCall({ target: '0x2::coin::zero', typeArguments: [route.deepType], arguments: [] });
  const [unsold, bought, deepBack] = tx.moveCall({
    target: `${route.packageId}::pool::swap_exact_base_for_quote`,
    typeArguments: [c.base, route.quoteType],
    arguments: [tx.sharedObjectRef({ objectId: c.pool, initialSharedVersion: 1, mutable: true }), coinIn, noDeep, tx.pure.u64(c.min), tx.object.clock()],
  });
  const [ub] = tx.moveCall({ target: '0x2::coin::into_balance', typeArguments: [c.base], arguments: [unsold] });
  tx.moveCall({ target: '0x2::balance::send_funds', typeArguments: [c.base], arguments: [ub, tx.pure.address(c.to)] });
  if (c.extra === 'transfer') {
    tx.transferObjects([bought], tx.pure.address(stranger));
  } else {
    const [bb] = tx.moveCall({ target: '0x2::coin::into_balance', typeArguments: [route.quoteType], arguments: [bought] });
    tx.moveCall({ target: '0x2::balance::send_funds', typeArguments: [route.quoteType], arguments: [bb, tx.pure.address(c.proceedsTo)] });
  }
  if (c.skipDestroy) tx.transferObjects([deepBack], tx.pure.address(c.to));
  else tx.moveCall({ target: '0x2::coin::destroy_zero', typeArguments: [route.deepType], arguments: [deepBack] });
  if (c.extra === 'call') tx.moveCall({ target: '0x2::coin::zero', typeArguments: [route.deepType], arguments: [] });
  tx.setSender(c.sender);
  tx.setGasOwner(sponsor);
  tx.setGasPrice(1000);
  tx.setGasBudget(20_000_000);
  tx.setGasPayment([]);
  tx.setExpiration({ ValidDuring: { minEpoch: '900', maxEpoch: '901', minTimestamp: null, maxTimestamp: null, chain: gas.chain, nonce: 1 } });
  return tx.build();
}

test('the swap Splashz builds is read back exactly: pinned pool, coins, amount, minimum, and back to the wallet', async () => {
  const bytes = await built();
  const d = describeWalletTransaction(bytes, expect());
  assert.deepEqual(d.actions.map((a) => a.type), ['convert_withdraw', 'deepbook_swap', 'convert_return', 'convert_return', 'discard_empty_coin']);
  const s = d.actions[1];
  assert.equal(s.poolId, route.poolId);
  assert.equal(s.packageId, route.packageId);
  assert.equal(s.sell.amountMinor, AMOUNT.toString());
  assert.equal(s.minOutMinor, MIN.toString());
  assert.ok(d.actions.filter((a) => a.type === 'convert_return').every((a) => a.recipient === wallet.address));
  assert.equal(d.sender, wallet.address);
  assert.equal(d.gas.sponsored, true);
  assert.equal(d.gas.fromAddressBalance, true);
  assertSponsorable(d, { sponsor, senders: [wallet.address] });
  assertPurposeShape('held_conversion', d);
  // The hand-built twin of the same swap reads the same way: the reader checks the commands, not who built them.
  assert.deepEqual(describeWalletTransaction(await handBuilt(), expect()).actions, d.actions);
});

test('the strict reader refuses each tampered swap', async () => {
  const cases = [
    ['wrong pool', { pool: OTHER_POOL }, 'wrong_pool'],
    ['minimum lowered', { min: MIN - 1n }, 'wrong_minimum'],
    ['unsold remainder to someone else', { to: stranger }, 'wrong_recipient'],
    ['USDC to someone else', { proceedsTo: stranger }, 'wrong_recipient'],
    ['more sold than approved', { amount: AMOUNT + 1n }, 'wrong_amount'],
    ['a different coin sold', { base: route.quoteType.replace('usdc::USDC', 'usdc::USDT') }, 'wrong_asset'],
    ['an extra call', { extra: 'call' }, 'wrong_shape'],
    ['the USDC transferred out instead', { extra: 'transfer' }, 'wrong_shape'],
    ['the DEEP coin kept, not destroyed', { skipDestroy: true }, 'command_not_allowed'],
  ];
  for (const [name, change, code] of cases) {
    const bytes = await handBuilt(change);
    assert.throws(() => describeWalletTransaction(bytes, expect()), (e) => e instanceof WalletTxRefused && e.code === code, `${name}: expected ${code}`);
  }
  // The accepted swap itself names the wallet; a request for another wallet's swap is refused.
  await assert.rejects(async () => describeWalletTransaction(await built(), expect({ wallet: stranger })), (e) => e.code === 'wrong_sender');
  // An expectation with a lower minimum than the bytes, or another pool, is not these bytes either.
  await assert.rejects(async () => describeWalletTransaction(await built(), expect({ minOutMinor: (MIN + 1n).toString() })), (e) => e.code === 'wrong_minimum');
  await assert.rejects(async () => describeWalletTransaction(await built(), expect({ poolId: OTHER_POOL })), (e) => e.code === 'wrong_pool');
});

test('without the accepted swap, no DeepBook call is understood at all', async () => {
  const bytes = await built();
  assert.throws(() => describeWalletTransaction(bytes, { corePackageId: CORE, accountId: ACCOUNT, usdcType: route.quoteType }), (e) => e instanceof WalletTxRefused);
  // And a payment purpose never accepts the conversion's shape.
  const d = describeWalletTransaction(bytes, expect());
  assert.throws(() => assertPurposeShape('wallet_payment', d), (e) => e.code === 'wrong_shape');
  assert.throws(() => assertPurposeShape('rotation_transfer', d), (e) => e.code === 'wrong_shape');
});

test('the builder refuses a zero amount or minimum, and a coin sold for itself', async () => {
  assert.throws(() => built({ amountInMinor: 0n }), (e) => e.code === 'bad_amount');
  assert.throws(() => built({ minOutMinor: 0n }), (e) => e.code === 'bad_minimum');
  assert.throws(() => built({ quoteType: route.baseType }), (e) => e.code === 'bad_conversion');
});

test('every conversion command has words on the signing screen, with the pool and the minimum in full', async () => {
  for (const t of ['convert_withdraw', 'deepbook_swap', 'convert_return', 'discard_empty_coin']) assert.ok(RENDERED_ACTION_TYPES.includes(t), t);
  const d = describeWalletTransaction(await built(), expect());
  const items = signingItems(d.actions);
  assert.ok(items.every((i) => !i.unknown));
  assert.match(items[1].line, /Sell 500\.00 suiUSDe for USDC on DeepBook/);
  assert.match(items[1].line, /less than 496\.00 USDC, nothing is sold/);
  assert.ok(items[1].fields.some((f) => f.value === route.poolId && f.address));
  assert.ok(items[3].fields.some((f) => f.value === wallet.address));
});

test('the signing purpose and its migration are declared', async () => {
  const store = await readFile(new URL('../lib/server/wallet-signing-store.ts', import.meta.url), 'utf8');
  assert.match(store, /\| 'held_conversion'/);
  const sql = await readFile(new URL('../drizzle/0096_held_conversion_requests.sql', import.meta.url), 'utf8');
  assert.match(sql, /'subscription', 'held_conversion'\)\);/);
});

test('the route: owner only, rate-limited, an idempotency key, KYB ACTIVE fail-closed in production, the accepted quote re-checked', async () => {
  const src = await readFile(new URL('../app/api/wallet/convert/route.ts', import.meta.url), 'utf8');
  assert.match(src, /requireOwner\(route, 'convert a kept coin to USDC'\)/);
  assert.match(src, /limitWalletRequests\(route\)/);
  assert.match(src, /validClientKey\(request\.headers\.get\('idempotency-key'\)/);
  assert.match(src, /process\.env\.NODE_ENV !== 'production'/);
  assert.match(src, /=== 'ACTIVE'/);
  assert.match(src, /planHeldConversion\(/);
  // Only the address balance is sold, and never what is held.
  assert.match(src, /balance\.addressBalance/);
  assert.match(src, /heldUsdcMinor\(/);
  const ui = await readFile(new URL('../components/wallet/HoldingsCard.tsx', import.meta.url), 'utf8');
  assert.match(ui, /Convert: no route yet/);
});

test('fee lines: every cost of a top-up, from the quote only; the network fee in words', () => {
  const stable = topUpFeeLines({ lines: [{ label: 'x', amountMinor: '1200000' }], detail: { refundFeeIn: '300000' } }, { token: 'USDT', decimals: 6, chainLabel: 'Tron', kind: 'stable' });
  assert.deepEqual(stable.map((l) => [l.key, l.value]), [
    ['route', '1.20 USDC'],
    ['refund', '0.30 USDT'],
    ['gas', 'Paid from your wallet, set by the network'],
    ['splash', 'None on top-ups'],
  ]);
  assert.equal(stable[2].label, 'Network fee on Tron');
  const moving = topUpFeeLines({ lines: [], detail: { refundFeeIn: null, amountInUsd: 101.5, amountOutUsd: 100.25 } }, { token: 'TRX', decimals: 6, chainLabel: 'Tron', kind: 'volatile' });
  assert.equal(moving[0].value, 'about $1.25', "a coin whose price moves: the route's own dollar values");
  assert.equal(moving[1].value, 'None stated by the route');
  assert.equal(topUpFeeLines({ lines: [], detail: {} }, { token: 'SOL', decimals: 9, chainLabel: 'Solana', kind: 'volatile' })[0].value, 'Inside the rate');
  // Out of the receiving account nothing is sent on the payer's chain.
  assert.equal(topUpFeeLines({ lines: [], detail: {} }, { token: 'USDT', chainLabel: 'Tron' }, { originGas: false }).some((l) => l.key === 'gas'), false);
});

test('screen amounts are to the cent: minimums round down, estimates to the nearest, dust below a cent is <0.01', () => {
  assert.equal(cents('496903099', 'down'), '496.90');
  assert.equal(cents('496909999', 'down'), '496.90', 'never more than is guaranteed');
  assert.equal(cents('499405000'), '499.41');
  assert.equal(cents('499404999'), '499.40');
  assert.equal(feeCents('9999'), '<0.01');
  assert.equal(feeCents('10000'), '0.01');
  assert.equal(feeCents('0'), '0.00');
  assert.equal(feeCents(9_999_999_999n, 18), '<0.01', 'an 18-decimal coin');
});

test('fee lines: a conversion shows the DeepBook fee in the coin sold, the price impact, and Splashz paying the network', () => {
  const lines = conversionFeeLines({ symbol: 'suiUSDe', feeMinor: '124975', feeRateE9: '125000', valueLossBps: 14, unsoldMinor: '75025' });
  assert.deepEqual(lines.map((l) => [l.key, l.value]), [
    ['deepbook', '0.12 suiUSDe'],
    ['impact', '0.14%'],
    ['unsold', '0.08 suiUSDe'],
    ['gas', 'Paid by Splashz'],
    ['splash', 'None'],
  ]);
  assert.match(lines[0].note, /^0\.0125% of what is sold, taken in suiUSDe\.$/);
});
