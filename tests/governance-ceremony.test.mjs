/*
 * The launch transactions the governance multisig signs (scripts/governance-ceremony.mjs):
 * the exact calls, their order, and what is refused. Nothing here reaches a network.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { bcs } from '@mysten/sui/bcs';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { fromBase64, normalizeSuiAddress } from '@mysten/sui/utils';

import { FEE_CEILING_BPS, LAUNCH_SCHEDULE, PLANNED_SCHEDULE, splashFee } from '../lib/fees/schedule.ts';
import { applyTx, CHANGED_KINDS, idsFrom, multisigFrom, NEEDS, priceInWords, proposeTx, whyRefused, wrapTx } from '../scripts/governance-ceremony.mjs';

const U64_MAX = 2n ** 64n - 1n;
const id = (n) => normalizeSuiAddress(`0x${n}`);
const members = (seed) => ({ keys: [1, 2, 3].map((n) => Ed25519Keypair.fromSecretKey(new Uint8Array(32).fill(seed + n)).getPublicKey().toSuiPublicKey()), weights: [1, 1, 1], threshold: 2 });
const governance = multisigFrom('governance', members(10));
const finance = multisigFrom('finance', members(20));
const env = { SPLASH_CORE_PACKAGE_ID: id('c0'), SPLASH_SPEND_PACKAGE_ID: id('5e'), SPLASH_FEE_ADMIN_CAP_ID: id('fa'), SPLASH_FEE_CONFIG_ID: id('fc'), SPLASH_ADMIN_CAP_ID: id('ad'), SPLASH_COMPLIANCE_CONFIG_ID: id('cc'), SPLASH_UPGRADE_DELAY_PACKAGE_ID: id('de') };
const ids = idsFrom(env, NEEDS.propose);

/** The calls of a transaction, with their inputs read back. */
function calls(tx) {
  const data = tx.getData();
  const input = (arg) => {
    const i = data.inputs[arg.Input];
    return i.UnresolvedObject?.objectId ?? i.Object?.SharedObject?.objectId ?? (i.Pure ? fromBase64(i.Pure.bytes) : null);
  };
  return data.commands.map((c) => ({ call: `${c.MoveCall.package}::${c.MoveCall.module}::${c.MoveCall.function}`, types: c.MoveCall.typeArguments, args: c.MoveCall.arguments.map(input) }));
}
const u64s = (bytes) => bcs.vector(bcs.u64()).parse(bytes).map(BigInt);
const u64 = (bytes) => BigInt(bcs.u64().parse(bytes));
const keysOf = (bytes) => bcs.vector(bcs.vector(bcs.u8())).parse(bytes).map((k) => [...k]);

test('the prices proposed are the published ones, for every kind that changes', () => {
  assert.deepEqual(CHANGED_KINDS, [1, 2, 3, 4]);
  const got = calls(proposeTx(ids, governance, finance));
  CHANGED_KINDS.forEach((kind, i) => {
    const { call, args } = got[i];
    const planned = PLANNED_SCHEDULE[kind];
    assert.equal(call, `${env.SPLASH_CORE_PACKAGE_ID}::fee_config::propose_schedule`);
    assert.deepEqual(args.slice(0, 2), [env.SPLASH_FEE_ADMIN_CAP_ID, env.SPLASH_FEE_CONFIG_ID]);
    assert.equal(args[2][0], kind);
    assert.deepEqual(u64s(args[3]), planned.tiers.map((t) => t.upperMinor));
    assert.deepEqual(u64s(args[4]), planned.tiers.map((t) => t.bps));
    assert.equal(u64(args[5]), planned.minMinor);
    assert.equal(u64(args[6]), planned.maxMinor);
    assert.deepEqual(keysOf(args[7]), governance.keys);
  });
});

test('the contract accepts these prices', () => {
  // The rules of fee_config::build.
  for (const kind of CHANGED_KINDS) {
    const s = PLANNED_SCHEDULE[kind];
    assert.equal(s.tiers.at(-1).upperMinor, U64_MAX);
    s.tiers.forEach((t, i) => assert.ok(t.bps <= FEE_CEILING_BPS && (i === 0 || s.tiers[i - 1].upperMinor < t.upperMinor)));
    assert.ok(s.minMinor <= s.maxMinor);
  }
});

test('the recipient is the finance multisig, proposed by the governance multisig', () => {
  const tx = proposeTx(ids, governance, finance);
  assert.equal(tx.getData().sender, governance.address);
  const { call, args } = calls(tx)[CHANGED_KINDS.length];
  assert.equal(call, `${env.SPLASH_CORE_PACKAGE_ID}::fee_config::propose_fee_recipient`);
  assert.deepEqual(keysOf(args[2]), finance.keys);
  assert.deepEqual(keysOf(args[5]), governance.keys);
});

test('applied in one transaction: every price before the recipient that turns fees on', () => {
  const got = calls(applyTx(ids, governance));
  assert.deepEqual(got.map((c) => c.call.split('::').slice(1).join('::')), [
    ...CHANGED_KINDS.map(() => 'fee_config::apply_schedule'),
    'fee_config::apply_fee_recipient',
    'compliance_config::activate_addition',
  ]);
  assert.deepEqual(got.slice(0, CHANGED_KINDS.length).map((c) => c.args[2][0]), CHANGED_KINDS);
});

test('only splash_spend becomes a settlement app', () => {
  for (const tx of [proposeTx(ids, governance, finance), applyTx(ids, governance)]) {
    const last = calls(tx).at(-1);
    assert.deepEqual(last.types, [`${env.SPLASH_SPEND_PACKAGE_ID}::splash_spend::SettleWitness`]);
    assert.deepEqual(last.args.slice(0, 2), [env.SPLASH_ADMIN_CAP_ID, env.SPLASH_COMPLIANCE_CONFIG_ID]);
    assert.equal(last.args[2][0], 2);
  }
});

test('the upgrade right goes into the delay, by the governance multisig itself', () => {
  const [only, ...rest] = calls(wrapTx(idsFrom(env, NEEDS.wrap), governance, id('ca')));
  assert.equal(rest.length, 0);
  assert.equal(only.call, `${env.SPLASH_UPGRADE_DELAY_PACKAGE_ID}::upgrade_delay::wrap`);
  assert.equal(only.args[0], id('ca'));
  assert.deepEqual(keysOf(only.args[1]), governance.keys);
});

test('a multisig one person can sign for, a repeated key or a missing id is refused', () => {
  const m = members(30);
  assert.throws(() => multisigFrom('governance', { ...m, threshold: 1 }), /one member could sign alone/);
  assert.throws(() => multisigFrom('governance', { ...m, weights: [2, 1, 1] }), /one member could sign alone/);
  assert.throws(() => multisigFrom('governance', { ...m, keys: [m.keys[0], m.keys[0], m.keys[1]] }), /twice/);
  assert.throws(() => multisigFrom('governance', { ...m, weights: [1, 1] }), /one weight for each key/);
  assert.notEqual(multisigFrom('governance', { ...m, keys: [...m.keys].reverse() }).address, multisigFrom('governance', m).address);
  assert.throws(() => idsFrom({ ...env, SPLASH_ADMIN_CAP_ID: '0x1' }, NEEDS.propose), /SPLASH_ADMIN_CAP_ID/);
});

test('the words next to the bytes say the price that is charged', () => {
  assert.match(priceInWords(1, PLANNED_SCHEDULE[1]), /^wallet: 0%, at least 0\.25 USDC, at most 0\.25 USDC$/);
  assert.match(priceInWords(3, PLANNED_SCHEDULE[3]), /0\.05% from 1,000(\.00)? USDC, at least 0\.25 USDC$/);
  assert.equal(splashFee({ kind: 3, principalMinor: 2_000_000_000n, discountBps: 0, schedule: PLANNED_SCHEDULE }), 1_000_000n);
  assert.notDeepEqual(PLANNED_SCHEDULE[1], LAUNCH_SCHEDULE[1]);
  assert.match(whyRefused('MoveAbort ... abort code: 1302, in fee_config'), /24 hours/);
  assert.match(whyRefused('No valid gas coins found'), /a little SUI/);
});
