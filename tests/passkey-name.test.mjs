import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { makeKey } from '../lib/wallet/other-key.ts';

/** Two accounts on one phone are two passkeys for one site: the device tells them apart by this name and nothing else. */
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r/g, '');

test('a key is listed on the device under the name it was given, and the site is Splashz', async (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => (before ? Object.defineProperty(globalThis, 'navigator', before) : delete globalThis.navigator));
  let asked;
  const create = async ({ publicKey }) => {
    asked = publicKey;
    throw Object.assign(new Error('closed'), { name: 'NotAllowedError' });
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { credentials: { create } } });
  await assert.rejects(makeKey({ rpId: 'splashz.test', on: 'this_device', label: 'mei@kerinci.test' }), { name: 'NotAllowedError' });
  assert.equal(asked.user.name, 'mei@kerinci.test');
  assert.equal(asked.user.displayName, 'mei@kerinci.test');
  assert.deepEqual(asked.rp, { name: 'Splashz', id: 'splashz.test' });
});

test('a person’s own passkey is named with their email, at set-up and after a lost key', () => {
  const setUp = read('components/auth/PasskeyEnrolment.tsx');
  assert.match(setUp, /new BrowserPasskeyProvider\(email, \{\n\s+rp: \{ name: 'Splashz', id: rpId \}/);
  assert.match(setUp, /provider\(state\.rpId, state\.email, on\)/);
  const lost = read('components/security/LostKey.tsx');
  assert.match(lost, /makeKey\(\{ rpId, on, label: email \}\)/);
  assert.match(lost, /<NewKey r=\{r\} rpId=\{p\.rpId\} email=\{p\.email\}/);
  for (const source of [setUp, lost]) assert.doesNotMatch(source, /approval signer'/, 'one name for everybody cannot be told apart');
});

test('the email is the signed-in person’s own, read on the server', () => {
  const route = read('app/api/auth/passkey/route.ts');
  const get = route.slice(route.indexOf('export async function GET'), route.indexOf('export async function POST'));
  assert.match(get, /const \{ email \} = auth\.session;/);
  assert.equal(get.match(/^\s+email,$|\{ rpId, email, credential: null/gm).length, 2, 'both answers carry it');
});
