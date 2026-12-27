import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import test from 'node:test';

import { NON_TEXT, ROOT, SMALLEST_PX, WORDS, auditPages, hex, over } from './helpers/contrast-audit.mjs';

/**
 * Every word in the staff console reads at 4.5:1 and 12px or more, and every
 * icon and text-field edge at 3:1: the same rules as /queue and the dashboard
 * (tests/queue-contrast.test.mjs, tests/dashboard-contrast.test.mjs), for the
 * pages under app/admin/(console), their loading screens, the components they
 * render, and the staff sign-in page.
 *
 * Go-live has a loading screen of its own, inside the console's shell. Every
 * other console page shows app/loading.tsx while it loads, in place of the
 * shell, so that screen is held to the same rules here.
 *
 * The console wears the Jade frame the customer dashboard uses
 * (styles/jade-dashboard.css) with its own few rules on top
 * (styles/jade-admin.css): the pale teal page, the teal rail, white cards.
 * The sign-in page has its own frame (styles/jade-staff-signin.css): a teal
 * panel filled by a radial gradient beside a white form.
 * tests/helpers/contrast-audit.mjs reads all of them as the browser paints
 * them.
 */

/** The pages and loading screens under `dir`. */
function screensUnder(dir) {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(join(ROOT, path)).isDirectory()) return screensUnder(path);
    return name === 'page.tsx' || name === 'loading.tsx' ? [relative('.', path).split(sep).join('/')] : [];
  });
}

const CONSOLE = screensUnder('app/admin/(console)');
const PAGES = CONSOLE.filter((path) => path.endsWith('/page.tsx'));
const RESULT = auditPages({ entries: CONSOLE, layouts: ['app/admin/(console)/layout.tsx'], css: ['app/globals.css', 'styles/jade-dashboard.css', 'styles/jade-admin.css'] });
const SIGN_IN_CSS = ['app/globals.css', 'styles/jade-staff-signin.css'];
const LOGIN = auditPages({ entries: ['app/admin/login/page.tsx'], css: SIGN_IN_CSS });
const JOIN = auditPages({ entries: ['app/admin/join/page.tsx'], css: SIGN_IN_CSS });
const LOADING = auditPages({ entries: ['app/loading.tsx'], css: ['app/globals.css', 'styles/jade-loading.css'] });
const FINDINGS = [...RESULT.findings, ...LOGIN.findings, ...JOIN.findings, ...LOADING.findings];
const report = (lines) => `\n  ${lines.join('\n  ')}\n`;
const failures = (pattern) => FINDINGS.filter((line) => pattern.test(line));

test('the check finds the console’s surfaces: its page, the teal rail, cards, bands, fields, the sign-in panel and the loading screen', (t) => {
  const expected = [
    [RESULT, 'the console page (--jd-canvas)', [213, 229, 232]],
    [RESULT, 'the rail (--jd-teal)', [21, 85, 97]],
    [RESULT, 'the signed-in person block, white at 7% over the rail', over([255, 255, 255, 0.07], [21, 85, 97])],
    [RESULT, 'a card', [255, 255, 255]],
    [RESULT, 'a mint band in a card (--jd-mint-bg)', [227, 245, 239]],
    [RESULT, 'a button (--jd-teal-deep)', [15, 70, 80]],
    [LOGIN, 'the sign-in panel, the centre of its radial fill', [28, 101, 114]],
    [LOGIN, 'the sign-in panel, its edge', [21, 85, 97]],
    [LOGIN, 'a sign-in field', [255, 255, 255]],
    [LOADING, 'the loading screen, its Jade teal (app/loading.tsx, styles/jade-loading.css)', [21, 85, 97]],
  ];
  for (const [result, label, colour] of expected) {
    assert.ok(result.surfacesSeen.has(hex(colour)), `${label} ${hex(colour)} was not found`);
  }
  const { words, icons, fields, sizes } = RESULT.checked;
  const loading = CONSOLE.length - PAGES.length;
  t.diagnostic(`${PAGES.length} console pages and ${loading} loading screen${loading === 1 ? '' : 's'}, ${RESULT.files.length} files: ${words} word colours, ${icons} icon colours, ${fields} field edges, ${sizes} sizes; sign-in: ${LOGIN.checked.words} word colours; loading screen: ${LOADING.checked.words}`);
  assert.ok(PAGES.length >= 8, `only ${PAGES.length} console pages were found`);
  assert.ok(CONSOLE.includes('app/admin/(console)/go-live/loading.tsx'), 'Go-live’s loading screen was not found');
  assert.ok(RESULT.files.length >= 15, `only ${RESULT.files.length} files were followed`);
  assert.ok(words >= 500, `only ${words} word colours were checked`);
  assert.ok(LOGIN.checked.words >= 30, `only ${LOGIN.checked.words} sign-in word colours were checked`);
  assert.ok(JOIN.checked.words >= 10, `only ${JOIN.checked.words} word colours were checked on the page where a person chooses a password`);
  assert.ok(LOADING.checked.words >= 2, `only ${LOADING.checked.words} loading-screen word colours were checked`);
  assert.ok(RESULT.checked.fields >= 10 && LOGIN.checked.fields >= 2 && JOIN.checked.fields >= 2, 'too few field edges were checked');
});

test('Log out is checked on the teal it sits on', () => {
  assert.ok(RESULT.files.includes('components/admin/AdminLogoutButton.tsx'));
  assert.deepEqual(FINDINGS.filter((line) => line.includes('AdminLogoutButton')), []);
});

test(`every word in the staff console reads at ${WORDS}:1 against what it sits on`, () => {
  const words = failures(/ (words|placeholder) /);
  assert.equal(words.length, 0, report(words));
});

test(`every icon in the staff console is at least ${NON_TEXT}:1 against what it sits on`, () => {
  const icons = failures(/ icon /);
  assert.equal(icons.length, 0, report(icons));
});

test(`every text field in the staff console shows its edge at ${NON_TEXT}:1, inside and out`, () => {
  const edges = failures(/ field edge /);
  assert.equal(edges.length, 0, report(edges));
});

test(`nothing in the staff console is set smaller than ${SMALLEST_PX}px`, () => {
  const small = failures(/ size /);
  assert.equal(small.length, 0, report(small));
});
