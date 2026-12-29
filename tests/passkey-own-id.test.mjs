import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';

import { createAccount } from '../lib/auth/accounts.ts';
import { PASSKEY_ID, fromBase64Url, onlyThisPasskey, toBase64Url } from '../lib/auth/passkey-id.ts';
import { enrolPasskey, findCredential, revokePasskey } from '../lib/auth/passkey.ts';
import * as schema from '../lib/db/schema.ts';
import { signApprovalWithPasskey } from '../lib/wallet/sui-signers.ts';

/** A phone can hold several passkeys for Splashz: an old one, one made twice, another account's. Only one is right. */
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r/g, '');
const key = (first, fill) => Buffer.concat([Buffer.from([first]), Buffer.alloc(32, fill)]).toString('base64');
const [FIRST, SECOND] = [key(2, 0xa1), key(3, 0xb2)];
const ID = Buffer.from([251, 255, 254, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

async function account() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  for (const file of readdirSync(new URL('../drizzle', import.meta.url)).filter((f) => f.endsWith('.sql')).sort()) {
    for (const statement of read(`drizzle/${file}`).split('--> statement-breakpoint')) if (statement.trim()) await client.exec(statement);
  }
  const { userId } = await createAccount(db, { email: 'mei@kerinci.test', password: 'correct-horse-battery-staple-9' });
  const save = (publicKey, more = {}) => enrolPasskey(db, { userId, credentialId: `at-${publicKey}`, publicKey, rpId: 'localhost', ...more });
  return { client, db, save, mine: () => findCredential(db, { userId, rpId: 'localhost' }) };
}

/** What the browser is asked when this passkey has to sign. */
async function askedFor(t, passkey) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => (before ? Object.defineProperty(globalThis, 'navigator', before) : delete globalThis.navigator));
  let asked;
  const get = async ({ publicKey }) => {
    asked = publicKey;
    throw Object.assign(new Error('closed'), { name: 'NotAllowedError' });
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { credentials: { get } } });
  await assert.rejects(signApprovalWithPasskey(passkey, 'Sign in to Splashz'), { name: 'NotAllowedError' });
  return asked;
}

test('an id goes to text and back unchanged, and is safe in a request', () => {
  assert.equal(toBase64Url(ID), ID.toString('base64url'));
  assert.deepEqual(Buffer.from(fromBase64Url(toBase64Url(ID))), ID);
  assert.match(toBase64Url(ID), PASSKEY_ID);
  assert.deepEqual([onlyThisPasskey(null), onlyThisPasskey(undefined), onlyThisPasskey('')], [{}, {}, {}]);
});

test('signing in and approving ask for that passkey only; one with no id is asked for as before', async (t) => {
  const one = await askedFor(t, { publicKey: FIRST, rpId: 'localhost', browserId: toBase64Url(ID) });
  assert.deepEqual(one.allowCredentials.map((c) => [c.type, Buffer.from(c.id)]), [['public-key', ID]]);
  assert.equal(one.userVerification, 'required');
  const old = await askedFor(t, { publicKey: FIRST, rpId: 'localhost', browserId: null });
  assert.equal('allowCredentials' in old, false);
});

test('made twice: the id kept is the one of the passkey in use', async (t) => {
  const a = await account();
  t.after(() => a.client.close());
  const first = await a.save(FIRST, { browserId: 'first-passkey-id' });
  assert.equal((await a.mine()).browserId, 'first-passkey-id');
  await revokePasskey(a.db, first.id);
  await a.save(SECOND, { browserId: 'second-passkey-id' });
  assert.deepEqual([(await a.mine()).publicKey, (await a.mine()).browserId], [SECOND, 'second-passkey-id']);
});

test('one saved without an id still works, and restoring it fills the id in; an answer without one takes nothing away', async (t) => {
  const a = await account();
  t.after(() => a.client.close());
  const old = await a.save(FIRST);
  assert.equal((await a.mine()).browserId, null);
  await revokePasskey(a.db, old.id);
  await a.save(FIRST, { browserId: 'learnt-on-restore' });
  assert.equal((await a.mine()).browserId, 'learnt-on-restore');
  await revokePasskey(a.db, old.id);
  await a.save(FIRST, { browserId: 'not an id!' });
  assert.equal((await a.mine()).browserId, 'learnt-on-restore', 'a wrong one is left out, not saved');
});

test('every way to make a passkey sends its id, and everything that asks for one gets it', () => {
  const setUp = read('components/auth/PasskeyEnrolment.tsx');
  assert.match(setUp, /browserId = toBase64Url\(made\.rawId\)/);
  assert.match(setUp, /browserId = toBase64Url\(answer\.rawId\)/);
  assert.match(setUp, /\.\.\.onlyThisPasskey\(state\.browserId\)/);
  assert.match(read('components/security/LostKey.tsx'), /browserId: made\.current\.credentialId/);
  for (const file of ['lib/server/sign-in-codes.ts', 'app/api/stablecoin/wallet/route.ts']) assert.match(read(file), /browserId: (mine|credential)\.browserId/, file);
  for (const file of ['lib/server/funding-receiving.ts', 'lib/server/funding-receiving-keys.ts']) assert.doesNotMatch(read(file), /webauthnChallenge\(payload\), rpId: passkey\.rpId \}/, file);
});
