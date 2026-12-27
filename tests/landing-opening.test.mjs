/*
 * The home page's opening screen (Sky, 27 Dec 2026): it may take a few seconds,
 * but when it opens every font, picture and drawing is there, and it can never
 * lock anyone out.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const opening = read('components/landing/jade/Opening.tsx');

test('it waits for the pictures the styles paint, all of them and no others', () => {
  const sheets = ['app/page.tsx', ...readdirSync(new URL('../components/landing/jade/', import.meta.url)).map((f) => `components/landing/jade/${f}`)]
    .flatMap((f) => [...read(f).matchAll(/import ['"]@\/(styles\/[\w-]+\.css)['"]/g)].map((m) => m[1]));
  const painted = new Set(sheets.flatMap((f) => [...read(f).matchAll(/url\(["']?\/jade\/landing\/([\w.-]+)["']?\)/g)].map((m) => m[1])));
  const list = opening.match(/const PAINTED = \[([^\]]+)\]/)[1].match(/[\w-]+\.\w+/g);
  assert.deepEqual([...painted].sort(), [...list].sort());
});

test('it always opens: after a set time, when a picture fails, and without scripts', () => {
  assert.match(opening, /Promise\.race\(\[load\(\), wait\(MOST\)\]\)/);
  assert.match(opening, /one\(\)\.catch\(\(\) => undefined\)/);
  const most = Number(opening.match(/\[1200, ([\d_]+)\]/)[1].replaceAll('_', ''));
  assert.ok(most <= 15_000, 'nobody waits longer than fifteen seconds');
  const styles = read('styles/jade-loading.css');
  const [, after] = styles.match(/animation: jopen-out \.3s (\d+)s forwards/);
  assert.ok(Number(after) * 1000 > most, 'the styles take it away only when the script did not');
});

test('the hero starts its story when the page has opened', () => {
  for (const file of ['HeroHarbour', 'HeroTitle']) assert.match(read(`components/landing/jade/${file}.tsx`), /const seen = useOpened\(\) && shown;/);
});

test('no rule makes the browser look at the whole page again when something small changes', () => {
  const sheets = readdirSync(new URL('../styles/', import.meta.url)).filter((f) => /^jade-(landing|arrive|phone|lift|why|hero|desk|last|machine|ask)/.test(f));
  for (const file of sheets) {
    const css = read(`styles/${file}`).replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(css, /html:has\(|\.jl[n]?(?:\.jl)?:has\(|main > section :has\(/, `${file}: :has() on something this big stalls the scroll`);
    assert.doesNotMatch(css, /\[data-(?:wait|in|busy)\] \*/, `${file}: name the parts, not everything`);
  }
});

test('the loading screen before it never says the pictures are ready', () => {
  const loader = readFileSync(new URL('../components/loading/JadeLoader.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../styles/jade-loading.css', import.meta.url), 'utf8');
  assert.match(loader, /pathname === '\/' \? 'jload jload-site is-home'/);
  assert.match(css, /\.jload\.is-home \.jload-row:nth-child\(3\) \.jload-on \{ opacity: 0; \}/);
  // The bar stops where the opening screen takes it over, so it never goes back.
  const [, first] = /\.jload\.is-home \.jload-bar \{[^}]*scaleX\(([.\d]+)\)/.exec(css);
  const [, then] = /\.jopen \.jload-bar \{[^}]*scaleX\(([.\d]+)\)/.exec(css);
  assert.equal(first, then);
});
