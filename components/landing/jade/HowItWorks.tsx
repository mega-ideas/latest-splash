'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';

import '@/styles/jade-landing-d.css';

import MoneyOut, { type MoneyOutProps } from './MoneyOut';
import SplashCoin from './SplashCoin';

type Face = 'in' | 'out';

/** The coin while it turns, in the page's own pixels; the coin on a button is half that. */
const COIN = 128;
const SMALL = 64;
/** Milliseconds: the container closes, the coin turns, it goes home, the other side opens. */
const CLOSE = 440;
const SPIN = 820;
const HOME = 560;
const OPEN = 620;

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * How it works, as one container with two sides (Sky, 25 Dec 2026): money in,
 * teal, and money out, white. The Splash coin on the container is the button.
 * Pressed, the container closes into a circle, the coin lands on it, turns
 * once, goes to the side it belongs to, and the other side opens.
 *
 * Every animation is a finite Web Animation that is cancelled at the end, so
 * the page is always simply on one side: a stopped or missed animation leaves
 * nothing half drawn. A press during the turn skips to its end, and with
 * reduced motion the sides swap at once.
 */
export default function HowItWorks({ inHead, inBody, moneyOut, turn, name }: { inHead: ReactNode; inBody: ReactNode; moneyOut: MoneyOutProps; turn?: Record<Face, ReactNode>; name?: ReactNode }) {
  const [face, setFace] = useState<Face>('in');
  const [busy, setBusy] = useState(false);
  const section = useRef<HTMLElement>(null);
  const veil = useRef<HTMLDivElement>(null);
  const flyer = useRef<HTMLDivElement>(null);
  const shown = useRef<Face>('in');
  const live = useRef<Animation[]>([]);
  const run = useRef(0);
  /** Ends the turn at once, on the side it was going to. */
  const skip = useRef<(() => void) | null>(null);

  const go = useCallback(async (to: Face, byHand: boolean) => {
    const el = section.current;
    const cover = veil.current;
    const coin = flyer.current;
    if (!el || !cover || !coin) return;
    const id = ++run.current;
    const stop = () => {
      live.current.forEach((a) => a.cancel());
      live.current = [];
    };
    stop();
    if (shown.current === to) {
      skip.current = null;
      return setBusy(false);
    }

    const side = (f: Face) => el.querySelector<HTMLElement>(`[data-side="${f}"]`)!;
    const button = (f: Face) => side(f).querySelector<HTMLElement>('[data-turn]')!;
    const show = () => {
      shown.current = to;
      flushSync(() => setFace(to));
      // On a phone a side can be longer than the screen, so the next one starts from its top.
      if (el.getBoundingClientRect().top < -4) el.scrollIntoView({ block: 'start', behavior: 'instant' });
    };
    const land = () => {
      if (byHand) button(to).focus({ preventScroll: true });
    };
    const rest = () => {
      stop();
      skip.current = null;
      // The sides are inert while they turn, so the coin can only take the focus once it is over.
      flushSync(() => setBusy(false));
      land();
    };
    if (still()) {
      show();
      return rest();
    }

    // The landing is zoomed to fit laptops (styles/fit.css), so everything is measured in the section's own pixels.
    const at = () => {
      const s = el.getBoundingClientRect();
      const k = s.width / el.offsetWidth || 1;
      return { s, k, x: (v: number) => (v - s.left) / k, y: (v: number) => (v - s.top) / k };
    };
    /** The middle of the part of a side you can see, and the clip that leaves only the coin's circle there. */
    const middle = (f: Face) => {
      const { k, x, y } = at();
      const r = side(f).getBoundingClientRect();
      const w = r.width / k;
      const h = r.height / k;
      const room = COIN * k;
      const top = Math.min(r.bottom - room, Math.max(r.top + room, (Math.max(r.top, 0) + Math.min(r.bottom, window.innerHeight)) / 2));
      const cx = w / 2;
      const cy = (top - r.top) / k;
      const R = COIN / 2 - 4;
      return {
        x: x(r.left) + cx,
        y: y(top),
        dot: `inset(${cy - R}px ${w - cx - R}px ${h - cy - R}px ${cx - R}px round ${R}px)`,
        whole: 'inset(-22px -22px -22px -22px round 46px)',
      };
    };
    const homeOf = (f: Face) => {
      const { x, y } = at();
      const r = button(f).querySelector('.jlt-coin')!.getBoundingClientRect();
      return { x: x(r.left + r.width / 2), y: y(r.top + r.height / 2) };
    };
    const play = (e: Element, frames: Keyframe[], duration: number, easing: string, delay = 0) => {
      const a = e.animate(frames, { duration, easing, delay, fill: 'both' });
      live.current.push(a);
      return a.finished;
    };
    const put = (p: { x: number; y: number }, scale: number, lift = 0) => `translate(${p.x}px, ${p.y - lift}px) translate(-50%, -50%) scale(${scale})`;
    const half = SMALL / COIN;

    setBusy(true);
    skip.current = () => {
      run.current++;
      if (shown.current !== to) show();
      rest();
    };
    try {
      const old = side(shown.current);
      const from = homeOf(shown.current);
      const a = middle(shown.current);
      const mid = { x: (from.x + a.x) / 2, y: (from.y + a.y) / 2 };
      // 1. The container closes into a circle while the coin flies from its button to the middle and lands on it.
      await Promise.all([
        play(old, [{ clipPath: a.whole }, { clipPath: a.dot }], CLOSE, 'cubic-bezier(.6,0,.7,.5)'),
        play(cover, [{ opacity: 0, clipPath: a.whole }, { opacity: 0.96, offset: 0.7 }, { opacity: 1, clipPath: a.dot }], CLOSE, 'cubic-bezier(.6,0,.7,.5)'),
        play(coin, [{ opacity: 1, transform: put(from, half) }, { opacity: 1, transform: put(mid, 0.8, 34), offset: 0.55 }, { opacity: 1, transform: put(a, 1) }], CLOSE, 'cubic-bezier(.5,0,.4,1)'),
      ]);
      if (run.current !== id) return;

      show();
      const b = middle(to);
      const home = homeOf(to);
      const next = side(to);
      const turn = to === 'out' ? 360 : -360;
      const body = coin.querySelector('.jlt-coin-body')!;
      const before = live.current;
      live.current = [];
      // 2. Alone on the page, it turns once with a small hop, then rolls to its side. The other side opens as it leaves.
      const leave = SPIN - 330;
      const second = [
        play(body, [{ transform: 'translateY(0) rotateY(0deg)' }, { transform: `translateY(-26px) rotateY(${turn / 2}deg)`, offset: 0.42 }, { transform: `translateY(0) rotateY(${turn}deg)` }], SPIN, 'cubic-bezier(.4,.05,.3,1)'),
        play(coin, [{ opacity: 1, transform: put(b, 1) }, { opacity: 1, transform: put(home, half) }], HOME, 'cubic-bezier(.55,0,.2,1)', leave),
        play(next, [{ opacity: 0, clipPath: b.dot }, { opacity: 1, clipPath: b.dot, offset: 0.001 }, { opacity: 1, clipPath: b.whole }], OPEN, 'cubic-bezier(.3,.7,.2,1)', leave + 90),
      ];
      // The new ones already hold every part in place, so the first three can go.
      before.forEach((x) => x.cancel());
      await Promise.all(second);
    } catch {
      /* a newer turn took over */
    } finally {
      if (run.current === id) rest();
    }
  }, []);

  const stopAll = useCallback(() => {
    run.current++;
    live.current.forEach((a) => a.cancel());
    live.current = [];
  }, []);

  useEffect(() => {
    // Links to #how-out open money out; the section itself is #how.
    const read = () => {
      if (window.location.hash === '#how-out') void go('out', false);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => {
      window.removeEventListener('hashchange', read);
      stopAll();
    };
  }, [go, stopAll]);

  const on = (f: Face) => ({ 'data-side': f, 'data-on': face === f || undefined, inert: face !== f || busy });
  return (
    <section id="how" ref={section} className="jl-paper jlt" aria-label="How it works" data-face={face} data-busy={busy || undefined} onPointerDown={() => skip.current?.()}>
      <span id="how-out" className="jlt-spot" aria-hidden />
      {name}
      <div className="jlt-stack">
        <div {...on('in')} className="jlt-side jlt-in jl-teal-glow" role="group" aria-labelledby="how-h">
          <div className="jl-wrap jlt-pad">
            <div className="jlt-head">
              {inHead}
              <button type="button" data-turn className="jlt-turn jlt-turn-out" onClick={() => void go('out', true)}>
                <span className="jlt-turn-label">
                  {turn?.in ?? (
                    <>
                      Next: money out <ArrowRight size={18} aria-hidden />
                    </>
                  )}
                </span>
                <SplashCoin size={SMALL} />
              </button>
            </div>
            {inBody}
          </div>
        </div>
        <div {...on('out')} className="jlt-side jlt-out" role="group" aria-labelledby="how-out-h">
          <div className="jl-wrap jlt-pad">
            <div className="jlt-head">
              <button type="button" data-turn className="jlt-turn jlt-turn-in" onClick={() => void go('in', true)}>
                <SplashCoin size={SMALL} />
                <span className="jlt-turn-label">
                  {turn?.out ?? (
                    <>
                      <ArrowLeft size={18} aria-hidden /> Back to money in
                    </>
                  )}
                </span>
              </button>
              <div className="jlt-title">
                <h2 id="how-out-h" className="jl-h2">
                  One payment. Every step in view.
                </h2>
                <p className="jlt-lede">Pick a bill and take it all the way to the receipt.</p>
              </div>
            </div>
            <MoneyOut {...moneyOut} active={face === 'out' && !busy} />
          </div>
        </div>
        <div ref={veil} className="jlt-veil" aria-hidden />
      </div>
      <div ref={flyer} className="jlt-fly" aria-hidden>
        <SplashCoin size={COIN} />
      </div>
    </section>
  );
}
