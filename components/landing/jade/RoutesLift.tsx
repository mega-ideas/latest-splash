'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import { fixedThenRate, formatRate, formatUsdcBound, priceFrom, rateRange, scheduleFromWire, type FeeScheduleWire } from '@/lib/fees/copy';
import { FEE_KIND } from '@/lib/fees/schedule';
import { bankPrice } from '@/lib/landing/bank-price';
import { COMPARED_MINOR, COMPARED_ROUTES, FEE_COMPARISON, FEE_COMPARISON_SOURCE, comparisonCost, comparisonRate } from '@/lib/landing/fee-comparison';
import { TRY_LOCAL_COINS, TRY_NETWORKS, proofFeeOf, tryPayment } from '@/lib/landing/try-it';

import { CoinMark } from './CoinMark';
import { hold } from './held';
import { MORE, TONE } from './kit';
import { Fronts, ISLAND, Moves, PITCH, type Bill } from './LiftFloors';
import { YARD, Yard, yardOf } from './LiftForklift';
import LiftScene, { CABIN, Cabin, EYE, Layer, ShaftFront, VIEW, Weight, place } from './LiftScene';
import { useArrive, useNear } from './useNow';
import { useReduced } from './useStory';
import { WhySource } from './WhySource';

import '@/styles/jade-lift.css';

const STOPS = ['Coins in', 'Business', 'Wallet', 'Bank', 'Compare'];
const LAST = STOPS.length - 1;
/**
 * The routes in the table of fees, one push of the wheel each. The last of them
 * points to the button as well, and stays for one push more, on which nothing
 * changes: the prices are to be read, not run past (Sky, 27 Dec 2026).
 */
const ROUTES = COMPARED_ROUTES.length - 1;
const HOLD = ROUTES + 1;
const NETWORKS = [...new Set([...Object.values(TRY_NETWORKS), ...TRY_LOCAL_COINS.map((c) => c.networks)].flat())];
/** The two dollars everyone knows, then a country's own money, then the rest. */
const COINS = Object.keys(TRY_NETWORKS).toSpliced(2, 0, ...TRY_LOCAL_COINS.map((c) => c.id));
/** The one payment in this picture: it rides in the lift, the shop is paid with it, and the fees are compared on it. */
const PAID = formatUsdcBound(COMPARED_MINOR);

const clamp = (v: number) => Math.min(1, Math.max(0, v));
/**
 * In seconds: one floor, what the forklift does on the ground, and the same
 * going back. The lift keeps its own time, so a push of the wheel that jumps a
 * whole screen still shows it going down (Sky, 26 Dec 2026).
 */
const [RIDE, WORK, BACK] = [1.5, 3.7, 1.2];
/** Where the page is on the lift's own track: 0 to 4 are the floors, 4 to 5 is the forklift's work. Every floor has a little rest, for whoever scrolls slowly. */
const track = (v: number) => {
  const k = Math.min(LAST - 1, Math.floor(v));
  return k + clamp((v - k - 0.1) / 0.8) * (k === LAST - 1 ? 2 : 1);
};
/** Each floor eased at both ends: a lift sets off and stops gently. */
const glide = (v: number) => {
  const k = Math.min(LAST - 1, Math.floor(v));
  const t = clamp(v - k);
  return k + t * t * (3 - 2 * t);
};
/** What a fee is in dollars, short: 5, not 5.00, but 0.25. */
const dollars = (fee: string) => `$${fee.split(' ')[0].replace(/\.00$/, '')}`;
const pct = (v: number, of: number) => `${((v / of) * 100).toFixed(3)}%`;

/**
 * Moves the building with the page. It draws straight to the page, and only
 * while the section is on the screen. React hears about it only when the floor,
 * or what is read on the last one, changes. Until the payment is unloaded, and
 * for a moment after every change in the table, nobody can go on (held.ts).
 */
function useRide(root: RefObject<HTMLElement | null>, still: boolean, near: boolean) {
  const [now, setNow] = useState({ step: 0, route: 0, look: false });
  useEffect(() => {
    if (!near) return;
    const el = root.current!;
    const [dial, stage, world, cabin, weight] = ['.jlv-dial', '.jlv-stage', '.jlv-world', '.jlv-cabin', '.jlv-weight'].map((c) => el.querySelector<HTMLElement>(c)!);
    const floors = el.querySelectorAll('.jlv-steps > li');
    const yard = yardOf(stage);
    let [raf, pos, cam, last, shown, read, wait, size] = [0, -1, 0, 0, -1, 0, 0, ''];
    let ground = { zoom: 1, across: 0, down: 0 };
    let fresh = true;
    /** Just back on the screen, the words are not laid out yet and then come in: until they stand it is all measured again now and then. */
    let [settled, again] = [0, 0];
    const words = new ResizeObserver(() => (fresh = true));
    floors.forEach((li) => words.observe(li));
    /** On the ground the camera steps back until the whole plot is in the picture, whatever the window. */
    const measure = () => {
      const box = stage.getBoundingClientRect();
      const unit = world.offsetWidth / VIEW.w;
      const words = floors[LAST].getBoundingClientRect();
      const under = words.right > box.left + 8;
      const top = (under ? ((words.bottom - box.top) * stage.offsetHeight) / box.height : 92) / unit;
      const [w, h] = [stage.offsetWidth / unit, stage.offsetHeight / unit];
      const zoom = Math.min(1.12, (w - 14) / ISLAND.w, (h - top - 14) / ISLAND.h);
      ground = { zoom, across: zoom * (VIEW.x + VIEW.w / 2 - ISLAND.x - ISLAND.w / 2), down: (top + h) / 2 - world.offsetTop / unit };
    };
    const frame = (time: number) => {
      const b = el.getBoundingClientRect();
      // Not laid out yet (a hidden page): there is no floor to be on.
      if (!b.height) {
        raf = requestAnimationFrame(frame);
        return;
      }
      // Its last screen lies under the street that follows: the lift stays on the ground.
      const v = -b.top / (b.height / (LAST + HOLD + 2));
      const to = track(Math.min(LAST, Math.max(0, v)));
      const dt = Math.min(64, time - last) / 1000;
      last = time;
      if (still || pos < 0) pos = still ? Math.round(to) : to;
      else {
        // Several floors at once go faster, so it never falls far behind.
        const far = Math.max(1, Math.abs(Math.min(to, LAST) - Math.min(pos, LAST)));
        const work = to > pos ? pos >= LAST : pos > LAST;
        const most = (dt * far) / (work ? (to > pos ? WORK : BACK) : RIDE);
        pos += Math.max(-most, Math.min(most, to - pos));
      }
      const lift = glide(Math.min(pos, LAST));
      // The camera follows the cabin, a little behind.
      cam = still || shown < 0 ? lift : cam + (lift - cam) * (1 - Math.exp(-dt / 0.16));
      const look = time < settled && time > again;
      if (look) again = time + 150;
      if (size !== `${b.width} ${b.height}`) {
        size = `${b.width} ${b.height}`;
        shown = -1;
        measure();
      } else if (look) measure();
      const g = clamp(cam - LAST + 1);
      const eye = EYE + (ISLAND.y + ISLAND.h / 2 - EYE) * g;
      world.style.transform = `translate(${pct(ground.across * g, VIEW.w)}, ${pct(ground.down * g, VIEW.h)}) scale(${(1 + (ground.zoom - 1) * g).toFixed(4)}) translateY(-${pct(cam * PITCH + eye - VIEW.y, VIEW.h)})`;
      cabin.style.transform = `translateY(${pct(lift * PITCH, CABIN.h)})`;
      weight.style.transform = `translateY(${pct(-lift * PITCH, CABIN.h)})`;
      yard(clamp(pos - LAST));
      // Set where it is used: on the section, the browser would look at the whole drawing again every frame.
      dial.style.setProperty('--ride', Math.min(pos, LAST).toFixed(3));
      // The words change when the lift is well on its way; up from the ground, when the payment is nearly back in it.
      const k = Math.min(LAST, to > pos ? Math.floor(pos + 0.6) : Math.max(Math.round(to), Math.ceil(pos - (pos > LAST - 1 ? 1.25 : 0.6))));
      const held = Math.min(HOLD, Math.max(0, Math.round(v) - LAST));
      if (held > read) wait = time + 900;
      hold(el, !still && v > LAST - 0.6 && v < LAST + HOLD + 0.4 && (pos < to - 0.02 || time < wait), time);
      if (k !== shown || fresh || look) {
        // On a phone the building starts where this floor's words end, also when those are still being laid out.
        fresh = false;
        const cut = `${Math.round(floors[k].getBoundingClientRect().bottom - stage.getBoundingClientRect().top)}px`;
        if (stage.style.getPropertyValue('--cut') !== cut) stage.style.setProperty('--cut', cut);
      }
      if (k !== shown || held !== read) {
        setNow({ step: (shown = k), route: Math.min(ROUTES, held), look: held >= ROUTES });
        read = held;
      }
      raf = requestAnimationFrame(frame);
    };
    // A busy phone can report off and on the screen together: the last word counts.
    const io = new IntersectionObserver((all) => {
      cancelAnimationFrame(raf);
      pos = shown = -1;
      settled = performance.now() + 2000;
      hold(el, false, 0);
      if (all[all.length - 1].isIntersecting) raf = requestAnimationFrame(frame);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      words.disconnect();
      cancelAnimationFrame(raf);
      hold(el, false, 0);
    };
  }, [root, still, near]);
  return now;
}

/** Figures that matter, side by side: the number first, then what it is. */
const Facts = ({ of }: { of: [string, ReactNode][] }) => (
  <dl className="jlv-facts">
    {of.map(([big, what], k) => (
      <div key={k}>
        <dt>{what}</dt>
        <dd>{big}</dd>
      </div>
    ))}
  </dl>
);

/**
 * Routes: a lift through a building (Sky, 26 Dec 2026). It stays on the screen
 * while the page scrolls, and nothing has to be pressed. Every floor is one way
 * to pay, with one price; on the ground stands what others charge, and the
 * payment itself is unloaded. Prices come from the schedule in force.
 */
export default function RoutesLift({ fees, thresholdMinor }: { fees: { schedule: FeeScheduleWire; feesOn: boolean }; thresholdMinor: string }) {
  const root = useRef<HTMLElement>(null);
  const still = useReduced();
  const here = useArrive(root);
  const near = useNear(root);
  const { step, route, look } = useRide(root, still, near);
  const q = useMemo(() => {
    const s = scheduleFromWire(fees.schedule);
    const [sui, outside] = [s[FEE_KIND.WALLET], s[FEE_KIND.CROSS_CHAIN]];
    const then = fixedThenRate(outside);
    const from = then ? formatUsdcBound(then.fromMinor) : '';
    const facts: [string, string][] = then
      ? [[formatRate(then.bps), `From ${from} USDC`], [priceFrom(sui), 'Sui wallets, any amount']]
      : [[rateRange(outside), 'To other networks'], [priceFrom(sui), 'To a Sui wallet']];
    const biz = tryPayment({ coin: 'USDC', from: 'splash', network: 'Sui', amountMinor: COMPARED_MINOR, to: 'biz' }, { schedule: s, feesOn: fees.feesOn, thresholdMinor: BigInt(thresholdMinor) });
    const [toSui, toOther] = [proofFeeOf(s, COMPARED_MINOR), proofFeeOf(s, COMPARED_MINOR, FEE_KIND.CROSS_CHAIN)];
    // One set of towers for each route in the table; ours cost the same on all of them.
    const bills: Bill[][] = COMPARED_ROUTES.map((_, r) => [
      ...FEE_COMPARISON.map((c) => ({ cost: comparisonCost(c.costBps[r]), big: `$${comparisonCost(c.costBps[r])}`, name: c.id === 'bank' ? 'BANKS' : 'APPS', tone: MORE.moon })),
      { cost: Number(toOther.split(' ')[0]), big: dollars(toOther), name: 'ANY WALLET', tone: MORE.sea, us: true },
      { cost: 0, big: biz.fee, name: 'SPLASHZ', tone: TONE.peach, us: true },
    ]);
    const ours: [string, string][] = [
      ['Splashz to any wallet', dollars(toOther)],
      // On its own line only where it costs something else.
      ...(toSui === toOther ? [] : [['Splashz to a Sui wallet', dollars(toSui)] as [string, string]]),
      ['Splashz to a Splashz business', biz.fee],
    ];
    const [big, unit] = priceFrom(sui).split(' ');
    return { biz, bills, ours, facts, big, unit, proof: then ? `For the proof, under ${from}.` : 'For the proof.', bank: bankPrice(s) };
  }, [fees, thresholdMinor]);
  const at = (k: number) => ({ 'data-now': step === k || undefined, 'data-past': step > k || undefined });
  // Someone tabbing to a link on the last floor is taken there.
  const down = () => root.current?.querySelectorAll('[data-stop]')[LAST].scrollIntoView({ behavior: 'instant' });
  return (
    <section id="routes" ref={root} className="jl-teal-glow jlv" data-last={step === LAST || undefined} data-look={look || undefined} data-in={here || undefined} data-wait={here === false || undefined} style={{ '--floors': STOPS.length, '--hold': HOLD } as CSSProperties} aria-labelledby="routes-h">
      {Array.from({ length: STOPS.length + HOLD }, (_, k) => <i key={k} data-stop style={{ '--k': k } as CSSProperties} aria-hidden />)}
      <div className="jlv-pin">
        <div className="jlv-in">
          <div className="jlv-say">
            <div className="jlv-words">
              <ol className="jlv-steps">
                <li {...at(0)}>
                  <h2 id="routes-h" className="jl-h2 jln-routes-h">
                    <span>
                      Many <em>Routes</em>,
                    </span>{' '}
                    one network.
                  </h2>
                  <div className="jlv-rest">
                    <p className="jlv-do">Bring the coin you have.</p>
                    <p className="jlv-big">{NETWORKS.length} networks</p>
                    <p className="jlv-names">{NETWORKS.join(', ')}</p>
                    <ul className="jlv-coins" aria-label="Coins you can bring">
                      {COINS.map((c) => (
                        <li key={c}>
                          <CoinMark coin={c} size={36} short />
                          <span className="sr-only">{c}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="jlv-next">Next: bank and card</p>
                  </div>
                </li>
                <li {...at(1)}>
                  <h3 className="jl-h2 jln-routes-h">
                    <span>Money lands in</span> <em>seconds</em>.
                  </h3>
                  <div className="jlv-rest">
                    <p className="jlv-do">Pay a Splashz business.</p>
                    <p className="jlv-big">{q.biz.fee}</p>
                    <Facts of={[['No fee', 'For you, and for them'], ['Any day', 'Nights, weekends and holidays too']]} />
                  </div>
                </li>
                <li {...at(2)}>
                  <h3 className="jl-h2 jln-routes-h">
                    <span>
                      Any <em>wallet</em>
                    </span>{' '}
                    they use.
                  </h3>
                  <div className="jlv-rest">
                    <p className="jlv-do">Pay any wallet.</p>
                    <p className="jlv-big">
                      {q.big} {q.unit ? <small>{q.unit}</small> : null}
                    </p>
                    <p className="jlv-plus">{q.proof}</p>
                    <Facts of={q.facts} />
                    <p className="jlv-next">Next: other networks, BNB Chain first</p>
                  </div>
                </li>
                <li {...at(3)}>
                  <h3 className="jl-h2 jln-routes-h">
                    <span>Straight to</span> their <em>bank</em>.
                  </h3>
                  <div className="jlv-rest">
                    <p className="jlv-do">Pay to ringgit or rupiah.</p>
                    <p className="jlv-big">
                      <small>From</small> {q.bank.from}
                    </p>
                    <p className="jlv-plus">Plus the off-ramp quote.</p>
                    <Facts of={[[q.bank.allIn, 'All in. It depends on the amount'], ['Q1 2027', 'Malaysia first, and Indonesia']]} />
                    <p className="jlv-next">Next: Philippines, Vietnam, Thailand, Singapore</p>
                  </div>
                </li>
                <li {...at(LAST)} onFocus={down}>
                  <h3 className="jl-h2 jln-routes-h">
                    <span>Compare</span> the <em>fees</em>.
                  </h3>
                  <div className="jlv-rest">
                    <table>
                      <caption>
                        To send {PAID} dollars <small>from {FEE_COMPARISON_SOURCE.from}</small>
                      </caption>
                      <thead>
                        <tr>
                          <td />
                          {COMPARED_ROUTES.map((r, k) => <th key={r} scope="col" data-on={route === k || undefined}>{r}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {FEE_COMPARISON.map((c) => (
                          <tr key={c.id}>
                            <th scope="row">{c.label}</th>
                            {c.costBps.map((bps, k) => (
                              <td key={COMPARED_ROUTES[k]} data-on={route === k || undefined}>
                                ${comparisonCost(bps)} <small>{comparisonRate(bps)}</small>
                              </td>
                            ))}
                          </tr>
                        ))}
                        {q.ours.map(([to, cost]) => (
                          <tr key={to} data-us>
                            <th scope="row" colSpan={COMPARED_ROUTES.length}>{to}</th>
                            <td>{cost}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="jlv-go">
                      <Link href="/signup" className="jl-btn jl-btn-peach">
                        Open an account <ArrowRight size={18} aria-hidden />
                      </Link>
                      {/* From our prices to the button */}
                      <svg className="jlv-arrow" viewBox="0 0 200 84" aria-hidden>
                        {['edge', 'ink'].map((c) => (
                          <g key={c} data-part={c}>
                            <path pathLength="1" d="M186 9C186 50 122 66 16 56" />
                            <path pathLength="1" d="M42 35L14 56L45 74" />
                          </g>
                        ))}
                      </svg>
                    </div>
                    <WhySource fees={fees} className="jlv-fine" />
                  </div>
                </li>
              </ol>
            </div>
            <div className="jlv-dial" aria-hidden>
              {STOPS.map((s, k) => <span key={s} data-now={step === k || undefined}>{s}</span>)}
            </div>
          </div>
          <div className="jlv-stage">
            {/* On the roof from the first moment, before the page can move it */}
            {near ? <div className="jlv-world" style={{ transform: `translateY(-${pct(EYE - VIEW.y, VIEW.h)})` }}>
              <LiftScene step={step} paid={PAID} bills={q.bills[route]} />
              <div className="jlv-moves">
                <Layer>
                  <Moves step={step} still={still} />
                </Layer>
              </div>
              <div className="jlv-moves">
                <Layer>
                  <Fronts />
                </Layer>
              </div>
              <div className="jlv-weight" style={place(CABIN, LAST * PITCH)}>
                <Weight />
              </div>
              <div className="jlv-cabin" style={place(CABIN)}>
                <Cabin />
              </div>
              <Layer>
                <ShaftFront />
              </Layer>
              <div className="jlv-yard" style={place(YARD, LAST * PITCH)}>
                <Yard />
              </div>
            </div> : null}
          </div>
        </div>
      </div>
    </section>
  );
}
