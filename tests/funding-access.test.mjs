import assert from 'node:assert/strict';
import test from 'node:test';

import { KYB_LIFECYCLE_STATES } from '../lib/compliance/kyb-state.ts';
import { fundingChannelAccess, fundingChannelLane } from '../lib/funding/access.ts';
import { declarationStatement, FUNDING_SOURCE_OPTIONS, parseFundingDeclaration } from '../lib/funding/declaration.ts';
import { FUNDING_CHANNELS } from '../lib/funding/wallet-funding.ts';
import { SOURCE_OPTIONS } from '../lib/transfer/payee.ts';

const ONBOARDING = ['REGISTERED', 'KYB_SUBMITTED', 'KYB_PROVIDER_APPROVED', 'KYB_ADMIN_APPROVED'];

test('a business still in onboarding may add money by no channel, a Sui wallet included', () => {
  for (const state of ONBOARDING) {
    for (const channel of FUNDING_CHANNELS) {
      const access = fundingChannelAccess(state, channel);
      assert.equal(access.allowed, false, `${state} ${channel}`);
      assert.match(access.reason, /Finish setting up your account/, `${state} ${channel}`);
    }
  }
});

test('a provider approval alone opens nothing: only ACTIVE does', () => {
  // Sumsub saying yes is not the staff sign-off (lib/compliance/kyb-state.ts).
  assert.equal(fundingChannelAccess('KYB_PROVIDER_APPROVED', 'swap').allowed, false);
  assert.equal(fundingChannelAccess('KYB_ADMIN_APPROVED', 'swap').allowed, false);
  for (const channel of FUNDING_CHANNELS) assert.deepEqual(fundingChannelAccess('ACTIVE', channel), { allowed: true, reason: '' }, channel);
});

test('a declined or suspended business may add money by no channel', () => {
  for (const state of ['REJECTED', 'SUSPENDED']) {
    for (const channel of FUNDING_CHANNELS) {
      const access = fundingChannelAccess(state, channel);
      assert.equal(access.allowed, false, `${state} ${channel}`);
      assert.ok(access.reason.length > 0);
    }
  }
});

test('every state and every channel has an answer', () => {
  for (const state of KYB_LIFECYCLE_STATES) for (const channel of FUNDING_CHANNELS) {
    assert.equal(typeof fundingChannelAccess(state, channel).allowed, 'boolean');
    assert.ok(fundingChannelLane(channel));
  }
});

test('money in is declared in the same words money out is, plus trading proceeds', () => {
  const funding = FUNDING_SOURCE_OPTIONS.map((o) => o.code);
  for (const o of SOURCE_OPTIONS) {
    assert.ok(funding.includes(o.code), o.code);
    assert.equal(FUNDING_SOURCE_OPTIONS.find((f) => f.code === o.code).label, o.label);
  }
  assert.deepEqual(funding.filter((c) => !SOURCE_OPTIONS.some((o) => o.code === c)), ['trading_proceeds']);
  assert.equal(funding.at(-1), 'other');
});

test('a declaration needs the business to say the money is its own and where it is from', () => {
  assert.deepEqual(parseFundingDeclaration({ ownFunds: true, sourceOfFunds: 'business_revenue' }), { ok: true, declaration: { sourceOfFunds: 'business_revenue', note: null } });
  assert.equal(parseFundingDeclaration({ sourceOfFunds: 'business_revenue' }).field, 'ownFunds');
  assert.equal(parseFundingDeclaration({ ownFunds: 'true', sourceOfFunds: 'business_revenue' }).field, 'ownFunds');
  assert.equal(parseFundingDeclaration({ ownFunds: true }).field, 'sourceOfFunds');
  assert.equal(parseFundingDeclaration({ ownFunds: true, sourceOfFunds: 'gift' }).field, 'sourceOfFunds');
  assert.equal(parseFundingDeclaration(null).ok, false);
});

test('"Other" has to say what, and a note is cleaned and kept short', () => {
  assert.equal(parseFundingDeclaration({ ownFunds: true, sourceOfFunds: 'other' }).field, 'note');
  assert.equal(parseFundingDeclaration({ ownFunds: true, sourceOfFunds: 'other', note: 'misc' }).field, 'note');
  const ok = parseFundingDeclaration({ ownFunds: true, sourceOfFunds: 'other', note: '  Insurance​ payout\n for a   fire claim ' });
  assert.deepEqual(ok, { ok: true, declaration: { sourceOfFunds: 'other', note: 'Insurance payout for a fire claim' } });
  assert.equal(parseFundingDeclaration({ ownFunds: true, sourceOfFunds: 'trading_proceeds', note: 'x'.repeat(281) }).field, 'note');
  assert.equal(parseFundingDeclaration({ ownFunds: true, sourceOfFunds: 'trading_proceeds', note: 42 }).field, 'note');
  assert.equal(declarationStatement('Kedai Maju Sdn Bhd', ok.declaration), 'Kedai Maju Sdn Bhd confirms this money is its own and comes from: Insurance payout for a fire claim.');
  assert.equal(
    declarationStatement('Kedai Maju Sdn Bhd', { sourceOfFunds: 'trading_proceeds', note: 'Q4 desk' }),
    'Kedai Maju Sdn Bhd confirms this money is its own and comes from: trading proceeds.',
  );
});

// ─── The declaration is kept on the top-up ──────────────────────────────────

test('a top-up keeps what the business declared, in its own sentence, and refuses a bad one', async () => {
  const { migratedDb } = await import('./helpers/store-db.mjs');
  const { savedWallet } = await import('./helpers/saved-wallet.mjs');
  const { kytProviderFromEnv } = await import('../lib/compliance/kyt.ts');
  const { createFundingIntent, getFundingIntent } = await import('../lib/server/wallet-funding.ts');
  const { normalizeStructTag, normalizeSuiAddress } = await import('@mysten/sui/utils');
  const { db } = await migratedDb();
  const T0 = new Date('2026-12-19T08:00:00Z');
  const deps = {
    db, orgId: 'acme', env: { NODE_ENV: 'test' }, now: () => T0, network: 'mainnet',
    readWallet: async () => normalizeSuiAddress(`0x${'a1'.repeat(32)}`), readTransaction: async () => null,
    kyt: kytProviderFromEnv({ NODE_ENV: 'test' }, { now: () => T0 }),
    companyName: async () => 'Acme Trading Sdn. Bhd.',
    coinTypes: { USDC: normalizeStructTag('0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC') },
    splashAddresses: [], signedPartners: new Set(),
  };
  const bare = { channel: 'cctp', amount: '100', sourceChain: 'BASE', userId: 'u-owner' };
  const unsaved = await createFundingIntent(deps, { ...bare, clientKey: 'k-decl-0000', declaration: { sourceOfFunds: 'business_revenue', ownFunds: true } });
  assert.deepEqual([unsaved.ok, unsaved.code], [false, 'saved_wallet_required'], 'no top-up from a wallet the business did not save');
  const from = await savedWallet(db, { chain: 'EVM', address: `0x${'d1'.repeat(20)}` });
  const base = { ...bare, sourceId: from.id };

  const bad = await createFundingIntent(deps, { ...base, clientKey: 'k-decl-0001', declaration: { sourceOfFunds: 'business_revenue', ownFunds: false } });
  assert.deepEqual([bad.ok, bad.code], [false, 'bad_declaration']);
  const vague = await createFundingIntent(deps, { ...base, clientKey: 'k-decl-0002', declaration: { sourceOfFunds: 'other', ownFunds: true, note: 'stuff' } });
  assert.equal(vague.code, 'bad_declaration');

  const made = await createFundingIntent(deps, { ...base, clientKey: 'k-decl-0003', declaration: { sourceOfFunds: 'trading_proceeds', ownFunds: true, note: '  Sales on our own exchange account ' } });
  assert.equal(made.ok, true, JSON.stringify(made));
  const d = made.intent.declaration;
  assert.equal(d.sourceOfFunds, 'trading_proceeds');
  assert.equal(d.note, 'Sales on our own exchange account');
  assert.equal(d.declaredBy, 'u-owner');
  assert.equal(d.declaredAt, T0.toISOString());
  assert.match(d.statement, /^Acme Trading Sdn\. Bhd\. confirms this money is its own and comes from: /);
  assert.deepEqual((await getFundingIntent(deps, made.intent.id)).intent.declaration, d, 'read back as stored');

  const none = await createFundingIntent(deps, { ...base, clientKey: 'k-decl-0004' });
  assert.equal(none.ok, true, 'the service keeps old callers working; the route is what requires it');
  assert.equal(none.intent.declaration, null);
});
