import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

// "How it works" on the Jade landing (Sky, 25 Dec 2026): money in and money
// out are one container that turns, money out is a sample payment you can
// take from bill to receipt, and Routes is a lift with a price on every floor. These tests render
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

const { FEE_KIND, LAUNCH_SCHEDULE, PLANNED_SCHEDULE } = await import('../lib/fees/schedule.ts');
const { scheduleToWire } = await import('../lib/fees/copy.ts');
const { bankPrice } = await import('../lib/landing/bank-price.ts');
const { proofFeeOf, tryPayment } = await import('../lib/landing/try-it.ts');
const { DEFAULT_SECOND_APPROVAL_MINOR } = await import('../lib/transfer/plan.ts');
const { default: HowItWorks } = await import('../components/landing/jade/HowItWorks.tsx');
const { default: RoutesLift } = await import('../components/landing/jade/RoutesLift.tsx');
const { LIFT, SPOT, scene } = await import('../components/landing/jade/LiftForklift.tsx');
const { COMPARED_MINOR, COMPARED_ROUTES, FEE_COMPARISON, FEE_COMPARISON_SOURCE, WORLD_AVERAGE, comparisonCost, comparisonRate } = await import('../lib/landing/fee-comparison.ts');
const { default: PaymentScene } = await import('../components/landing/jade/PaymentScene.tsx');
const { default: MoneyMachine } = await import('../components/landing/jade/MoneyMachine.tsx');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const moneyOut = { fees: { schedule: scheduleToWire(LAUNCH_SCHEDULE), feesOn: true }, thresholdMinor: DEFAULT_SECOND_APPROVAL_MINOR.toString() };
const html = renderToStaticMarkup(
  createElement(HowItWorks, { inHead: createElement('h2', { id: 'how-h' }, 'Money in'), inBody: createElement(MoneyMachine), moneyOut }),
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

test('after the last story money out comes by itself, once, unless the visitor has touched the section or asked for less motion', () => {
  const [side, machine, story] = ['HowItWorks.tsx', 'MoneyMachine.tsx', 'useStory.ts'].map((f) => read(`components/landing/jade/${f}`));
  assert.match(machine, /useStory\(root, BEATS, turn\.end\)/, 'the machine says when its last story has played');
  assert.match(story, /end\?\.\(\)/);
  const end = side.match(/const end = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[/)[1];
  assert.match(end, /touched\.current/);
  assert.match(end, /still\(\)/);
  assert.match(side, /onClick=\{\(\) => \(touched\.current = true\)\}/);
});

test('money out walks the five steps, with the fee worked out from the schedule', () => {
  const steps = [...html.slice(html.indexOf('data-side="out"')).matchAll(/<li><button[^>]*>.*?<b>([^<]+)<\/b>/gs)].map((m) => m[1]);
  assert.deepEqual(steps, ['Prepare', 'Review', 'Approve', 'Settle', 'Reconcile']);
  const r = tryPayment(
    { coin: 'USDC', from: 'splash', network: 'Sui', amountMinor: 5_000_000_000n, to: 'wallet' },
    { schedule: LAUNCH_SCHEDULE, feesOn: true, thresholdMinor: DEFAULT_SECOND_APPROVAL_MINOR },
  );
  assert.ok(html.includes(`<dt>Splashz fee</dt><dd>${r.fee}</dd>`), r.fee);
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

test('Routes is a lift: one price on every floor, all from the schedule in force', () => {
  const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
  for (const [schedule, feesOn, wallet] of [[LAUNCH_SCHEDULE, true, '0.02%'], [PLANNED_SCHEDULE, false, '0.25 USDC']]) {
    const page = renderToStaticMarkup(createElement(RoutesLift, { fees: { schedule: scheduleToWire(schedule), feesOn }, thresholdMinor: DEFAULT_SECOND_APPROVAL_MINOR.toString() })).replace(/&#x27;/g, "'");
    // The last floor stays for one push more for each route it compares, and one more after them (Sky, 27 Dec 2026).
    const floors = page.match(/<i data-stop/g).length - (COMPARED_ROUTES.length - 1) - 1;
    const heads = [...page.matchAll(/<h[23][^>]*>(.*?)<\/h[23]>/gs)].map((m) => plain(m[1]));
    assert.equal(heads.length, floors, 'every floor has its words');
    assert.equal(new Set(heads).size, floors, 'and no two floors say the same');
    assert.deepEqual([...page.matchAll(/<p class="jlv-big">(.*?)<\/p>/gs)].map((m) => plain(m[1])), ['7 networks', 'Free', wallet, `From ${bankPrice(schedule).from}`]);
    assert.match(page, /Plus the off-ramp quote\./, "a bank payment is our fee and the off-ramp's price");
    assert.ok(page.includes(bankPrice(schedule).allIn), 'and what both come to');
    assert.doesNotMatch(page, /partner/i, 'whose quote it is stays off the page (Sky, 26 Dec 2026)');
    assert.equal(/start only after 24 hours' public notice/.test(page), !feesOn, 'the notice is there until fees start');
    assert.doesNotMatch(page, /<button/, 'nothing has to be pressed');
    assert.match(page, /Ethereum, Base, Tron/);
    for (const coin of ['IDRX', 'MYRC']) assert.ok(page.includes(`>${coin}<`), `${coin}, a country's own money, is taken too (Sky, 26 and 27 Dec 2026)`);
    assert.equal(page.match(/<a /g).length, 3, 'open an account, and the two sources of the figures');
    // The comparison: the same 10,000 dollars in every row, ours worked out from the schedule.
    const rows = [...page.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map((m) => plain(m[1].replace(/<\/t[hd]>/g, ' ')));
    const ours = (kind) => `$${proofFeeOf(schedule, COMPARED_MINOR, kind).split(' ')[0].replace(/\.00$/, '')}`;
    const [any, sui] = [ours(FEE_KIND.CROSS_CHAIN), ours(FEE_KIND.WALLET)];
    assert.deepEqual(rows, [
      'Average To the US',
      'Banks $381 3.81% $351 3.51%',
      'Transfer apps $90 0.9% $89 0.89%',
      `Splashz to any wallet ${any}`,
      ...(sui === any ? [] : [`Splashz to a Sui wallet ${sui}`]),
      'Splashz to a Splashz business Free',
    ]);
    assert.equal(plain(page.match(/<caption>.*?<\/caption>/s)[0]), 'To send 10,000 dollars from Australia');
    for (const said of [FEE_COMPARISON_SOURCE.url, FEE_COMPARISON_SOURCE.from, FEE_COMPARISON_SOURCE.period, WORLD_AVERAGE.url]) assert.ok(page.includes(said), `beside the outside figures: ${said}`);
    assert.match(page, /exchange rate included/, 'and what is in them');
  }
  const planned = renderToStaticMarkup(createElement(RoutesLift, { fees: { schedule: scheduleToWire(PLANNED_SCHEDULE), feesOn: false }, thresholdMinor: DEFAULT_SECOND_APPROVAL_MINOR.toString() }));
  const facts = [...planned.match(/Pay any wallet\.(.*?)<\/li>/s)[1].matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map((m) => `${m[1]}: ${m[2]}`);
  assert.deepEqual(facts, ['From 1,000 USDC: 0.05%', 'Sui wallets, any amount: 0.25 USDC'], "Sky's rule of 26 Dec 2026, under the 0.25 USDC that stands large");
  assert.match(planned, /Next: other networks, BNB Chain first/, 'not open to all yet, so the page says so');
  const css = read('styles/jade-lift.css');
  assert.ok(css.indexOf('animation:') > css.indexOf('prefers-reduced-motion: no-preference'), 'it moves only for a reader who did not ask for less');
});

test('the outside figures are for a business payment, and for the one amount their source measures', () => {
  assert.equal(COMPARED_MINOR, 10_000_000_000n, 'its shares belong to 10,000 dollars and to no other amount');
  assert.match(FEE_COMPARISON_SOURCE.url, /^https:\/\/www\.accc\.gov\.au\//);
  assert.match(WORLD_AVERAGE.url, /^https:\/\/www\.fsb\.org\//);
  assert.equal(comparisonRate(WORLD_AVERAGE.bps), '1.5%');
  assert.deepEqual(FEE_COMPARISON.map((c) => c.costBps.map((b) => `${comparisonCost(b)} ${comparisonRate(b)}`)), [
    ['381 3.81%', '351 3.51%'],
    ['90 0.9%', '89 0.89%'],
  ]);
});

test('the forklift takes the payment from the lift to SPLASH, and back the same way', () => {
  const [start, end] = [scene(0), scene(1)];
  assert.deepEqual([start.load.x, start.load.y], [LIFT.x, LIFT.y], 'it starts in the lift');
  assert.equal(start.open, 0, 'behind shut doors');
  assert.deepEqual(end.load, { x: SPOT.x, y: SPOT.y, z: SPOT.h }, 'and ends on the SPLASH box');
  assert.equal(end.open, 1);
  // One number moves all of it, so scrolling up is the same film backwards: nothing may jump on the way.
  const far = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, (p.z ?? 0) - (q.z ?? 0));
  let before = start;
  for (let i = 1; i <= 1000; i++) {
    const now = scene(i / 1000);
    assert.ok(far(now, before) < 3, `the forklift jumps at ${i / 1000}`);
    // On the turn it swings with the forks, from one drawing to the next.
    assert.ok(far(now.load, before.load) < (now.way === before.way ? 3 : 13), `the payment jumps at ${i / 1000}`);
    before = now;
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

test('the fees keep one quiet push after the last route, and the street opens before its ride comes', () => {
  const [lift, css, street] = ['components/landing/jade/RoutesLift.tsx', 'styles/jade-lift.css', 'components/landing/jade/useStreet.ts'].map(read);
  assert.equal(COMPARED_ROUTES.length, 2);
  assert.match(lift, /const ROUTES = COMPARED_ROUTES\.length - 1;\nconst HOLD = ROUTES \+ 1;/);
  // The last route points to the button too, by itself; then nothing changes, and our own prices are never lit.
  assert.match(lift, /look: held >= ROUTES \}\)/);
  assert.match(css, /\.jlv\[data-look\] \.jlv-arrow \{ opacity: 1; \}/);
  assert.doesNotMatch(css, /\[data-look\][^{]*\[data-us\]|data-look="2"/);
  assert.match(css, /height: calc\(\(var\(--floors\) \+ var\(--hold\) \+ 1\) \* var\(--screen\)\)/, 'the section has a screen for each');
  assert.match(street, /ride\.style\.visibility = drive > 0 \? 'inherit' : 'hidden';/, 'the ride is not there while the street is still opening');
  assert.match(street, /const drive = clamp\(\(at - READY\) \/ \(1 - READY\)\);/);
});

test('nobody runs past a story that is still being told, and nobody is kept (Sky, 27 Dec 2026)', async () => {
  const [wheel, touch, lift, street] = ['SectionStops', 'TouchStops', 'RoutesLift.tsx', 'useStreet.ts'].map((n) => read(`components/landing/jade/${n.includes('.') ? n : `${n}.tsx`}`));
  // Only on the way down: going back up is always free, and so is everyone who asked for less movement.
  assert.match(wheel, /\|\| \(down && held\(\)\)\) return;/);
  assert.match(touch, /&& !\(dy > 0 && held\(\)\)/);
  for (const s of [lift, street]) assert.match(s, /hold\(el, !still && /);
  assert.match(street, /pos < 1 \? pos < BANK_IN/, 'on the bank it holds until the street is open and the ride has come in');
  assert.ok(Number(street.match(/BANK_IN, HOUSE_IN\] = \[([\d.]+)/)[1]) > 0.97, 'all of it, not only the opening');
  const { hold, held } = await import('../components/landing/jade/held.ts');
  const before = globalThis.document;
  const el = { dataset: {}, hasAttribute: () => 'busy' in el.dataset };
  globalThis.document = { querySelector: () => ('busy' in el.dataset ? el : null) };
  try {
    assert.equal(held(), false);
    hold(el, true, performance.now());
    assert.equal(held(), true);
    hold(el, false, performance.now());
    assert.equal(held(), false, 'and lets go when it is told');
    hold(el, true, performance.now() - 20_000);
    assert.equal(held(), false, 'on a computer that cannot keep up it lets go by itself');
  } finally {
    globalThis.document = before;
  }
});

test('the button at the end of the street becomes the desk the notes land on (Sky, 27 Dec 2026)', async () => {
  const { seedOf, SEED_OPEN, DESK } = await import('../components/landing/jade/StreetSeed.ts');
  // A button in a window of 1440 by 900, as the street has it.
  const [W, H, at] = [1440, 900, { left: 840, top: 640, width: 260, height: 60 }];
  const made = {};
  const part = (name, box) => (made[name] = { style: {}, getBoundingClientRect: () => box });
  for (const n of ['.jlw-seed-edge', '.jlw-seed', '.jlw-seed-gold']) part(n);
  part('.jlw-go', at);
  const seed = seedOf({ offsetWidth: W, offsetHeight: H, getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }), querySelector: (c) => made[c] });
  const shape = (t) => {
    seed.draw(t);
    const [top, right, bottom, left, round] = made['.jlw-seed-edge'].style.clipPath.match(/-?[\d.]+(?=px)/g).map(Number);
    return { x: (left + W - right) / 2, y: (top + H - bottom) / 2, w: W - right - left, h: H - bottom - top, round };
  };
  seed.draw(0.1);
  assert.notEqual(made['.jlw-seed'].style.visibility, 'visible', 'first only the words go');
  const [start, ball, low, open] = [0.2, 0.64, 1.16, SEED_OPEN].map(shape);
  assert.equal(made['.jlw-go'].style.visibility, 'hidden', 'one shape, never the button and the ball');
  assert.ok(Math.abs(start.x - 970) < 1 && Math.abs(start.w - at.width) < 1 && Math.abs(start.h - at.height) <= 4, 'it starts as the button');
  assert.ok(Math.abs(ball.w - ball.h) < 1 && Math.abs(ball.round * 2 - ball.w) < 1, 'it is a ball');
  assert.ok(low.y > ball.y + 40 && low.y < H, 'it falls, and stays in the window');
  for (const [x, y] of [[0, 0], [W, 0], [0, H], [W, H]]) assert.ok(Math.hypot(x - open.x, y - open.y) < open.round, `the desk covers the corner ${x},${y}`);
  seed.stop();
  assert.equal(made['.jlw-seed'].style.visibility + made['.jlw-go'].style.visibility, '', 'and nothing of it is left behind');

  const [street, touch, why, desk] = ['components/landing/jade/useStreet.ts', 'components/landing/jade/TouchStops.tsx', 'styles/jade-why.css', 'styles/jade-desk.css'].map(read);
  assert.match(why, /height: calc\(\(var\(--stops\) \+ 2\) \* var\(--screen\)\)/, 'one screen of the street lies under the notes');
  assert.match(street, /b\.height \/ \(LEGS \+ 2\)/);
  assert.match(desk, /\.jld \{[^}]*margin-top: calc\(-1 \* var\(--screen\)\)/);
  assert.match(touch, /const STOPS = '[^']*#notes'/, 'a swipe out of the street goes to the notes, no further');
  const drag = Number(touch.match(/const most = window\.innerHeight \* ([\d.]+)/)[1]);
  assert.ok(Number(street.match(/const SET_OFF = ([\d.]+)/)[1]) > drag, 'it waits until the finger has let go');
  assert.match(desk, /\.jld\[data-under\] \{ opacity: 0; pointer-events: none; \}/, 'out of sight, but the keyboard still reaches its links');
  // The notes are there without JavaScript, and for a reader who asked for less motion.
  assert.doesNotMatch(read('components/landing/jade/DeskNotes.tsx'), /data-under/);
  assert.match(street, /if \(still\) phase = 'done';/);
  assert.match(street, /under\(phase === 'wait' \|\| \(phase === 'go' && clock < SEED_OPEN\)\)/);
  // What they are called first, then the letter, the ticket, the receipt, and the coffee last.
  const lates = [/\.jld-paper \{ animation: jld-land [\d.]+s var\(--late, ([\d.]+)s\)/, /\.jld-ticket \{ --late: ([\d.]+)s/, /\.jld-receipt \{ --late: ([\d.]+)s/, /\.jld-things \{ animation: jld-land [\d.]+s ([\d.]+)s/].map((r) => Number(desk.match(r)[1]));
  assert.ok(lates[0] > 0 && lates.every((v, k) => !k || v > lates[k - 1]), lates.join(' '));
  assert.ok(DESK / 1000 >= lates[2], 'nobody goes on before the last note is on its way');
});

test('why Splash is the close of the talk: the bank, the app, Splash, and one button', async () => {
  const { default: WhyStreet } = await import('../components/landing/jade/WhyStreet.tsx');
  const page = renderToStaticMarkup(createElement(WhyStreet, { fees: { schedule: scheduleToWire(PLANNED_SCHEDULE), feesOn: false } })).replace(/&#x27;/g, "'");
  assert.equal(page.match(/<i[^>]* data-stop/g).length, 6, 'a stop for each house, one on the road between two, and one more on the Saturday');
  assert.match(page.replace(/<[^>]+>/g, ''), /It's Saturday, and my supplier ships tonight\.\s+The bank opens on Monday\./, 'both halves are in the page from the start');
  const heads = [...page.matchAll(/<h[23][^>]*>(.*?)<\/h[23]>/gs)].map((m) => m[1].replace(/<br\/?>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
  for (const q of ['Why not a bank?', 'Why not a transfer app?', 'Why Splashz?']) assert.ok(heads.includes(q), `${q} in ${heads.join(' | ')}`);
  for (const said of ['To send 10,000 dollars', '$381', '$351 to the US', '$90', '$89 to the US', '$5 or less', "Splashz fees start only after 24 hours' public notice"]) assert.ok(page.includes(said), said);
  assert.match(page, /<a href="\/signup"[^>]*>\s*Open your account now/, 'the talk ends with the way in');
  assert.doesNotMatch(page, /Wise|Airwallex/, 'an average is not the price of a company we could name');
});

test('Zeke answers on paper: every question and its whole answer are there without pressing anything', async () => {
  const { default: AskPaper } = await import('../components/landing/jade/AskPaper.tsx');
  const { landingFaq } = await import('../content/landing-faq.ts');
  const faq = landingFaq(PLANNED_SCHEDULE, { feesOn: false });
  for (const f of faq) assert.ok(f.a.includes(f.short), `the short answer is a sentence of the whole one: ${f.short}`);
  const page = renderToStaticMarkup(createElement(AskPaper, { faq })).replace(/&#x27;/g, "'").replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const f of faq) {
    assert.ok(page.includes(f.q), f.q);
    // A price list is printed as a list, a line for each price.
    for (const line of f.a.split(/\. |: | · /)) assert.ok(page.includes(line.replace(/\.$/, '').trim()), line);
  }
  const css = read('styles/jade-ask.css');
  assert.ok(css.indexOf('animation:') > css.indexOf('prefers-reduced-motion: no-preference'), 'it prints only for a reader who did not ask for less');
});

test('what goes on the ships is stablecoins only', () => {
  const kinds = [...read('components/landing/jade/HeroScene.tsx').match(/const PAID_IN[^=]*= \[([\s\S]*?)\n\];/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  assert.equal(kinds.length, 9);
  assert.deepEqual([...new Set(kinds)].sort(), ['usdc', 'usdg', 'usdt']);
});

test('three ships take turns at the quay, and each sails off whole with the coins on its deck (Sky, 27 Dec 2026)', async () => {
  const { default: HeroScene } = await import('../components/landing/jade/HeroScene.tsx');
  const { SHIPS } = await import('../components/landing/jade/HeroShips.tsx');
  const draw = (run, sent = false) => renderToStaticMarkup(createElement(HeroScene, { have: 2, say: null, open: false, sent, run }));
  const ship = (svg) => svg.slice(svg.indexOf('class="jln-ship"'), svg.indexOf('class="jln-cargo"'));
  const hull = (run) => ship(draw(run)).match(/font-size="17" font-weight="800"[^>]*>([A-Z]+)</)[1];
  assert.deepEqual([0, 1, 2, 3].map(hull), ['KINABALU', 'MEKONG', 'SELAT', 'KINABALU']);
  assert.doesNotMatch(draw(0).match(/<g class="jln-ship"[^>]*>/)[0], /data-in|data-off/, 'the first one is there when the page opens');
  assert.match(draw(1).match(/<g class="jln-ship"[^>]*>/)[0], /data-in/, 'the next one comes in');
  assert.match(draw(1, true).match(/<g class="jln-ship"[^>]*>/)[0], /data-off/);
  // Selat's house stands between us and its deck: it is drawn after the coins, those in the air and those on deck.
  const selat = SHIPS.findIndex((s) => s.key === 'selat');
  const house = renderToStaticMarkup(createElement('svg', null, createElement(SHIPS[selat].Over))).replace(/^<svg>|<\/svg>$/g, '');
  const at = draw(selat).indexOf(house);
  assert.ok(at > draw(selat).lastIndexOf('class="jln-out"') && at > draw(selat).indexOf('class="jln-cargo"'), 'a coin never covers the house');
  // And the coins lie clear of it: the house reaches back to y 300 and right to x 768, a coin is 17 wide each way.
  const { hold } = SHIPS[selat];
  assert.ok((hold.x - hold.y) * 0.866 - 17 * 1.2247 > (768 - 300) * 0.866, 'the house never covers a coin that has landed');
  // Nothing of it is drawn past the edge of the water.
  assert.match(draw(0), /<g mask="url\(#jln-lane\)"><g class="jln-ship"/);
  const css = read('styles/jade-landing-next.css');
  for (const name of ['jln-sail', 'jln-dock']) assert.ok(css.lastIndexOf('no-preference', css.indexOf(`animation: ${name}`)) > css.lastIndexOf('\n}\n', css.indexOf(`animation: ${name}`)), `${name} runs only without the setting`);
});

test('the hero says who approved and how many have', async () => {
  const { default: HeroScene } = await import('../components/landing/jade/HeroScene.tsx');
  const svg = renderToStaticMarkup(createElement(HeroScene, { have: 1, say: 0, open: false, sent: false, run: 0 }));
  for (const word of ['Wei Jie', 'One more to go', 'Nurul', 'Both said yes']) assert.ok(svg.includes(`>${word}<`), word);
  assert.equal(svg.match(/>Approved</g).length, 2);
});

test('the money in the sentence: nine logos, one dollar and one euro, and no other (Sky, 27 Dec 2026)', async () => {
  const { default: Money } = await import('../components/landing/jade/Money.tsx');
  const kinds = [...read('components/landing/jade/HeroTitle.tsx').match(/const COINS: MoneyKind\[\] = \[(.*?)\]/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual([...kinds].sort(), ['bnb', 'btc', 'eth', 'eur', 'sol', 'sui', 'usd', 'usdc', 'usde', 'usdg', 'usdt']);
  const css = read('styles/jade-hero.css');
  const drawn = Object.fromEntries(kinds.map((kind) => [kind, renderToStaticMarkup(createElement('svg', null, createElement(Money, { kind })))]));
  for (const kind of kinds) {
    assert.ok(drawn[kind].includes(`data-kind="${kind}"`), kind);
    assert.ok(css.includes(`[data-kind=${kind}]`), `${kind} has its own metal`);
    // A logo is its owner's own picture, and the file is there.
    for (const [, file] of drawn[kind].matchAll(/href="(\/jade\/[^"]+)"/g)) assert.ok(existsSync(new URL(`../public${file}`, import.meta.url)), file);
  }
  for (const words of ['UNITED STATES', 'OF AMERICA', '$1']) assert.ok(drawn.usd.includes(`>${words}<`), `the dollar says ${words}`);
  assert.equal(drawn.eur.match(/<g transform="translate\([^"]*"><path d="M0-2\.100/g).length, 12, 'the euro has twelve stars');
});

test('your own wallet: red, then green, then a tick, and the screen in the door comes on last', async () => {
  const { default: StreetScene } = await import('../components/landing/jade/StreetScene.tsx');
  const svg = renderToStaticMarkup(createElement(StreetScene, { paid: '10,000' }));
  for (const part of ['jlw-red', 'jlw-green', 'jlw-done', 'jlw-screen']) assert.ok(svg.includes(`class="${part}"`), part);
  assert.match(svg, />Success<\/text><text[^>]*>10,000 USDC</);
  const css = read('styles/jade-why.css');
  assert.doesNotMatch(svg + css, /jlw-seal/, 'our mark is not on the door any more (Sky, 27 Dec 2026)');
  const [ok] = css.match(/--ok: [\d.]+s/);
  const until = Number(read('components/landing/jade/useStreet.ts').match(/const SAFE_IN = (\d+);/)[1]);
  assert.ok(until >= Number(ok.match(/[\d.]+/)[0]) * 1000, 'nobody goes on before the light is green');
});
