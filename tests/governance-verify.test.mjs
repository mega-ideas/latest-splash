import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';

import * as schema from '../lib/db/schema.ts';
import { businessesWaiting, finishVerified, governanceIds, MAX_IN_ONE, prepareVerification, stillWaiting } from '../lib/server/governance-verify.ts';

const id = (n) => `0x${String(n).repeat(64).slice(0, 64)}`;
const ENV = { SPLASH_GOVERNANCE_ADDRESS: id(1), SPLASH_CORE_PACKAGE_ID: id(2), SPLASH_ADMIN_CAP_ID: id(3), SPLASH_ADDRESS_REGISTRY_ID: id(4) };
const IDS = governanceIds(ENV).ids;

async function world() {
  const client = new PGlite();
  for (const file of (await readdir(new URL('../drizzle', import.meta.url))).filter((f) => f.endsWith('.sql')).sort()) {
    const text = await readFile(new URL(`../drizzle/${file}`, import.meta.url), 'utf8');
    for (const statement of text.split('--> statement-breakpoint')) if (statement.trim()) await client.exec(statement.trim());
  }
  await client.exec(`INSERT INTO organizations (id, name, kyb_lifecycle, sui_business_account_id) VALUES
    ('a', 'Approved A', 'KYB_ADMIN_APPROVED', '${id('a')}'),
    ('b', 'Approved B', 'KYB_ADMIN_APPROVED', '${id('b')}'),
    ('done', 'On the chain', 'KYB_ADMIN_APPROVED', '${id('d')}'),
    ('none', 'No account yet', 'KYB_ADMIN_APPROVED', NULL),
    ('new', 'Not approved', 'KYB_SUBMITTED', '${id('e')}'),
    ('stop', 'Paused', 'SUSPENDED', '${id('f')}'),
    ('live', 'Live', 'ACTIVE', '${id('c')}')`);
  const verified = new Set([id('d')]);
  const built = [];
  const deps = {
    db: drizzle(client, { schema }),
    readAccount: async (account) => ({ verified: verified.has(account) }),
    ownerOf: async () => id(1),
    build: async (tx) => (built.push(tx), { bytes: 'Ynl0ZXM=', digest: 'digest' }),
  };
  return { client, deps, verified, built };
}

test('only approved businesses with an account wait, and the ones Sui already verified are apart', async () => {
  const { deps } = await world();
  const waiting = await businessesWaiting(deps);
  assert.deepEqual(waiting.toSign.map((b) => b.orgId).sort(), ['a', 'b']);
  assert.deepEqual(waiting.toFinish.map((b) => b.orgId), ['done']);
  const unread = await businessesWaiting({ ...deps, readAccount: async () => { throw new Error('down'); } });
  assert.equal(unread.unread.length, 3);
  assert.equal(unread.toSign.length, 0);
});

test('the transaction is from the multisig and holds one verify_business for each business, nothing else', async () => {
  const { deps, built } = await world();
  const made = await prepareVerification(deps, IDS, ['a', 'b', 'a']);
  assert.equal(made.ok, true);
  assert.equal(made.from, id(1));
  assert.deepEqual(made.businesses.map((b) => b.name), ['Approved A', 'Approved B']);
  const data = built[0].getData();
  assert.equal(data.sender, id(1));
  assert.equal(data.commands.length, 2);
  const objects = data.inputs.map((i) => i.UnresolvedObject?.objectId).filter(Boolean);
  assert.deepEqual(objects.sort(), [id(3), id(4), id('a'), id('b')].sort());
  for (const command of data.commands) {
    assert.equal(command.$kind, 'MoveCall');
    assert.equal(command.MoveCall.package, id(2));
    assert.equal(`${command.MoveCall.module}::${command.MoveCall.function}`, 'business_account::verify_business');
    assert.equal(command.MoveCall.arguments.length, 4);
  }
});

test('nothing is made for a business that is not waiting, or when the multisig does not hold the admin right', async () => {
  const { deps, built } = await world();
  for (const orgId of ['new', 'stop', 'live', 'none', 'done', 'someone-else']) {
    assert.equal((await prepareVerification(deps, IDS, ['a', orgId])).status, 409, orgId);
  }
  assert.equal((await prepareVerification(deps, IDS, [])).status, 400);
  assert.equal((await prepareVerification(deps, IDS, Array.from({ length: MAX_IN_ONE + 1 }, (_, i) => `x${i}`))).status, 400);
  assert.match((await prepareVerification({ ...deps, ownerOf: async () => id(9) }, IDS, ['a'])).error, /not held by the governance multisig/);
  assert.equal((await prepareVerification({ ...deps, ownerOf: async () => null }, IDS, ['a'])).status, 502);
  assert.equal(built.length, 0);
  const noGas = await prepareVerification({ ...deps, build: async () => { throw new Error('No valid gas coins found'); } }, IDS, ['a']);
  assert.match(noGas.error, /no SUI/);
});

test('a business goes live only after Sui says it is verified', async () => {
  const { deps, verified } = await world();
  const moved = [];
  const finish = async (orgId) => (moved.push(orgId), true);
  assert.deepEqual(await finishVerified(deps, finish), { live: ['On the chain'], still: 2 });
  assert.deepEqual(moved, ['done']);
  verified.add(id('a'));
  moved.length = 0;
  await finishVerified(deps, async (orgId) => (moved.push(orgId), false));
  assert.deepEqual(moved.sort(), ['a', 'done']);
  assert.equal(await stillWaiting(deps.db, 'a'), true);
  assert.equal(await stillWaiting(deps.db, 'stop'), false);
  assert.equal(await stillWaiting(deps.db, 'nobody'), false);
});

test('the missing settings are named, and the page and its route hold no key', async () => {
  const missing = governanceIds({ ...ENV, SPLASH_GOVERNANCE_ADDRESS: '', SPLASH_ADMIN_CAP_ID: '0x1' });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /SPLASH_GOVERNANCE_ADDRESS, SPLASH_ADMIN_CAP_ID/);
  for (const file of ['../lib/server/governance-verify.ts', '../app/api/admin/verify-accounts/route.ts', '../components/admin/AdminVerifyAccounts.tsx']) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /signTransaction|signAndExecute|executeTransaction|Keypair|fromSecretKey|operator-signer/, file);
  }
});
