import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

/**
 * v2 Phase 3 (p3-d-custody): the staff console on a phone, and its transactions page.
 *
 * At 390px the phone header put the brand, nine icon-only links and Log out in
 * one row. That row is wider than the screen, so the whole page scrolled
 * sideways and the brand was clipped to "Ad". The nine sections now sit in a
 * row of their own that scrolls inside itself, each link named. The
 * transactions page also showed the transfer volume in "RM" and the peg in
 * emoji, on a USDC-only product.
 */

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const layout = await source('app/admin/(console)/layout.tsx');
const navFile = await source('components/admin/AdminNav.tsx');
const page = await source('app/admin/(console)/transactions/page.tsx');

const header = layout.slice(layout.indexOf('<header'), layout.indexOf('</header>'));
const phoneNav = navFile.slice(navFile.indexOf('function AdminPhoneNav'));

test('the phone header keeps its sections in a row that scrolls inside itself', () => {
  assert.match(header, /<AdminPhoneNav /, 'the phone header has the sections');
  assert.match(phoneNav, /<nav[^>]*aria-label="Staff console"/);
  assert.match(phoneNav, /<nav[^>]*overflow-x-auto/, 'the links scroll inside the nav, not the page');
  // The header itself never lays brand, nav and logout out as one wide row.
  const bar = header.slice(header.indexOf('<div'), header.indexOf('</div>'));
  assert.match(bar, /<AdminLogoutButton/);
  assert.doesNotMatch(bar, /AdminPhoneNav/, 'the sections are not in the brand row');
});

test('every phone nav link says where it goes and is a full-size target', () => {
  const link = phoneNav.slice(phoneNav.indexOf('<Link'), phoneNav.indexOf('</Link>'));
  assert.match(link, /\{label\}/, 'the link carries its name, not only an icon');
  assert.match(link, /min-h-11/, 'at least 44px tall');
  assert.match(link, /shrink-0/, 'a link keeps its width and the row scrolls instead');
});

test('both menus say which section is open, and every section in them is a page', async () => {
  assert.equal(navFile.match(/aria-current=\{isHere\(href, pathname\) \? 'page' : undefined\}/g)?.length, 2);
  const hrefs = [...navFile.matchAll(/href: '(\/admin[^']*)'/g)].map((m) => m[1]);
  assert.ok(hrefs.length >= 13, `found ${hrefs.length} sections`);
  for (const href of hrefs) await source(`app/admin/(console)${href.replace('/admin', '')}/page.tsx`);
});

test('the transactions page speaks USDC, with the peg in words and no emoji or ringgit', () => {
  assert.doesNotMatch(page, /RM\s*\$|`RM |'RM |"RM /, 'no ringgit amount');
  assert.doesNotMatch(page, /\p{Extended_Pictographic}/u, 'no emoji');
  assert.doesNotMatch(page, /24h Volume/, 'the figure sums every transfer, not 24 hours');
  assert.match(page, /Transfer volume/);
  assert.match(page, /PEG_WORDS/);
});

test('the desktop sidebar scrolls inside itself and keeps the signed-in person whole on a short screen', () => {
  // Thirteen links, the signed-in person and Log out are taller than a short laptop screen. The aside is a column of fixed height, so
  // without these the block at the bottom shrank to a strip with its second line cut off.
  const aside = layout.slice(layout.indexOf('<aside'), layout.indexOf('>', layout.indexOf('<aside')));
  assert.match(aside, /overflow-y-auto/, 'the sidebar scrolls inside itself when its content is taller than the screen');
  assert.match(layout, /<div className="ja-person[^"]*\bshrink-0\b/, 'the person block is never squeezed');
  assert.match(layout, /\{session\.name\}/, 'the person is named: records carry their name');
});
