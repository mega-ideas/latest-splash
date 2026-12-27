import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { stablecoinOutflows, users, walletSigningRequests, walletUnknownSends, walletWatch } from '../lib/db/schema.ts';
import { graphqlOperatorReader } from '../lib/server/operator-outflow-monitor.ts';
import { LOOK_AGAIN_MS, WATCH_WINDOW_MS, runWalletWatch } from '../lib/server/wallet-watch.ts';
import { attachDb, migratedDb } from './helpers/store-db.mjs';

/**
 * The wallet watcher: everything a business wallet signed is matched with what its owners approved on Splashz. What must
 * hold: a match is never an alarm, a stranger is always one, it is told once, one business's record never clears
 * another's, and a wallet that could not be read is never called clean.
 */

const NOW = Date.parse('2026-12-28T12:00:00.000Z');
const WALLET = `0x${'a'.repeat(64)}`;
let db;
let client;

before(async () => {
  ({ client, db } = await migratedDb());
  attachDb(db);
  await db.insert(users).values({ id: 'u-watch', email: 'owner@watch.test', name: 'Owner' }).onConflictDoNothing();
  await client.exec(`INSERT INTO memberships (id, user_id, org_id, role) VALUES ('m-watch', 'u-watch', 'acme', 'admin') ON CONFLICT DO NOTHING`);
  const request = (id, orgId, digest, executed = null) => ({
    id, orgId, purpose: 'wallet_payment', dedupeKey: id, senderAddress: WALLET, signerKind: 'multisig', multisigPublicKey: 'k', threshold: 2, gasMode: 'sponsored', txBytes: 'x', txDigest: digest, bytesHash: id,
    summary: {}, status: 'executed', requestedBy: 'u-watch', expiresAt: new Date(NOW), executedDigest: executed,
  });
  await db.insert(walletSigningRequests).values([request('w1', 'acme', 'asked'), request('w2', 'acme', 'before-gas', 'executed'), request('w3', 'northwind', 'of-northwind')]);
  await db.insert(stablecoinOutflows).values({
    id: 'o1', orgId: 'acme', kind: 'TRANSFER', network: 'mainnet', coinType: 'usdc', principalMinor: 1n, feeMinor: 0n, senderAddress: WALLET, recipientAddress: WALLET, status: 'PENDING', requestedBy: 'u-watch',
    reservedUntil: new Date(NOW), txDigest: 'lane', anchorStatus: 'NOT_REQUIRED',
  });
});
after(async () => { await client?.close(); });

async function run(over = {}) {
  const emails = [];
  const alerts = [];
  const result = await runWalletWatch({
    db, now: NOW, orgs: ['acme'], appUrl: 'https://splashz.test',
    readWallet: async () => ({ ok: true, wallet: WALLET }),
    readSends: async () => [],
    sendEmail: async (m) => { emails.push(m); },
    alert: async (a) => { alerts.push(a); },
    ...over,
  });
  return { result, emails, alerts };
}
const sends = (...digests) => async () => digests.map((digest) => ({ digest, timestampMs: NOW - 1000 }));
const looked = async () => (await db.select().from(walletWatch)).find((r) => r.orgId === 'acme')?.lookedAt?.getTime() ?? null;

test('what the owners approved here is a match, by the digest they were asked for or the one that went out', async () => {
  const { result, emails, alerts } = await run({ readSends: sends('asked', 'executed', 'lane') });
  assert.deepEqual([result.ok, result.matched, result.unknown, result.errors.length], [true, 3, 0, 0]);
  assert.deepEqual([emails.length, alerts.length], [0, 0]);
  assert.equal(await looked(), NOW);
});

test('one nobody approved here is told to every owner and to staff, once', async () => {
  const first = await run({ readSends: sends('asked', 'stranger') });
  assert.equal(first.result.unknown, 1);
  assert.deepEqual(first.alerts, [{ kind: 'wallet_unknown_send', severity: 'critical', orgId: 'acme', wallet: WALLET, digest: 'stranger' }]);
  assert.ok(first.emails.some((m) => m.to === 'owner@watch.test'));
  assert.match(first.emails[0].text, /stranger[\s\S]*stop the account[\s\S]*never ask for your passkey/);
  assert.equal(first.emails[0].link, 'https://splashz.test/dashboard/settings/security');
  const again = await run({ now: NOW + 900_000, readSends: sends('asked', 'stranger') });
  assert.deepEqual([again.result.unknown, again.emails.length, again.alerts.length], [0, 0, 0]);
});

test("another business's record does not clear it", async () => {
  const { result } = await run({ readSends: sends('of-northwind') });
  assert.equal(result.unknown, 1);
});

test('when no owner could be reached it is an error, and they are told on the next run', async () => {
  const down = await run({ readSends: sends('unreached'), sendEmail: async () => { throw new Error('mail is down'); } });
  assert.match(down.result.errors[0].error, /no owner could be told/);
  const up = await run({ now: NOW + 900_000 });
  assert.ok(up.emails.some((m) => m.text.includes('unreached')));
  assert.ok((await db.select().from(walletUnknownSends)).every((r) => r.toldAt));
});

test('a wallet that could not be read is an error, and the time of the last look does not move', async () => {
  const before = await looked();
  const { result } = await run({ now: NOW + 9_000_000, readSends: async () => { throw new Error('the Sui indexer answered HTTP 500'); } });
  assert.match(result.errors[0].error, /HTTP 500/);
  assert.equal(await looked(), before);
  const { result: skipped } = await run({ now: NOW + 9_000_000, readWallet: async () => ({ ok: false, skip: true, error: 'no wallet yet' }) });
  assert.deepEqual([skipped.businesses, skipped.errors.length], [0, 0]);
  assert.equal(await looked(), before);
});

test('the reader asks the chain for what this address itself sent', async () => {
  let asked;
  const reader = graphqlOperatorReader(async (_url, init) => {
    asked = JSON.parse(init.body);
    return { ok: true, json: async () => ({ data: { address: { transactions: { pageInfo: { hasPreviousPage: false }, nodes: [{ digest: 'd', sender: { address: WALLET }, effects: { status: 'SUCCESS', timestamp: new Date(NOW).toISOString() } }] } } } }) };
  }, 'https://graphql.test');
  const found = await reader(WALLET, NOW - 1000);
  assert.match(asked.query, /relation: SENT/);
  assert.equal(asked.variables.a, WALLET);
  assert.deepEqual(found.map((f) => [f.digest, f.timestampMs]), [['d', NOW]]);
});

test('a first look goes back 48 hours, and a later one starts before the last finished look, however old that is', async () => {
  const asked = [];
  const readSends = async (_wallet, since) => { asked.push(since); return []; };
  await db.delete(walletWatch);
  await run({ readSends });
  await run({ readSends, now: NOW + 5 * WATCH_WINDOW_MS });
  await run({ readSends, now: NOW + 5 * WATCH_WINDOW_MS, readWallet: async () => ({ ok: true, wallet: `0x${'b'.repeat(64)}` }) });
  assert.deepEqual(asked, [NOW - WATCH_WINDOW_MS, NOW - LOOK_AGAIN_MS, NOW + 4 * WATCH_WINDOW_MS]);
});

test('more payments than one look can read is said out loud, never cut short', async () => {
  const page = async () => ({ ok: true, json: async () => ({ data: { address: { transactions: { pageInfo: { hasPreviousPage: true, startCursor: 'c' }, nodes: [{ digest: 'd', sender: { address: WALLET }, effects: { status: 'SUCCESS', timestamp: new Date(NOW).toISOString() } }] } } } }) });
  assert.equal((await graphqlOperatorReader(page, 'https://graphql.test', { maxPages: 2 })(WALLET, NOW - 1000)).length, 2);
  const readSends = graphqlOperatorReader(page, 'https://graphql.test', { maxPages: 2, whole: true });
  await assert.rejects(readSends(WALLET, NOW - 1000), /more than 50 transactions/);
  const before = await looked();
  const { result } = await run({ readSends });
  assert.equal(result.errors.length, 1);
  assert.equal(await looked(), before);
});
