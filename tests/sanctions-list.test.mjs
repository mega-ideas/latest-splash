/**
 * The free sanctions-list check: Splash's copy of OFAC's SDN addresses
 * (lib/server/sanctions-list.ts) and how screening reads it
 * (lib/compliance/kyt.ts, provider ofac_sdn). The list is made up in OFAC's
 * format; nothing reaches the Treasury.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { kytProviderFromEnv } from '../lib/compliance/kyt.ts';
import { refreshSanctionsList, SANCTIONS_LIST_MAX_AGE_MS, sanctionsListLookup } from '../lib/server/sanctions-list.ts';
import { migratedDb } from './helpers/store-db.mjs';

const TRON = 'TQ5NMqJjhpQGK7YJbESKtNCo86PJ89ujio';
const ETH = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const OTHER_TRON = 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8';
const T0 = new Date('2026-12-19T00:00:00.000Z');

const sdn = (addresses, date = '12/18/2026') => `<?xml version="1.0" standalone="yes"?>
<sdnList>
  <publshInformation><Publish_Date>${date}</Publish_Date><Record_Count>${addresses.length}</Record_Count></publshInformation>
  ${addresses.map(([coin, address], i) => `<sdnEntry><uid>${100 + i}</uid><lastName>LISTED ${i}</lastName><idList><id><uid>9${i}</uid><idType>Digital Currency Address - ${coin}</idType><idNumber>${address}</idNumber></id></idList></sdnEntry>`).join('\n  ')}
</sdnList>`;
const download = (xml) => async () => ({ xml, sha256: createHash('sha256').update(xml).digest('hex') });
const failing = async () => { const { OfacListError } = await import('../lib/compliance/ofac-sdn.ts'); throw new OfacListError('down', 'unavailable'); };

async function loaded(addresses = [['TRX', TRON], ['ETH', ETH]]) {
  const { db } = await migratedDb();
  const clock = { now: T0 };
  const now = () => clock.now;
  const result = await refreshSanctionsList(db, { download: download(sdn(addresses)), now });
  return { db, clock, now, result, lookup: sanctionsListLookup(db, now) };
}

test('a refresh stores the list; a listed address is found, the way its chain spells it', async () => {
  const { result, lookup } = await loaded();
  assert.deepEqual(result, { ok: true, publishedOn: '2026-12-18', addresses: 2, replaced: true });
  assert.deepEqual((await lookup.check(TRON)).listed, { coin: 'TRX', entryUid: '100', name: 'LISTED 0' });
  assert.equal((await lookup.check(ETH.toLowerCase())).listed.coin, 'ETH', 'hex in any letter case');
  assert.equal((await lookup.check(TRON.toLowerCase())).listed, null, 'base58 is exact');
  const clear = await lookup.check(OTHER_TRON);
  assert.deepEqual([clear.listed, clear.publishedOn], [null, '2026-12-18']);
});

test('a list not refreshed for two days answers nothing; refreshing the same list makes it fresh again', async () => {
  const { db, clock, lookup } = await loaded();
  clock.now = new Date(T0.getTime() + SANCTIONS_LIST_MAX_AGE_MS + 1000);
  assert.equal(await lookup.check(TRON), null);
  const again = await refreshSanctionsList(db, { download: download(sdn([['TRX', TRON], ['ETH', ETH]])), now: () => clock.now });
  assert.equal(again.replaced, false, 'the same download only marks the copy fresh');
  assert.ok((await lookup.check(TRON)).listed);
});

test('a bad download changes nothing; a new list replaces the old one whole', async () => {
  const { db, lookup, now } = await loaded();
  const broken = await refreshSanctionsList(db, { download: download('<html>Service unavailable</html>'), now });
  assert.equal(broken.ok, false);
  assert.equal((await refreshSanctionsList(db, { download: failing, now })).ok, false);
  assert.ok((await lookup.check(TRON)).listed, 'the good copy is kept');
  // A delisting: the next list no longer names TRON.
  const next = await refreshSanctionsList(db, { download: download(sdn([['TRX', OTHER_TRON]], '12/19/2026')), now });
  assert.deepEqual([next.ok, next.addresses, next.replaced], [true, 1, true]);
  assert.equal((await lookup.check(TRON)).listed, null);
  assert.ok((await lookup.check(OTHER_TRON)).listed);
  assert.equal((await lookup.check(OTHER_TRON)).publishedOn, '2026-12-19');
});

const ON = { NODE_ENV: 'production', OFAC_SANCTIONS_LIST_ENABLED: 'true' };
const deposit = (address) => ({ chain: 'TRON', address, direction: 'deposit', txRef: 'tx1' });

test('screening with OFAC\'s list: a listed sender is BLOCK, any other is CLEAR as "not listed", a stale list is no answer', async () => {
  const { lookup, clock, now } = await loaded();
  const kyt = kytProviderFromEnv(ON, { sanctionsList: lookup, now });
  const blocked = await kyt.screen(deposit(TRON));
  assert.deepEqual([blocked.provider, blocked.verdict], ['ofac_sdn', 'BLOCK']);
  assert.match(blocked.reference, /^ofac-sdn:2026-12-18:100:TRON:/);
  const clear = await kyt.screen(deposit(OTHER_TRON));
  assert.deepEqual([clear.provider, clear.verdict], ['ofac_sdn', 'CLEAR']);
  assert.match(clear.detail, /not a risk score/);
  clock.now = new Date(T0.getTime() + SANCTIONS_LIST_MAX_AGE_MS + 1000);
  const stale = await kyt.screen(deposit(OTHER_TRON));
  assert.deepEqual([stale.verdict, stale.reference], [null, null]);
  void now;
});

test('switched on, a path that cannot read the list answers nothing; switched off, nothing changes', async () => {
  const none = await kytProviderFromEnv(ON).screen(deposit(OTHER_TRON));
  assert.deepEqual([none.provider, none.verdict], ['ofac_sdn', null]);
  const off = kytProviderFromEnv({ NODE_ENV: 'production' });
  assert.equal(off.id, 'none');
  assert.equal(kytProviderFromEnv({ NODE_ENV: 'test' }).id, 'sandbox');
});

test('with another provider, OFAC\'s listing blocks whatever it says, and a list with no answer holds the screening', async () => {
  const { lookup, clock, now } = await loaded();
  // Chainalysis's free list, answering "not listed" for everything.
  const fetcher = async () => new Response(JSON.stringify({ identifications: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const kyt = kytProviderFromEnv({ ...ON, CHAINALYSIS_SANCTIONS_API_KEY: 'test-key' }, { sanctionsList: lookup, now, fetcher });
  const blocked = await kyt.screen(deposit(TRON));
  assert.deepEqual([blocked.provider, blocked.verdict], ['ofac_sdn', 'BLOCK']);
  const clear = await kyt.screen(deposit(OTHER_TRON));
  assert.deepEqual([clear.provider, clear.verdict], ['chainalysis_sanctions', 'CLEAR']);
  clock.now = new Date(T0.getTime() + SANCTIONS_LIST_MAX_AGE_MS + 1000);
  assert.equal((await kyt.screen(deposit(OTHER_TRON))).verdict, null);
});
