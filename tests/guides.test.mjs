/**
 * The step-by-step guides (Sky, 29 Dec 2026). A guide that names a button which is not there is worse than no guide, so each name is
 * looked up in the screen's own file. Run: npm test
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { GUIDES } from '../content/guides.ts';
import { STAFF_GUIDES } from '../content/guides-staff.ts';
import { pageLock } from '../lib/dashboard/nav.ts';
import { wordsMatch } from '../lib/guide/find.ts';
import { OFFER_AFTER_MS, offerNow, readPlace, readQuiet, writePlace, writeQuiet } from '../lib/guide/pace.ts';
import { GUIDE_OF_PART, guidesByGroup, guidesForPage, pageOf, staffPage } from '../lib/guide/pages.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
/** A screen's words as a person reads them. */
const words = (source) => source.replaceAll('${assistantName}', 'Zeke').replace(/&rsquo;|\\u2019/g, '’').replace(/&amp;/g, '&').replace(/[‘’]/g, "'").replace(/\s+/g, ' ');
const plain = (text) => text.replace(/[‘’]/g, "'");
const ALL = [...GUIDES, ...STAFF_GUIDES];
const said = (g) => [g.name, g.group, ...g.steps.flatMap((s) => [s.title, s.body, s.example ?? '', s.missing?.text ?? ''])].join('\n');

test('every button, box and part a guide names is on its screen', () => {
  const lost = [];
  for (const guide of ALL) {
    for (const file of guide.from) assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), `${guide.id}: ${file} is gone`);
    const screen = words(guide.from.map(read).join('\n'));
    for (const step of guide.steps) {
      for (const name of [...(step.press ?? []), ...(step.field ? [step.field] : [])]) {
        if (!screen.includes(plain(name))) lost.push(`${guide.id}, “${step.title}”: “${name}”`);
      }
    }
  }
  assert.deepEqual(lost, [], 'no screen says these words');
});

test('the words of a step are the words of its button', () => {
  // "Press X" in the text and another name in `press` would send a person to look for something that is not there.
  for (const guide of ALL) for (const step of guide.steps) {
    if (!step.press || step.press.length > 1) continue;
    const text = `${step.title} ${step.body}`;
    assert.ok(text.includes(step.press[0]) || /the button|the arrow|Press one/i.test(text), `${guide.id}, “${step.title}” never says ${step.press[0]}`);
  }
});

test('each step is one short action in plain words', () => {
  const ids = new Set();
  for (const guide of ALL) {
    assert.ok(!ids.has(guide.id), `${guide.id} twice`);
    ids.add(guide.id);
    assert.ok(guide.steps.length >= 2 && guide.steps.length <= 10, `${guide.id} has ${guide.steps.length} steps`);
    assert.equal(new Set(guide.steps.map((s) => s.title)).size, guide.steps.length, `${guide.id}: two steps with one title`);
    for (const step of guide.steps) {
      assert.ok(step.title.length <= 60, `${guide.id}: “${step.title}” is long`);
      assert.ok(step.body.length <= 270, `${guide.id}, “${step.title}”: ${step.body.length} letters`);
      for (const sentence of step.body.split(/(?<=[.?!:])\s+/)) assert.ok(sentence.split(/\s+/).length <= 27, `${guide.id}: too long: ${sentence}`);
      assert.ok(step.press || step.field || step.look || step.away, `${guide.id}, “${step.title}” points at nothing`);
      if (step.missing?.guide) assert.ok(ALL.some((g) => g.id === step.missing.guide), `${guide.id} sends to ${step.missing.guide}`);
    }
    assert.doesNotMatch(said(guide), /[–—]/, `${guide.id} has a dash`);
    assert.doesNotMatch(said(guide), /on-chain|non-custodial|licensed|attestation|zero fee|for free|testnet|private key|guarantee/i, guide.id);
  }
});

test('no guide asks for a secret, and the ones about secrets say to keep them', () => {
  for (const guide of ALL) assert.doesNotMatch(said(guide), /(type|send|tell us|give us|write) your (password|recovery|passkey|PIN|seed)/i, guide.id);
  assert.match(said(GUIDES.find((g) => g.id === 'support')), /Never write a password or a code here/);
  for (const id of ['staff-lost-codes', 'staff-lost-keys']) assert.match(said(STAFF_GUIDES.find((g) => g.id === id)), /never (use a number|one) from the request/i, id);
});

test('every page of the menu has a guide, and a page inside another has its parent’s', () => {
  for (const page of ['/dashboard', '/dashboard/zeke', '/dashboard/transfer', '/dashboard/batch', '/dashboard/invoices', '/dashboard/wallet', '/dashboard/treasury', '/dashboard/recipients', '/dashboard/history', '/dashboard/settings', '/dashboard/settings/security', '/dashboard/customer-service', '/dashboard/setup', '/dashboard/profile', '/dashboard/approve', '/queue']) {
    assert.ok(guidesForPage(GUIDES, page).length > 0, `${page} has no guide`);
    assert.ok(existsSync(new URL(`../app${page}/page.tsx`, import.meta.url)), `${page} is not a page`);
  }
  assert.deepEqual(guidesForPage(GUIDES, '/dashboard/history/pay_1').map((g) => g.id), ['history-find', 'history-export']);
  assert.deepEqual(guidesForPage(GUIDES, '/dashboard/invitation'), [], 'a page with none does not borrow the home page’s');
  const nav = read('components/admin/AdminNav.tsx');
  for (const [, href] of nav.matchAll(/href: '(\/admin[^']*)'/g)) assert.ok(guidesForPage(STAFF_GUIDES, href).length > 0, `${href} has no guide`);
  // The staff log is opened from the strip above every page, not from the menu.
  const strip = read('components/admin/StaffHere.tsx');
  for (const guide of STAFF_GUIDES) assert.ok(nav.includes(`href: '${pageOf(guide.start)}'`) || strip.includes(`linkTo('${pageOf(guide.start)}')`), `${guide.id} starts at a page the menu does not have`);
  for (const [group] of guidesByGroup(STAFF_GUIDES).map((g) => [g.group])) assert.ok(['Overview', 'Support'].includes(group) || nav.includes(`title: '${group}'`), `${group} is not a group of the staff menu`);
  for (const id of Object.values(GUIDE_OF_PART)) assert.ok(GUIDES.some((g) => g.id === id), id);
});

test('the staff console reads the same on its own address and under /admin', () => {
  assert.equal(staffPage('/admin'), '/admin');
  assert.equal(staffPage('/'), '/admin');
  assert.equal(staffPage('/kyb'), '/admin/kyb');
  assert.equal(staffPage('/admin/kyb/'), '/admin/kyb');
});

test('a page this launch has not opened offers no guide', () => {
  const closed = GUIDES.filter((g) => pageLock(pageOf(g.start), undefined, 'stablecoin')).map((g) => g.id);
  assert.ok(closed.includes('batch') && closed.includes('treasury'), closed.join(' '));
  for (const id of ['pay', 'wallet-add', 'passkey', 'support']) assert.ok(!closed.includes(id), id);
  assert.match(read('components/guide/CustomerGuides.tsx'), /pageLock\(pageOf\(g\.start\), locks, scope\)/);
});

test('a button is found by its own words, not by words that only begin the same', () => {
  assert.equal(wordsMatch('  Add   funds ', 'Add funds'), 2);
  assert.equal(wordsMatch('Payer’s business', "Payer's business"), 2);
  assert.equal(wordsMatch('Get paid Send an invoice', 'Get paid'), 1);
  assert.equal(wordsMatch('Approved', 'Approve'), 0);
  assert.equal(wordsMatch('Paid 0', 'Paid'), 1);
  assert.equal(wordsMatch('', 'Paid'), 0);
});

test('help is offered after fifteen quiet seconds, never over a window or a hidden tab', () => {
  assert.equal(OFFER_AFTER_MS, 15_000);
  const now = 100_000;
  assert.equal(offerNow({ now, lastTouch: now - 14_999, visible: true, busy: false }), false);
  assert.equal(offerNow({ now, lastTouch: now - 15_000, visible: true, busy: false }), true);
  assert.equal(offerNow({ now, lastTouch: 0, visible: true, busy: true }), false);
  assert.equal(offerNow({ now, lastTouch: 0, visible: false, busy: false }), false);
});

test('“Do not show me this again” is kept, can be undone, and a browser that keeps nothing still works', () => {
  const kept = new Map();
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k) };
  assert.equal(readQuiet(store), false);
  writeQuiet(store, true);
  assert.equal(readQuiet(store), true);
  writeQuiet(store, false);
  assert.equal(readQuiet(store), false);
  const broken = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); }, removeItem: () => { throw new Error('no'); } };
  assert.equal(readQuiet(broken), false);
  assert.doesNotThrow(() => writeQuiet(broken, true));
  assert.equal(readPlace(broken, () => 5), null);
});

test('a guide goes on at the same step on the next page, and a place that no longer exists is forgotten', () => {
  const kept = new Map();
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k) };
  const steps = (id) => (id === 'pay' ? 10 : 0);
  writePlace(store, { id: 'pay', step: 3, folded: true });
  assert.deepEqual(readPlace(store, steps), { id: 'pay', step: 3, folded: true });
  writePlace(store, { id: 'pay', step: 10, folded: false });
  assert.equal(readPlace(store, steps), null);
  writePlace(store, { id: 'gone', step: 0, folded: false });
  assert.equal(readPlace(store, steps), null);
  writePlace(store, null);
  assert.equal(readPlace(store, steps), null);
});

test('the guide only looks: it presses nothing, fills in nothing and reads nothing a person typed', () => {
  const code = ['components/guide/Guide.tsx', 'lib/guide/find.ts'].map(read).join('\n').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  assert.doesNotMatch(code, /\.click\(|\.submit\(|\.value\b|dispatchEvent|innerHTML|fetch\(/);
  const css = read('styles/jade-guide.css');
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(css, /infinite/, 'nothing moves again and again');
});

test('nothing about how staff work is in what a customer’s browser loads', () => {
  for (const file of ['components/guide/Guide.tsx', 'components/guide/CustomerGuides.tsx', 'content/guides.ts', 'components/dashboard/DashboardShell.tsx']) assert.doesNotMatch(read(file), /from ['"][^'"]*(guides-staff|StaffGuides)/, file);
});
