import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { askPasskey } from '../lib/auth/ask-passkey.ts';

const payload = '{"intents":[]}';
const challenge = createHash('sha256').update(payload).digest('base64url');
const buf = (text) => new Uint8Array(Buffer.from(text)).buffer;

/** A browser whose passkey prompt answers with `get`. */
async function inBrowser(get, work) {
  const asked = [];
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  globalThis.window = { PublicKeyCredential: class {} };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { credentials: { get: async (options) => { asked.push(options.publicKey); return get(options.publicKey); } } } });
  try {
    return { result: await work(), asked };
  } finally {
    delete globalThis.window;
    if (before) Object.defineProperty(globalThis, 'navigator', before);
    else delete globalThis.navigator;
  }
}

test('the browser is asked for any passkey of this site, never for one by id', async () => {
  const answer = { response: { clientDataJSON: buf('client'), authenticatorData: buf('auth'), signature: buf('sig') } };
  const { result, asked } = await inBrowser(async () => answer, () => askPasskey({ payload, challenge, rpId: 'localhost' }));
  assert.deepEqual(result, { clientDataJSON: Buffer.from('client').toString('base64url'), authenticatorData: Buffer.from('auth').toString('base64url'), signature: Buffer.from('sig').toString('base64url') });
  assert.equal(asked.length, 1);
  assert.equal('allowCredentials' in asked[0], false);
  assert.deepEqual([asked[0].rpId, asked[0].userVerification, Buffer.from(asked[0].challenge).toString('base64url')], ['localhost', 'required', challenge]);
});

test('a closed prompt is null, and a message that is not the one shown is never put to the passkey', async () => {
  const closed = await inBrowser(async () => { throw new DOMException('closed', 'NotAllowedError'); }, () => askPasskey({ payload, challenge, rpId: 'localhost' }));
  assert.equal(closed.result, null);
  const swapped = await inBrowser(async () => assert.fail('asked'), () => askPasskey({ payload: '{"intents":[1]}', challenge, rpId: 'localhost' }).then(() => 'signed', (e) => e.message));
  assert.match(swapped.result, /did not match what was shown\. Nothing was signed/);
  assert.equal(swapped.asked.length, 0);
});

test('no screen names a passkey id to the browser: Splash does not have one', () => {
  for (const file of ['components/wallet/ReceivingAccount.tsx']) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.match(source, /from '@\/lib\/auth\/ask-passkey'/, file);
    assert.doesNotMatch(source, /allowCredentials|navigator\.credentials/, file);
  }
});
