import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';

import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';

/**
 * Profiles and profile changes live in Postgres, so a new release of the app
 * does not throw them away, and the database settles the two races: one
 * pending request per person, and one decision per request.
 */

const client = new PGlite();
const envBefore = process.env.DATABASE_URL;
const dbBefore = globalThis.splashDb;
let profiles;

before(async () => {
  const schema = await import('../lib/db/schema.ts');
  const sqlText = await readFile(new URL('../drizzle/0108_customer_profiles.sql', import.meta.url), 'utf8');
  for (const statement of sqlText.split('--> statement-breakpoint')) await client.exec(statement);
  process.env.DATABASE_URL = 'postgres://test.invalid/none';
  globalThis.splashDb = { pool: null, db: drizzle(client, { schema }) };
  profiles = await import('../lib/server/customer-profile.ts');
});

after(async () => {
  if (envBefore === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = envBefore;
  globalThis.splashDb = dbBefore;
  await client.close();
});

const AINA = { email: 'Aina@Example.com', name: 'Aina', organization: 'Aina Trading' };

test('a profile starts from the sign-in and changes only when staff approve', async () => {
  assert.equal((await profiles.getCustomerProfile(AINA)).organization, 'Aina Trading');
  const asked = await profiles.submitProfileChangeRequest(AINA, { phone: '+60 12 345 6789' });
  assert.equal(asked.state, 'PENDING');
  assert.equal((await profiles.getCustomerProfile(AINA)).phone, '', 'asking changes nothing');
  assert.equal((await profiles.getPendingRequest('aina@example.com')).id, asked.id);

  await profiles.decideProfileRequestForStaff(asked.id, { action: 'approve', actor: 'staff@example.com' });
  assert.equal((await profiles.getCustomerProfile(AINA)).phone, '+60 12 345 6789');
  const rows = await client.query('SELECT email, profile FROM customer_profiles');
  assert.deepEqual(rows.rows.map((r) => [r.email, r.profile.phone]), [['aina@example.com', '+60 12 345 6789']], 'kept in the database');
});

test('one pending request per person, and one decision per request', async () => {
  const both = await Promise.allSettled([
    profiles.submitProfileChangeRequest(AINA, { displayName: 'Aina R' }),
    profiles.submitProfileChangeRequest(AINA, { displayName: 'Aina Rahman' }),
  ]);
  assert.equal(both.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(both.find((r) => r.status === 'rejected').reason.message, /already pending/);

  const { id } = await profiles.getPendingRequest(AINA.email);
  const decided = await Promise.allSettled([
    profiles.decideProfileRequestForStaff(id, { action: 'approve', actor: 'one@example.com' }),
    profiles.decideProfileRequestForStaff(id, { action: 'reject', actor: 'two@example.com' }),
  ]);
  assert.equal(decided.filter((r) => r.status === 'fulfilled').length, 1);
});

test('a person sees only their own requests', async () => {
  const other = { email: 'budi@example.com', name: 'Budi', organization: 'Budi Trading' };
  await profiles.submitProfileChangeRequest(other, { phone: '+62 811 000 111' });
  assert.ok((await profiles.listRequestsForCustomer(AINA.email)).every((r) => r.email === 'aina@example.com'));
  assert.equal((await profiles.listRequestsForCustomer(other.email)).length, 1);
  assert.equal((await profiles.cancelPendingRequest(other.email)).state, 'CANCELLED');
  assert.equal(await profiles.getPendingRequest(other.email), null);
  const all = await profiles.listProfileRequestsForStaff();
  assert.deepEqual(new Set(all.map((r) => r.email)), new Set(['aina@example.com', 'budi@example.com']));
});
