/**
 * Stablecoins issued on Sui that the business wallet keeps as they are
 * (Sky, 20 Dec 2026): suiUSDe, FDUSD and USDB taken; AUSD listed but not
 * taken (Agora closed its Sui redemption window on 30 Nov 2026). Coin types
 * are Sui's own gasless-transfer allowlist. The chain is a model.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils';

import { savedWallet } from './helpers/saved-wallet.mjs';
import { migratedDb } from './helpers/store-db.mjs';
import { kytProviderFromEnv } from '../lib/compliance/kyt.ts';
import { fundingChannelAccess } from '../lib/funding/access.ts';
import { SUI_CCTP_MAINNET } from '../lib/funding/cctp-sui-mint.ts';
import { SUI_HELD_STABLES, suiHeldStable, takenSuiHeldStables } from '../lib/funding/sui-stablecoins.ts';
import { depositLine } from '../lib/wallet-page/labels.ts';
import { buildWalletOverview } from '../lib/server/wallet-overview.ts';
import { createFundingIntent, fundingOptions, getFundingIntent, heldStableTypes, listWalletDeposits, quoteFunding, recordDeposit } from '../lib/server/wallet-funding.ts';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const WALLET = normalizeSuiAddress(`0x${'a'.repeat(64)}`);
const SENDER = normalizeSuiAddress('0x51');
const USDC = normalizeStructTag(SUI_CCTP_MAINNET.usdcType);
const DIGEST = '6'.repeat(44);
const DIGEST_AUSD = '7'.repeat(44);

// Copied from docs.sui.io/develop/transaction-payment/gasless-stablecoin-transfers (2026-12-20).
const DOCS = {
  SUI_USDE: '0x41d587e5336f1c86cad50d38a7136db99333bb9bda91cea4ba69115defeb1402::sui_usde::SUI_USDE',
  FDUSD: '0xf16e6b723f242ec745dfd7634ad072c42d5c1d9ac9d62a39c381303eaa57693a::fdusd::FDUSD',
  USDB: '0xe14726c336e81b32328e92afc37345d159f5b550b09fa92bd43640cfdd0a0cfd::usdb::USDB',
  AUSD: '0x2053d08c1e2bd02791056171aab0fd12bd7cd7efad2ab8f6b9c8902f14df2ff2::ausd::AUSD',
};

test('the coins kept on Sui are the allowlist\'s own types, six decimals, and AUSD is not taken', () => {
  assert.deepEqual(Object.fromEntries(SUI_HELD_STABLES.map((c) => [c.asset, c.coinType])), DOCS);
  for (const c of SUI_HELD_STABLES) assert.equal(c.decimals, 6, c.asset);
  assert.deepEqual(takenSuiHeldStables().map((c) => c.symbol), ['suiUSDe', 'FDUSD', 'USDB']);
  assert.match(suiHeldStable('AUSD').paused, /redemption/);
  assert.equal(suiHeldStable('suiusde').asset, 'SUI_USDE', 'found by its symbol too');
  // Only on mainnet: these types do not exist on testnet.
  assert.deepEqual(heldStableTypes('testnet'), {});
  assert.deepEqual(Object.keys(heldStableTypes('mainnet')), ['SUI_USDE', 'FDUSD', 'USDB']);
});

async function world({ network = 'mainnet' } = {}) {
  const { db } = await migratedDb();
  const fdusd = normalizeStructTag(DOCS.FDUSD);
  const ausd = normalizeStructTag(DOCS.AUSD);
  const txs = {
    [DIGEST]: { digest: DIGEST, success: true, sender: SENDER, timestampMs: NOW.getTime(), balanceChanges: [{ address: WALLET, coinType: fdusd, amount: '250000000' }, { address: SENDER, coinType: fdusd, amount: '-250000000' }], events: [] },
    [DIGEST_AUSD]: { digest: DIGEST_AUSD, success: true, sender: SENDER, timestampMs: NOW.getTime(), balanceChanges: [{ address: WALLET, coinType: ausd, amount: '9000000' }], events: [] },
  };
  const deps = {
    db, orgId: 'acme', env: { NODE_ENV: 'test' }, now: () => NOW, network,
    readWallet: async () => WALLET,
    readTransaction: async (d) => txs[d] ?? null,
    kyt: kytProviderFromEnv({ NODE_ENV: 'test' }, { now: () => NOW }),
    companyName: async () => 'Acme Trading Sdn. Bhd.',
    coinTypes: { USDC, held: heldStableTypes(network) },
    splashAddresses: [], signedPartners: new Set(),
  };
  return deps;
}

test('a payer sends FDUSD on Sui straight to the wallet: quoted as itself, nothing converted', async () => {
  const deps = await world();
  const q = await quoteFunding(deps, { channel: 'wallet', asset: 'FDUSD', amount: '250' });
  assert.equal(q.ok, true, JSON.stringify(q));
  assert.equal(q.quote.asset, 'FDUSD');
  assert.equal(q.quote.destination, WALLET);
  assert.equal(q.quote.arrivesMinMinor, '250000000');
  assert.equal(q.quote.detail.held, true);
  assert.equal(q.quote.detail.coinType, normalizeStructTag(DOCS.FDUSD));
  assert.deepEqual(q.quote.lines, [], 'no conversion, no route cost');
  // AUSD: refused with its reason. On testnet: not accepted at all.
  const a = await quoteFunding(deps, { channel: 'wallet', asset: 'AUSD', amount: '10' });
  assert.equal(a.code, 'asset_not_accepted');
  assert.match(a.error, /Agora/);
  const t = await quoteFunding(await world({ network: 'testnet' }), { channel: 'wallet', asset: 'USDB', amount: '10' });
  assert.equal(t.code, 'asset_not_accepted');
  // The options list them as kept, beside the converted coins.
  const options = await fundingOptions(deps);
  assert.deepEqual(options.channels.wallet.assets.filter((x) => x.held).map((x) => [x.asset, x.converts, x.decimals]), [['SUI_USDE', false, 6], ['FDUSD', false, 6], ['USDB', false, 6]]);
});

test('an FDUSD arrival is recorded as FDUSD, screened, held while its source is unknown, and counted toward its own top-up once it is', async () => {
  // Nobody saved the wallet it came from: held, like USDC.
  const stranger = await world();
  const unknown = await recordDeposit(stranger, { digest: DIGEST });
  assert.equal(unknown.ok, true, JSON.stringify(unknown));
  const [held] = await listWalletDeposits(stranger);
  assert.deepEqual([held.asset, held.amountMinor, held.status], ['FDUSD', '250000000', 'held']);
  assert.ok(held.holdReasons.includes('source_unknown'));
  assert.ok(held.screening, 'screened like USDC');

  // From a saved wallet, for a top-up of its own.
  const deps = await world();
  const own = await savedWallet(deps.db, { chain: 'SUI', address: SENDER });
  const made = await createFundingIntent(deps, { sourceId: own.id, channel: 'wallet', asset: 'FDUSD', amount: '250', acceptedArrivesMinMinor: '250000000', declaration: { sourceOfFunds: 'business_revenue', ownFunds: true }, userId: 'u', clientKey: 'k-fdusd-0001' });
  assert.equal(made.ok, true, JSON.stringify(made));
  const recorded = await recordDeposit(deps, { digest: DIGEST, intentId: made.intent.id });
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  const [d] = await listWalletDeposits(deps);
  assert.equal(d.asset, 'FDUSD');
  assert.equal(d.amountMinor, '250000000');
  assert.deepEqual([d.status, d.holdReasons], ['cleared', []]);
  // The top-up counts its own coin, not USDC.
  const intent = await getFundingIntent(deps, made.intent.id);
  assert.deepEqual([intent.intent.progress.clearedMinor, intent.intent.progress.heldMinor], ['250000000', '0']);
  // AUSD is not taken: an AUSD-only transaction is not a deposit Splash records.
  const ausd = await recordDeposit(deps, { digest: DIGEST_AUSD });
  assert.equal(ausd.code, 'nothing_arrived');
  // The history line names the coin.
  assert.equal(depositLine({ asset: 'SUI_USDE', amountMinor: '1500000', status: 'cleared', holdReasons: [], arrivedAt: null }).amount, '1.50 suiUSDe');
});

test('the wallet channel opens only once the business check is ACTIVE', () => {
  for (const state of ['REGISTERED', 'SUBMITTED', 'IN_REVIEW', 'REJECTED', 'SUSPENDED']) assert.equal(fundingChannelAccess(state, 'wallet').allowed, false, state);
  assert.equal(fundingChannelAccess('ACTIVE', 'wallet').allowed, true);
});

test('the Wallet page shows each kept coin as its own line; a coin not taken is held whole', async () => {
  const base = {
    userId: 'u', role: 'OWNER',
    readAccount: async () => ({ wallet: WALLET, pendingWallet: null, nominatedWallet: null }),
    readUsdc: async () => ({ coinMinor: 5_000_000n, addressBalanceMinor: 0n }),
    heldUsdc: async () => 0n,
    signers: async () => null,
    namesOf: async () => new Map(),
  };
  const o = await buildWalletOverview({
    ...base,
    readHeldStables: async () => [
      { asset: 'SUI_USDE', totalMinor: 0n, heldMinor: 0n },
      { asset: 'FDUSD', totalMinor: 250_000_000n, heldMinor: 100_000_000n },
      { asset: 'USDB', totalMinor: 10_000_000n, heldMinor: 99_000_000n },
      { asset: 'AUSD', totalMinor: 9_000_000n, heldMinor: 0n },
    ],
  });
  assert.equal(o.balance.usdcMinor, '5000000', 'USDC is unchanged');
  assert.deepEqual(o.otherBalances.map((b) => [b.symbol, b.totalMinor, b.heldMinor, b.availableMinor, b.taken, b.decimals]), [
    ['FDUSD', '250000000', '100000000', '150000000', true, 6],
    ['USDB', '10000000', '10000000', '0', true, 6],
    ['AUSD', '9000000', '9000000', '0', false, 6],
  ]);
  const down = await buildWalletOverview({ ...base, readHeldStables: async () => { throw new Error('down'); } });
  assert.deepEqual(down.otherBalances, []);
  assert.match(down.otherBalancesError, /could not be read/);
  assert.equal(down.balance.usdcMinor, '5000000');
});
