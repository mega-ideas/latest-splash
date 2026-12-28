import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { homeNext } from '../lib/dashboard/home-next.ts';
import { PAYEE_CARDS } from '../lib/transfer/payee.ts';

/** Where to go and what to do (Sky, 28 Dec 2026): one next step on Home, and the pages that were unclear. */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const at = (over = {}) => homeNext({ kybBlocked: false, waiting: 0, wallet: { kind: 'business', usdcMinor: '5000000' }, payments: 3, ...over });

test('one step at a time, in the order a business starts, and then nothing', () => {
  assert.equal(at({ waiting: 1, wallet: { kind: 'none' } }).href, '/dashboard/wallet#needs-signature');
  assert.equal(at({ wallet: { kind: 'none' }, payments: 0 }).title, 'Open your business wallet');
  assert.equal(at({ wallet: { kind: 'business', usdcMinor: '0' }, payments: 0 }).href, '/dashboard/wallet#top-up');
  assert.equal(at({ payments: 0 }).href, '/dashboard/transfer');
  assert.equal(at(), null);
  assert.match(at({ waiting: 2 }).title, /^2 requests need/);
});

test('nothing is advised from a figure that was not read, or while the business check is open', () => {
  assert.equal(at({ kybBlocked: null, wallet: { kind: 'none' } }), null);
  assert.equal(at({ kybBlocked: true, wallet: { kind: 'none' } }), null);
  for (const kind of ['loading', 'unavailable', 'no_access', 'pending', 'off']) assert.equal(at({ wallet: { kind }, payments: 0 }), null, kind);
  assert.equal(at({ payments: null }), null);
  assert.equal(at({ waiting: null }), null);
});

test('stablecoins first, the bank last, and no page calls it a Sui wallet address', () => {
  assert.deepEqual(PAYEE_CARDS.map((c) => c.kind), ['splash_business', 'wallet', 'bank']);
  assert.doesNotMatch(JSON.stringify(PAYEE_CARDS), /Sui wallet address/i);
});

test('each invoices door says what it does, and there is no second button for the same thing', () => {
  const page = read('app/dashboard/invoices/page.tsx');
  assert.match(page, /action: 'Create an invoice'/);
  assert.match(page, /action: 'Add an invoice to pay'/);
  assert.doesNotMatch(page, />Start </);
  assert.doesNotMatch(page, /Create invoice<\/button>/);
});

test('a saved wallet is one row, open only when it needs this person', () => {
  const list = read('components/wallet/SavedWallets.tsx');
  assert.match(list, /useState\(!verified \|\| Boolean\(step\)\)/);
  assert.match(list, /<details className="jw-saved" open=\{open\}/);
});

/** 28 Dec 2026: a loader made new on every drawing asked the server again without end, until it answered "Too many requests". */
test('a reader asks again only when its address or its turn changes', () => {
  const parts = read('components/wallet/parts.tsx');
  const useLoad = parts.slice(parts.indexOf('export function useLoad'), parts.indexOf('\n}', parts.indexOf('export function useLoad')));
  assert.match(useLoad, /useEffectEvent\(/);
  assert.match(useLoad, /\}, \[url, tick\]\);/);
});
