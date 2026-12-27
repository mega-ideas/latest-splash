import { test } from 'node:test';
import assert from 'node:assert/strict';

// "Try a payment" on the Jade landing (handoff 19 Dec 2026). Every price it
// shows must come from the fee schedule the app uses; nothing is hard-coded.
const {
  parseTryAmount,
  cleanTryAmountInput,
  tryPayment,
  tryPayToOptions,
  landingFeeRows,
  anyWalletPrice,
  TRY_NETWORKS,
} = await import('../lib/landing/try-it.ts');
const { LAUNCH_SCHEDULE, FEE_KIND, splashFee } = await import('../lib/fees/schedule.ts');
const { kindPrice, formatUsdc } = await import('../lib/fees/copy.ts');
const { DEFAULT_SECOND_APPROVAL_MINOR } = await import('../lib/transfer/plan.ts');

const ctx = { schedule: LAUNCH_SCHEDULE, feesOn: true, thresholdMinor: DEFAULT_SECOND_APPROVAL_MINOR };
const base = { coin: 'USDC', from: 'splash', network: 'Sui', amountMinor: 5_000_000_000n, to: 'biz' };

test('amounts parse to USDC minor units, two decimals at most', () => {
  assert.equal(parseTryAmount('5000'), 5_000_000_000n);
  assert.equal(parseTryAmount('12.5'), 12_500_000n);
  assert.equal(parseTryAmount('1,000.25'), 1_000_250_000n);
  assert.equal(parseTryAmount('1.234'), null);
  assert.equal(parseTryAmount(''), null);
  assert.equal(parseTryAmount('abc'), null);
  assert.equal(cleanTryAmountInput('1a2.345'), '12.34');
});

test('Bitcoin is not offered; USDT can arrive on Tron', () => {
  for (const nets of Object.values(TRY_NETWORKS)) assert.ok(!nets.some((n) => /bitcoin|btc/i.test(n)));
  assert.ok(TRY_NETWORKS.USDT.includes('Tron'));
  assert.ok(!TRY_NETWORKS.USDC.includes('Tron'));
});

test('a payment to a Splash business uses the business price from the schedule', () => {
  const r = tryPayment(base, ctx);
  const expected = splashFee({ kind: FEE_KIND.SPLASH_BUSINESS, principalMinor: base.amountMinor, discountBps: 0, schedule: LAUNCH_SCHEDULE });
  assert.equal(r.fee, expected === 0n ? 'Free' : `${formatUsdc(expected)} USDC`);
  assert.equal(r.arrives, 'In seconds');
  assert.equal(r.converts, false);
  assert.equal(r.cta, 'Approve and send');
});

test('paying a wallet goes to Sui at the wallet price; other chains say soon', () => {
  const r = tryPayment({ ...base, to: 'wallet' }, ctx);
  const expected = splashFee({ kind: FEE_KIND.WALLET, principalMinor: base.amountMinor, discountBps: 0, schedule: LAUNCH_SCHEDULE });
  assert.equal(r.fee, expected === 0n ? 'Free' : `${formatUsdc(expected)} USDC`);
  assert.equal(r.arrives, 'In seconds');
  assert.match(r.feeNote, /Other chains soon/);
  assert.doesNotMatch(r.route, /any chain/);
});

test('USDT, or USDC from another chain, converts through NEAR Intents and takes minutes', () => {
  const tron = tryPayment({ ...base, coin: 'USDT', from: 'any', network: 'Tron' }, ctx);
  assert.equal(tron.converts, true);
  assert.equal(tron.arrives, 'In a few minutes');
  assert.match(tron.route, /USDT from your own wallet on Tron becomes USDC through NEAR Intents, settles on Sui/);

  const arb = tryPayment({ ...base, from: 'any', network: 'Arbitrum' }, ctx);
  assert.equal(arb.converts, true);
  assert.match(arb.route, /USDC from your own wallet on Arbitrum becomes USDC through NEAR Intents/);

  const sui = tryPayment({ ...base, from: 'any', network: 'Sui' }, ctx);
  assert.equal(sui.converts, false);
});

test('a network that does not carry the coin falls back to its first network', () => {
  const r = tryPayment({ ...base, coin: 'USDT', from: 'any', network: 'Sui' }, ctx);
  assert.match(r.route, new RegExp(`on ${TRY_NETWORKS.USDT[0]}`));
});

test('a bank payout is dated, carries the off-ramp quote, and joins a list', () => {
  const r = tryPayment({ ...base, to: 'bank' }, ctx);
  assert.equal(r.arrives, 'From Q1 2027');
  assert.match(r.fee, /off-ramp quote$/);
  assert.equal(r.cta, 'Join the bank payout list');
  assert.doesNotMatch(JSON.stringify(r), /licensed/i);
});

test('above the threshold a second owner approves; a typed large amount asks to open an account', () => {
  const big = { ...base, to: 'wallet', amountMinor: DEFAULT_SECOND_APPROVAL_MINOR + 1n };
  const chip = tryPayment(big, ctx);
  assert.equal(chip.overThreshold, true);
  assert.match(chip.approvals, /^Above 10,000 USDC, a second owner approves$/);
  assert.equal(chip.cta, 'Approve and send');

  const typed = tryPayment({ ...big, typed: true }, ctx);
  assert.equal(typed.fee, 'Open an account');
  assert.equal(typed.cta, 'Open an account');

  assert.equal(tryPayment(base, ctx).approvals, 'Your spending rule covers it');
  assert.equal(tryPayment({ ...base, to: 'wallet' }, ctx).approvals, '1 owner approves');
});

test('with fees off, nothing is charged and the wallet note says so', () => {
  const off = { ...ctx, feesOn: false };
  assert.equal(tryPayment({ ...base, to: 'wallet' }, off).fee, 'Free');
  assert.equal(tryPayment({ ...base, to: 'bank' }, off).fee, 'Off-ramp quote');
});

test('the fee table and pay-to chips come from the same schedule', () => {
  const rows = landingFeeRows(LAUNCH_SCHEDULE, true);
  assert.equal(rows.length, 6);
  assert.equal(rows[0].fee, kindPrice(LAUNCH_SCHEDULE, FEE_KIND.SPLASH_BUSINESS));
  assert.equal(rows.find((r) => r.payment === 'To a Sui wallet').fee, kindPrice(LAUNCH_SCHEDULE, FEE_KIND.WALLET));
  assert.equal(rows.find((r) => /bank/i.test(r.payment)).status, 'Q1 2027');
  assert.ok(rows.filter((r) => r.status === 'Ready').every((r) => !/bank|another chain/i.test(r.payment)));
  assert.equal(rows.find((r) => /another chain/.test(r.payment)).status, 'Soon', 'cross-chain payouts are blocked in the product');

  const opts = tryPayToOptions(LAUNCH_SCHEDULE, true);
  assert.ok(Array.isArray(opts) && opts.length === 3);
  assert.equal(typeof anyWalletPrice(LAUNCH_SCHEDULE, true), 'string');
});

test('no landing status says "Live" before mainnet (Sky, 22 Dec 2026)', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const rows = landingFeeRows(LAUNCH_SCHEDULE, false);
  assert.ok(rows.every((r) => r.status !== 'Live'), 'fee table uses Ready');
  assert.ok(tryPayToOptions(LAUNCH_SCHEDULE, false).every((o) => o.tag !== 'Live'), 'pay-to chips use Ready');
  for (const f of readdirSync('components/landing/jade')) {
    assert.doesNotMatch(readFileSync(`components/landing/jade/${f}`, 'utf8'), /(?:s|status|pill)(?:="|: ')Live["']/, f);
  }
  const { BUILT_WITH } = await import('../content/rails.ts');
  assert.equal(BUILT_WITH[0].name, 'Sui', 'the hero says what it is built with, Sui first');
});

test('the hero stays short; "What moves your money" explains each network (Sky, 22 Dec 2026)', async () => {
  const { readFileSync } = await import('node:fs');
  const { POWERED_BY } = await import('../content/rails.ts');
  assert.deepEqual(POWERED_BY.map((n) => n.name), ['Sui', 'Walrus', 'NEAR Intents', 'BNB Chain']);
  for (const n of POWERED_BY) {
    assert.ok(n.job.split(' ').length <= 6, `${n.name}: the job is one short line`);
    assert.ok(n.detail.split(' ').length <= 30, `${n.name}: the detail is one or two sentences`);
    assert.doesNotMatch(n.job + n.detail, /[\u2013\u2014]|on-chain|non-custodial|licensed/i, n.name);
  }
  const landing = readFileSync('components/landing/jade/JadeLanding.tsx', 'utf8');
  assert.equal((landing.match(/<PoweredByButton/g) ?? []).length, 0, 'not in the hero');
  assert.equal((readFileSync('components/landing/jade/RoutesLift.tsx', 'utf8').match(/<PoweredByButton/g) ?? []).length, 0, 'not in Many routes any more (Sky, 26 Dec 2026)');
  assert.equal((readFileSync('components/landing/jade/StoryBar.tsx', 'utf8').match(/<PoweredByButton/g) ?? []).length, 1, 'one button, beside the stories in money in');
  assert.match(readFileSync('components/landing/jade/Bits.tsx', 'utf8'), /What moves your money/);
});
