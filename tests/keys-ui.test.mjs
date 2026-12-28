import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { HELP } from '../content/help.ts';
import { matchHelp } from '../lib/agent/help-match.ts';
import { TEAM_ACTIONS, activitySummary } from '../lib/team/view.ts';

/** The screens for the third key and for a lost one: what they promise, and what they must never do. */
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r/g, '');
const SCREENS = ['components/wallet/keys/KeyRing.tsx', 'components/wallet/keys/KeysCard.tsx', 'components/wallet/keys/MakeKey.tsx', 'components/security/LostKey.tsx', 'components/admin/AdminLostKeys.tsx', 'components/wallet/SetupWallet.tsx'];

test('no screen shows, asks for or sends a private key', () => {
  for (const file of [...SCREENS, 'lib/wallet/other-key.ts']) {
    const source = read(file);
    assert.doesNotMatch(source, /privateKey|secretKey|getSecretKey|mnemonic|seedPhrase|exportKey/, file);
    assert.doesNotMatch(source, /—|–/, `${file}: no long dashes`);
  }
});

test('a backup key is made on another device, refused on the same one, and used once before it is saved', () => {
  const keys = read('lib/wallet/other-key.ts');
  assert.match(keys, /authenticatorAttachment: on === 'another_device' \? 'cross-platform' : undefined/);
  assert.match(keys, /userVerification: 'required'/);
  assert.match(keys, /on === 'another_device' && sameDevice\) throw new SameDeviceError/);
  // Signing asks for that key by its own id, so the browser cannot offer another one in its place.
  assert.match(keys, /new PasskeyKeypair\(fromBase64\(key\.publicKey\), .*fromBase64Url\(key\.credentialId\)\)/);
  const make = read('components/wallet/keys/MakeKey.tsx');
  assert.match(make, /on: 'another_device'/);
  // The test is its own tap: a browser opens a key window only from one.
  assert.match(make, /if \(test\.pending\) \{/);
});

test('the wallet is not created without its backup keys unless the owner says "later", and nothing is shown where the contract cannot take them', () => {
  const setup = read('components/wallet/SetupWallet.tsx');
  assert.match(setup, /const ring = keys\.data\?\.supported \? keys\.data : null;/);
  assert.match(setup, /const hasKeys = !ring \|\| \(made\('holder'\) && \(!isSoleOwner \|\| made\('spare'\)\)\);/);
  assert.match(setup, /\(!hasKeys && !later\)/);
  assert.match(read('components/wallet/keys/KeysCard.tsx'), /if \(!keys\.data\?\.supported\) return null;/);
});

test('a backup key is offered in the signing panel only where the server names one, and the reviewed bytes are what it signs', () => {
  const panel = read('components/transfer/SignPanel.tsx');
  assert.match(panel, /s\.kind === 'backup' && !s\.signed/);
  assert.match(panel, /signTransactionWith\(backup\.sign, reviewed\.transactionBytes\)/);
  assert.match(panel, /digest: reviewed\.digest, \.\.\.\(backup \? \{ signer: backup\.id \} : \{\}\)/);
  assert.match(panel, /'The lost key'/);
});

test('the lost key page says who checks, never asks for a secret, and lets another owner stop it', () => {
  const page = read('components/security/LostKey.tsx');
  assert.match(page, /We never ask for a password, a code or a key/);
  assert.match(page, /Splashz holds no key of yours, so we cannot open the wallet for you/);
  assert.match(page, /Stop this request/);
  assert.match(page, /Call \{r\.who\} first/);
  // The page looks again on its own, and stays inside the hourly limit on wallet reads with room for the other pages.
  const every = Number(/LOOK_AGAIN_MS = ([\d_]+)/.exec(page)[1].replaceAll('_', ''));
  const limit = Number(/walletReadUser: \{ bucket: 'wallet-read:user', limit: (\d+), windowMs: HOUR/.exec(read('lib/server/rate-limit.ts'))[1]);
  assert.ok(3_600_000 / every <= limit * 0.7, `${3_600_000 / every} looks an hour, of ${limit}`);
  // A refresh that fails keeps what is on the screen: a key may be half made there.
  assert.match(page, /const shown = page\.data \?\? kept;/);
  const staff = read('components/admin/AdminLostKeys.tsx');
  assert.match(staff, /Never use a number or a link from this request/);
  assert.match(read('components/admin/AdminNav.tsx'), /href: '\/admin\/lost-keys'/);
});

test('every step is on the history the owners read, in words, with typed names cleaned', () => {
  const at = (action, detail = {}, actorName = 'Mei Tan', subjectName = 'Hafiz Rahman') => activitySummary({ action, detail, actorName, subjectName });
  for (const action of ['backup_key_made', 'backup_key_checked', 'lost_key_reported', 'lost_key_checked', 'lost_key_refused', 'lost_key_approved', 'lost_key_new_key', 'lost_key_replaced', 'lost_key_cancelled']) {
    assert.ok(TEAM_ACTIONS.includes(action), action);
    assert.doesNotMatch(at(action), /changed the team/, action);
  }
  assert.equal(at('lost_key_approved', { by: 'u_mei' }), 'Mei Tan said yes to a new key for Hafiz Rahman.');
  assert.equal(at('lost_key_approved', { by: 'bk_1' }, 'Hafiz Rahman'), 'The backup key said yes to a new key for Hafiz Rahman.');
  assert.equal(at('lost_key_cancelled', {}, 'Hafiz Rahman'), 'Hafiz Rahman found their key and took the request back.');
  assert.match(at('backup_key_made', { kind: 'holder', holderName: 'Farah Aziz' }), /made a backup key with Farah Aziz\./);
  assert.doesNotMatch(at('backup_key_made', { kind: 'holder', holderName: 'Farah https://evil.example' }), /https?:/);
});

test('Zeke knows the backup key and the lost key page, and claims no more than the keys can do', () => {
  const backup = HELP.find((e) => e.id === 'backup-key');
  assert.match(backup.answer({}), /cannot pay anyone/);
  const lost = HELP.find((e) => e.id === 'lost-access');
  assert.match(lost.answer({ supportEmail: 'support@splashz.xyz' }), /Lost or changed key/);
  assert.equal(lost.link.href, '/dashboard/settings/security/lost-key');
  for (const [question, id] of [
    ['What is a backup key?', 'backup-key'],
    ['who should hold the third key?', 'backup-key'],
    ['can my lawyer move money with the backup key?', 'backup-key'],
    ['I lost my backup key', 'backup-key'],
    ['Apa itu kunci sandaran?', 'backup-key'],
    ['I lost my key', 'lost-access'],
    ['my phone was stolen', 'lost-access'],
    ['Can I see my private key?', 'private-key'],
  ]) assert.equal(matchHelp(question)?.id, id, question);
});
