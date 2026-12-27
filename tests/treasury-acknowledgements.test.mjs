import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { migratedDb } from './helpers/store-db.mjs';
import { checkTreasuryAcknowledgements, TREASURY_ACK_VERSION, TREASURY_ACKS } from '../lib/payments/treasury-acknowledgements.ts';

/* Treasury acknowledgements (Sky, 20 Dec 2026). USDC goes into Tokenized
   T-bills only after the person ticked every risk statement, by stable id,
   against the current version. The server refuses a swap that is missing
   them, has only some, or ticked an older version, and records what was
   ticked (version, ids, who, when) on the order itself. A redemption needs
   none: a business can always get out. */

const OWNER = { orgId: 'acme', userId: 'u_owner', role: 'OWNER' };
const INTENT = '1b4e28ba-2fa1-11d2-883f-0016d3cca427';
const WALLET = '0x' + 'ab'.repeat(32);
const NAV = { status: 'LIVE', priceMicros: 1_100_000n, asOf: '2026-10-25T00:00:00Z', source: 'test' };
const NOW = new Date('2026-12-20T09:30:00Z');
const ALL = TREASURY_ACKS.map((a) => a.id);

function deps() {
  return {
    readNav: async () => NAV,
    apyPct: () => 4,
    readOrg: async () => ({ kyb: 'ACTIVE', country: 'MY' }),
    marketIn: async (amount) => ({ available: true, usdcInMinor: amount, usdyOutMinor: (amount * 1_000_000n) / NAV.priceMicros, providers: ['CETUS'], asOf: NAV.asOf, source: 'cetus-aggregator' }),
    marketOut: async (amount) => ({ available: true, usdyInMinor: amount, usdcOutMinor: (amount * NAV.priceMicros) / 1_000_000n, providers: ['CETUS'], asOf: NAV.asOf, source: 'cetus-aggregator' }),
    issuerEligibilityConfirmed: true,
    slippageBps: 50,
    resolveWallet: async () => ({ ok: true, address: WALLET }),
    readWalletBalance: async () => 1_000_000_000_000n,
    resolveRoute: () => ({ ok: true, route: { kind: 'sandbox', prepare: async (order) => ({ providerRef: `sandbox_${order.id}` }) } }),
    now: () => NOW,
  };
}

const swap = (acknowledgements) => ({ intentId: INTENT, direction: 'swap', amount: '100', minOutMinor: '1', ...(acknowledgements === undefined ? {} : { acknowledgements }) });

async function rows(client) {
  return (await client.query('SELECT requested_by, acknowledgements FROM treasury_wallet_orders')).rows;
}

test('a swap with no acknowledgements is refused, and nothing is recorded', async () => {
  const { client, db } = await migratedDb();
  const { handleTreasuryOrder } = await import('../lib/server/treasury-wallet.ts');
  const res = await handleTreasuryOrder(db, OWNER, swap(undefined), deps());
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'acknowledgements_missing');
  assert.equal((await rows(client)).length, 0);
  await client.close();
});

test('a swap with only some statements ticked is refused', async () => {
  const { client, db } = await migratedDb();
  const { handleTreasuryOrder } = await import('../lib/server/treasury-wallet.ts');
  const res = await handleTreasuryOrder(db, OWNER, swap({ version: TREASURY_ACK_VERSION, ids: ALL.slice(0, 3) }), deps());
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'acknowledgements_incomplete');
  assert.equal((await rows(client)).length, 0);
  await client.close();
});

test('a swap ticked against an older version is refused, even with every id', async () => {
  const { client, db } = await migratedDb();
  const { handleTreasuryOrder } = await import('../lib/server/treasury-wallet.ts');
  const res = await handleTreasuryOrder(db, OWNER, swap({ version: '2026-01-01', ids: ALL }), deps());
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'acknowledgements_stale');
  assert.equal((await rows(client)).length, 0);
  await client.close();
});

test('an unknown statement id or a malformed body is refused as unreadable', () => {
  assert.equal(checkTreasuryAcknowledgements({ version: TREASURY_ACK_VERSION, ids: [...ALL, 'made_up'] }).code, 'acknowledgements_invalid');
  assert.equal(checkTreasuryAcknowledgements({ version: TREASURY_ACK_VERSION, ids: 'all' }).code, 'acknowledgements_invalid');
  assert.equal(checkTreasuryAcknowledgements('yes').code, 'acknowledgements_invalid');
});

test('a fully ticked swap is made, and the order records version, ids, who and when', async () => {
  const { client, db } = await migratedDb();
  const { handleTreasuryOrder } = await import('../lib/server/treasury-wallet.ts');
  // Duplicates and order do not matter: the record is each id once, in the statements' order.
  const res = await handleTreasuryOrder(db, OWNER, swap({ version: TREASURY_ACK_VERSION, ids: [...ALL].reverse().concat(ALL[0]) }), deps());
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const record = { version: TREASURY_ACK_VERSION, ids: ALL, by: 'u_owner', at: NOW.toISOString() };
  assert.deepEqual(res.body.order.acknowledgements, record);
  const [row] = await rows(client);
  assert.equal(row.requested_by, 'u_owner');
  assert.deepEqual(row.acknowledgements, record);
  await client.close();
});

test('a redemption needs no acknowledgements and records none', async () => {
  const { client, db } = await migratedDb();
  const { handleTreasuryOrder } = await import('../lib/server/treasury-wallet.ts');
  const res = await handleTreasuryOrder(db, OWNER, { intentId: INTENT, direction: 'redeem', amount: '50', minOutMinor: '1' }, deps());
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal((await rows(client))[0].acknowledgements, null);
  await client.close();
});

test('the page shows the shared statements and sends their ids and version with a swap', async () => {
  const page = await readFile(new URL('../app/dashboard/treasury/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /TREASURY_ACKS\.map\(\(a\) => a\.text\)/);
  assert.match(page, /acknowledgements: \{ version: TREASURY_ACK_VERSION, ids:/);
  const migration = await readFile(new URL('../drizzle/0094_treasury_order_acknowledgements.sql', import.meta.url), 'utf8');
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "acknowledgements" jsonb/);
});
