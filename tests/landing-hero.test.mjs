/**
 * The landing's first screen (Sky, 27 Dec 2026): "Move money" and what follows
 * it, belts in place of water, and a crane that lifts the money onto the ship.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('.css')) return { url: 'data:text/javascript,', shortCircuit: true };
    if (specifier === 'next/image') {
      const stub = "import{createElement}from'react';export default ({src,alt,width,height})=>createElement('img',{src,alt,width,height})";
      return { url: `data:text/javascript,${encodeURIComponent(stub.replace("'react'", JSON.stringify(import.meta.resolve('react'))))}`, shortCircuit: true };
    }
    if (specifier === 'next/link') {
      const stub = "import{createElement}from'react';export default ({href,className,children})=>createElement('a',{href,className},children)";
      return { url: `data:text/javascript,${encodeURIComponent(stub.replace("'react'", JSON.stringify(import.meta.resolve('react'))))}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith('file:') || !url.endsWith('.tsx')) return nextLoad(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    return { format: 'module', source: outputText, shortCircuit: true };
  },
});

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const css = read('styles/jade-hero.css');
const next = read('styles/jade-landing-next.css');
const frames = (sheet, name) => sheet.match(new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}|@keyframes ${name} \\{(.*)\\}\\n`)).slice(1).find(Boolean);

test('the headline is one plain sentence, and starts with safely', async () => {
  const { default: HeroTitle } = await import('../components/landing/jade/HeroTitle.tsx');
  const html = renderToStaticMarkup(createElement(HeroTitle));
  assert.match(html, /<h1[^>]*><span class="jl-sr">Move money safely\.<\/span>/);
  assert.equal((html.match(/<h1/g) ?? []).length, 1);
  assert.doesNotMatch(html, /Make/);
  // What moves is hidden from a screen reader, and is the same sentence.
  const seen = html.slice(html.indexOf('aria-hidden')).replace(/<svg[\s\S]*?<\/svg>/g, 'o').replace(/<[^>]+>/g, '').replace(/^[^>]*>/, '').replace(/\s+/g, '');
  assert.equal(seen, 'Movemoneysafely.');
  const words = read('components/landing/jade/HeroTitle.tsx').match(/const WORDS = \[(.*?)\];/)[1].split(', ');
  assert.equal(words[1], "'freely.'");
  assert.equal(words.at(-1), 'null', 'last the name itself');
});

test('one o is thrown and one turns half round, each into another coin', () => {
  assert.match(frames(css, 'jlh-turn'), /0% \{ transform: translateY\(0\) rotateY\(0\) scale\(1\);[\s\S]*100% \{ transform: translateY\(0\) rotateY\(180deg\) scale\(1\); \}/);
  assert.match(css, /\.jlh-turn > \[data-role=now\] \{ transform: rotateY\(180deg\)/, 'the next coin is its other side');
  // Every step of a toss lists the same moves, or the browser would not spin it.
  for (const name of ['jlh-up', 'jlh-down']) for (const [, how] of frames(css, name).matchAll(/transform: ([^;]+);/g)) assert.match(how, /^translateY\([^)]+\) rotateX\([^)]+\) scale\([^)]+\)$/, name);
});

test('the crane: the coins are stacked before the magnet is down, and it sets them where the ship wants them', async () => {
  const { default: HeroScene } = await import('../components/landing/jade/HeroScene.tsx');
  const { LIFT } = await import('../components/landing/jade/HeroCrane.tsx');
  const { SHIPS } = await import('../components/landing/jade/HeroShips.tsx');
  const { move } = await import('../components/landing/jade/kit.tsx');
  const svg = (run, more = {}) => renderToStaticMarkup(createElement(HeroScene, { have: 2, say: null, open: true, sent: false, run, ...more }));

  // The beat in the clock and the length of the lift are the same.
  const lift = Number(css.match(/--lift: ([\d.]+)s;/)[1]) * 1000;
  const beats = read('components/landing/jade/HeroHarbour.tsx').match(/const BEATS = \[([^\]]+)\]/)[1].split(',').map(Number);
  assert.equal(beats.at(-2), lift);

  // The last coin is on the plate before the magnet touches it, and from then on the stack is the crane's.
  const ride = Number(next.match(/\.jln-out \{ animation: jln-out ([\d.]+)s/)[1]) * 1000;
  const starts = [...svg(0).matchAll(/class="jln-out" data-side="after"[^>]*animation-delay:([\d.]+)s/g)].map((m) => Number(m[1]) * 1000);
  assert.equal(starts.length, 3);
  const down = Number(frames(css, 'jln-lift-hook').match(/([\d.]+)%, [\d.]+% \{ transform: var\(--pick\)/)[1]) / 100;
  const taken = (name) => Number(frames(css, name).match(/([\d.]+)%, 100% \{/)[1]) / 100;
  assert.ok(Math.max(...starts) + ride < down * lift, 'the last one lands first');
  assert.equal(taken('jln-lift-held'), taken('jln-lift-left'), 'the stack leaves the plate when the magnet has it');
  assert.ok(taken('jln-lift-held') >= down);

  for (const [run, { key, hold }] of SHIPS.entries()) {
    assert.ok(svg(run).includes(`--over:${move(hold.x - LIFT.x, 0)}`), `${key}: the cart stops over its deck`);
    assert.ok(hold.x > 640 && hold.x < 780, `${key}: within the reach of the arm, over the water`);
  }
});

test('the roads are belts: no water runs through the quay, and they stand still without motion', async () => {
  const { Belts } = await import('../components/landing/jade/HeroPieces.tsx');
  const { LIFT } = await import('../components/landing/jade/HeroCrane.tsx');
  const svg = renderToStaticMarkup(createElement('svg', null, createElement(Belts, { z: 46, spouts: [58, 137], plate: LIFT })));
  assert.doesNotMatch(svg, /water|jln-flow/);
  assert.ok((svg.match(/class="jln-belt"/g) ?? []).length >= 4);
  // One round of the slats is one slat and one gap, so it never jumps.
  const [slat, gap] = svg.match(/class="jln-belt"[^>]*stroke-dasharray="([\d.]+) ([\d.]+)"/).slice(1).map(Number);
  assert.equal(Number(next.match(/@keyframes jln-belt \{ to \{ stroke-dashoffset: -([\d.]+); \} \}/)[1]), slat + gap);
  for (const [sheet, names] of [[next, ['jln-belt', 'jln-spin', 'jln-out']], [css, ['jln-lift-hook', 'jln-lift-cart', 'jln-back-hook', 'jlh-turn', 'jlh-up', 'jlh-roll-in', 'jlh-dock']]])
    for (const name of names) assert.ok(sheet.lastIndexOf('no-preference', sheet.indexOf(`animation: ${name}`)) > sheet.lastIndexOf('\n}\n', sheet.indexOf(`animation: ${name}`)), `${name} runs only without the setting`);
});
