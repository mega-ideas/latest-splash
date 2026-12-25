import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

// "How it works" on the Jade landing (Sky, 25 Dec 2026): money in and money
// out are one container that turns, money out is a sample payment you can
// take from bill to receipt, and the fee table is a board. These tests render
// the real components: the figures must come from the fee schedule, both sides
// must be there without JavaScript running, and nothing may move by itself for
// a reader who asked for less motion.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('.css')) return { url: 'data:text/javascript,', shortCircuit: true };
    if (specifier === 'next/image') {
      const stub = "import{createElement}from'react';export default ({src,alt,width,height})=>createElement('img',{src,alt,width,height})";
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

const { LAUNCH_SCHEDULE } = await import('../lib/fees/schedule.ts');
const { scheduleToWire } = await import('../lib/fees/copy.ts');
const { landingFeeRows, tryPayment } = await import('../lib/landing/try-it.ts');
const { DEFAULT_SECOND_APPROVAL_MINOR } = await import('../lib/transfer/plan.ts');
const { default: HowItWorks } = await import('../components/landing/jade/HowItWorks.tsx');
const { default: FeeBoard } = await import('../components/landing/jade/FeeBoard.tsx');
const { default: PaymentScene } = await import('../components/landing/jade/PaymentScene.tsx');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const moneyOut = { fees: { schedule: scheduleToWire(LAUNCH_SCHEDULE), feesOn: true }, thresholdMinor: DEFAULT_SECOND_APPROVAL_MINOR.toString() };
const html = renderToStaticMarkup(
  createElement(HowItWorks, { inHead: createElement('h2', { id: 'how-h' }, 'Money in'), inBody: createElement('p', null, 'The machine'), moneyOut }),
);

test('one section holds both sides, and starts on money in', () => {
  assert.equal(html.match(/<section/g).length, 1);
  assert.match(html, /<section id="how"/);
  assert.match(html, /id="how-out"/, 'links to #how-out still have a place to land');
  assert.match(html, /<div data-side="in" data-on="true" class="[^"]*jlt-in/, 'money in shows first');
  const out = html.match(/<div data-side="out"[^>]*>/)[0];
  assert.doesNotMatch(out, /data-on/);
  assert.match(out, /inert/, 'the hidden side cannot be tabbed into');
});

test('the coin on each side is a real button that says where it goes', () => {
  const buttons = [...html.matchAll(/<button type="button" data-turn="true"[^>]*>(.*?)<\/button>/gs)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
  assert.deepEqual(buttons, ['Next: money out', 'Back to money in']);
});

test('money out walks the five steps, with the fee worked out from the schedule', () => {
  const steps = [...html.matchAll(/<li><button[^>]*>.*?<b>([^<]+)<\/b>/gs)].map((m) => m[1]);
  assert.deepEqual(steps, ['Prepare', 'Review', 'Approve', 'Settle', 'Reconcile']);
  const r = tryPayment(
    { coin: 'USDC', from: 'splash', network: 'Sui', amountMinor: 5_000_000_000n, to: 'wallet' },
    { schedule: LAUNCH_SCHEDULE, feesOn: true, thresholdMinor: DEFAULT_SECOND_APPROVAL_MINOR },
  );
  assert.ok(html.includes(`<dt>Splash fee</dt><dd>${r.fee}</dd>`), r.fee);
  assert.match(html, />Sample</, 'the payment is marked as a sample');
});

test('a payment over the limit needs two owners, and cannot be sent before they approve', () => {
  const source = read('components/landing/jade/MoneyOut.tsx');
  assert.match(source, /r\.overThreshold \? 2 :/);
  assert.match(source, /if \(to > 2 && !ready\)/, 'jumping ahead stops at the owners');
  const draw = (have, ready) =>
    renderToStaticMarkup(createElement(PaymentScene, { step: 2, amount: '26,500.00', no: 'INV-0988', payee: 'KT', owners: [{ initials: 'WJ' }, { initials: 'NA' }], have, ready }));
  const bar = (svg) => svg.match(/class="jlt-bar" style="transform:([^"]+)"/)[1];
  assert.equal(bar(draw(1, false)), 'none', 'the gate stays down with one of two');
  assert.notEqual(bar(draw(2, true)), 'none', 'and lifts with both');
  assert.match(draw(1, false), /<svg class="jlt-place"[^>]*aria-hidden="true"/, 'the drawing is decoration; the ticket says it in words');
});

test('the fee board shows every row of the schedule in force, and says when a route opens in words', () => {
  for (const feesOn of [true, false]) {
    const rows = landingFeeRows(LAUNCH_SCHEDULE, feesOn);
    const board = renderToStaticMarkup(createElement(FeeBoard, { rows })).replace(/&#x27;/g, "'");
    assert.equal(board.match(/<th scope="row">/g).length, rows.length);
    for (const r of rows) for (const cell of [r.payment, r.arrives, r.status, r.fee, r.note].filter(Boolean)) assert.ok(board.includes(cell), cell);
  }
});

test('nothing turns by itself for a reader who asked for less motion', () => {
  const turn = read('components/landing/jade/HowItWorks.tsx');
  assert.match(turn, /prefers-reduced-motion: reduce/);
  assert.match(turn, /if \(still\(\)\) \{\s*show\(\);/, 'the sides swap at once');
  const css = read('styles/jade-landing-d.css');
  for (const [, name] of css.matchAll(/animation: ([a-z-]+)/g)) {
    if (name === 'none') continue;
    const before = css.slice(0, css.indexOf(`animation: ${name}`));
    assert.ok(before.lastIndexOf('no-preference') > before.lastIndexOf('\n}\n'), `${name} runs only without the setting`);
  }
  assert.doesNotMatch(turn + read('components/landing/jade/MoneyOut.tsx'), /[\u2013\u2014]/);
});
