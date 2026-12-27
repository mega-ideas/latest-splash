import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { NAMES_PER_BUSINESS, nameProblem, plainName, shownName, suggestedName, typedAsName } from '../lib/business-name.ts';
import { chooseBusinessName, findBusinessesByName, readBusinessName } from '../lib/server/business-names.ts';
import { attachDb, migratedDb } from './helpers/store-db.mjs';

/**
 * Names on Splashz. What must hold: a name is one business's for good, only a business we have checked can take one, and
 * typing a name leads to a registered business a person then chooses, never straight to an address.
 */

let db;
let client;
before(async () => {
  ({ client, db } = await migratedDb());
  attachDb(db);
  await client.exec(`
    UPDATE organizations SET kyb_lifecycle = 'ACTIVE', sui_business_account_id = '0x1', legal_name = 'Acme Trading Sdn Bhd', address_country = 'MY' WHERE id = 'acme';
    UPDATE organizations SET kyb_lifecycle = 'ACTIVE', sui_business_account_id = '0x2', legal_name = 'Northwind Pte Ltd', address_country = 'SG' WHERE id = 'northwind';
    INSERT INTO organizations (id, name, kyb_lifecycle) VALUES ('new-co', 'New Co', 'REGISTERED') ON CONFLICT DO NOTHING;`);
});
after(async () => { await client?.close(); });
const choose = (orgId, name) => chooseBusinessName(db, { orgId, userId: 'someone', name });

test('a typed name is read the ways people write it', () => {
  for (const typed of ['acme', ' Acme@Splashz ', 'acme.splashz.sui', '@acme', 'acme@splashz.xyz']) assert.equal(plainName(typed), 'acme', typed);
  assert.equal(typedAsName('acme@splashz'), true);
  assert.equal(typedAsName('Acme Trading'), false);
  assert.equal(shownName('acme'), 'acme@splashz');
});

test('names keep to letters, numbers and single hyphens, and none reads as Splashz, a coin or a bank', () => {
  for (const good of ['acme', 'acme-my', '7eleven', 'a1b']) assert.equal(nameProblem(good), null, good);
  for (const bad of ['ab', 'a'.repeat(31), 'acme_my', '-acme', 'acme-', 'a--b', '1234', 'acm\u0435', 'support', 'usdc', 'splashz-pay', 'my-splashz']) assert.ok(nameProblem(bad), bad);
});

test('the suggestion drops the company ending', () => {
  assert.equal(suggestedName('Acme Trading Sdn. Bhd.'), 'acme-trading');
  assert.equal(suggestedName('PT Maju Jaya Tbk'), 'maju-jaya');
  assert.equal(suggestedName('Caf\u00e9 & Co Pte Ltd'), 'cafe-and');
  assert.equal(suggestedName('\u516c\u53f8'), '');
  assert.equal(nameProblem(suggestedName('Selangor International Precision Engineering Works Sdn Bhd')), null);
});

test('only a business we have checked can take a name', async () => {
  const early = await choose('new-co', 'newco');
  assert.deepEqual([early.ok, early.code], [false, 'not_approved']);
  assert.equal((await readBusinessName(db, 'new-co')).approved, false);
});

test("a name is the first business's, and stays its own after a change", async () => {
  assert.deepEqual(await choose('acme', 'Acme@Splashz'), { ok: true, name: 'acme', shown: 'acme@splashz' });
  assert.equal((await choose('northwind', 'acme')).code, 'taken');
  assert.equal((await choose('acme', 'acme-trading')).ok, true);
  assert.equal((await choose('northwind', 'acme')).code, 'taken', 'an old name is not given away');
  const now = await readBusinessName(db, 'acme');
  assert.deepEqual([now.shown, now.changesLeft], ['acme-trading@splashz', NAMES_PER_BUSINESS - 2]);
  assert.equal((await choose('acme', 'acme-my')).ok, true);
  assert.equal((await choose('acme', 'acme-four')).code, 'no_changes_left');
  assert.equal((await choose('acme', 'acme')).ok, true, 'one it had is always its to go back to');
  assert.equal((await readBusinessName(db, 'acme')).name, 'acme');
});

test('two owners choosing at once leave one current name', async () => {
  const both = await Promise.allSettled([choose('northwind', 'northwind'), choose('northwind', 'north-wind')]);
  assert.ok(both.some((r) => r.status === 'fulfilled' && r.value.ok));
  const { rows } = await client.query(`SELECT count(*)::int AS n FROM business_names WHERE org_id = 'northwind' AND current`);
  assert.equal(rows[0].n, 1);
});

test('a search finds a business by either name, shows its registered name, and never the asker', async () => {
  const byName = await findBusinessesByName(db, 'northwind', 'acme@splashz');
  assert.deepEqual(byName, [{ id: 'acme', name: 'Acme Trading Sdn Bhd', country: 'MY', splashName: 'acme' }]);
  assert.deepEqual((await findBusinessesByName(db, 'northwind', 'acme-trading@splashz')).map((b) => b.id), ['acme'], 'an old name still finds it');
  assert.deepEqual((await findBusinessesByName(db, 'northwind', 'Acme Tra')).map((b) => b.id), ['acme']);
  assert.deepEqual(await findBusinessesByName(db, 'northwind', 'acm@splashz'), [], 'typed as a name, it is that name exactly');
  assert.deepEqual(await findBusinessesByName(db, 'northwind', '%me'), [], 'a wildcard is a letter');
  assert.deepEqual(await findBusinessesByName(db, 'acme', 'acme'), []);
});

test('a business that is stopped is not found by its name', async () => {
  await client.exec(`UPDATE organizations SET kyb_lifecycle = 'SUSPENDED' WHERE id = 'acme'`);
  assert.deepEqual(await findBusinessesByName(db, 'northwind', 'acme@splashz'), []);
});
