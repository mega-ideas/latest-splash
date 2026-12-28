'use client';

import { useEffect } from 'react';

import { held } from './held';

/** Laptops have their own rule for the wheel: SectionStops.tsx. */
const SCREENS = '(min-width: 1200px) and (min-height: 600px)';
/** Every part of the two sections that stay put while their story moves: Routes, then the street. They follow each other without a gap. */
const STOPS = '.jln main > section > [data-stop], .jln #notes';
/** What has the finger to itself. */
const OWN = 'dialog, [role="dialog"], [aria-modal="true"], .jl-nav-shell, input, textarea, select';
/** A swipe: this far in px, or this fast in px a millisecond. */
const [FAR, FAST] = [26, 0.32];
/** How long one step takes, in ms, and how much of the finger's way the page gives while it is held. */
const [STEP, GIVE] = [430, 0.24];
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * One swipe, one step, on every phone (Sky, 26 Dec 2026). A browser lets a
 * swipe run on for as long as it likes, so one could pass two floors and the
 * next none. While Routes or the street fills the screen, a swipe here moves
 * exactly one stop, whatever the size of the screen and however hard the swipe.
 * The top of the notes is the last of them: the street turns into it.
 * Above the first stop and below the last the browser scrolls as always; a
 * swipe that runs into the first stop is caught there. Tapping, zooming with
 * two fingers, menus and forms are left alone. A swipe on, while the story is
 * still being told, gives a little and comes back (held.ts).
 */
export default function TouchStops() {
  useEffect(() => {
    const screens = window.matchMedia(SCREENS);
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    const doc = document.documentElement;
    let [raf, late, was, target] = [0, 0, window.scrollY, -1];
    /** The finger, while it is ours. */
    let hold: { x: number; y: number; t: number; now: number; at: number; mine: boolean | null } | null = null;
    /** The page moves because a finger pushed it, not because a link was followed. */
    let flung = false;

    // Measured again only after something on the page has changed its height, not on every frame of a scroll.
    let known: number[] | null = null;
    const stops = () => (known ??= [...document.querySelectorAll<HTMLElement>(STOPS)].map((e) => Math.round(e.getBoundingClientRect().top + window.scrollY)));
    const grown = new ResizeObserver(() => (known = null));
    for (const e of document.querySelectorAll('.jln main > section')) grown.observe(e);
    const nearest = (all: number[], y: number) => all.reduce((best, v, k) => (Math.abs(v - y) < Math.abs(all[best] - y) ? k : best), 0);
    const put = (y: number) => window.scrollTo({ top: y, behavior: 'instant' });
    const stand = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      target = -1;
    };
    const go = (all: number[], k: number) => {
      stand();
      target = k;
      const [from, to, start] = [window.scrollY, all[k], performance.now()];
      if (calm.matches || Math.abs(to - from) < 2) {
        put(to);
        target = -1;
        return;
      }
      const frame = (time: number) => {
        const t = Math.min(1, Math.max(0, (time - start) / STEP));
        put(from + (to - from) * ease(t));
        if (t < 1) raf = requestAnimationFrame(frame);
        else stand();
      };
      raf = requestAnimationFrame(frame);
    };
    const inside = (all: number[], y: number) => all.length > 0 && y >= all[0] - 3 && y <= all[all.length - 1] + 3;

    const start = (e: TouchEvent) => {
      hold = null;
      flung = false;
      if (screens.matches || e.touches.length !== 1 || (e.target as Element).closest?.(OWN)) return;
      const all = stops();
      const y = window.scrollY;
      if (!inside(all, y)) return;
      const f = e.touches[0];
      hold = { x: f.clientX, y: f.clientY, t: e.timeStamp, now: f.clientY, at: target >= 0 ? target : nearest(all, y), mine: null };
    };
    const move = (e: TouchEvent) => {
      flung = true;
      if (!hold) return;
      const f = e.touches[0];
      if (e.touches.length > 1) {
        hold = null;
        return;
      }
      const [dx, dy] = [hold.x - f.clientX, hold.y - f.clientY];
      const all = stops();
      if (hold.mine === null) {
        // Out at either end, and sideways, the browser has it from the first moment on.
        const leaves = (hold.at === 0 && dy < 0) || (hold.at === all.length - 1 && dy > 0 && !held());
        hold.mine = Math.abs(dy) >= Math.abs(dx) && !leaves;
        if (!hold.mine) {
          stand();
          hold = null;
          return;
        }
        stand();
      }
      hold.now = f.clientY;
      // The page was busy and the browser has started without us: it is put right when the finger leaves.
      if (!e.cancelable) return;
      e.preventDefault();
      const most = window.innerHeight * 0.1;
      put(all[hold.at] + Math.max(-most, Math.min(most, dy * GIVE)));
    };
    const end = (e: TouchEvent) => {
      const h = hold;
      hold = null;
      if (!h?.mine) return;
      const all = stops();
      const dy = h.y - h.now;
      const fast = Math.abs(dy) / Math.max(1, e.timeStamp - h.t) > FAST && Math.abs(dy) > 8;
      const to = h.at + ((Math.abs(dy) > FAR || fast) && !(dy > 0 && held()) ? Math.sign(dy) : 0);
      if (!e.cancelable) kill();
      go(all, Math.min(all.length - 1, Math.max(0, to)));
    };

    /** Stops a swipe that is still running: a page that cannot scroll has no speed left. */
    const kill = () => {
      doc.style.overflow = 'hidden';
      window.setTimeout(() => (doc.style.overflow = ''), 60);
    };
    const scroll = () => {
      const [y, before] = [window.scrollY, was];
      was = y;
      if (screens.matches || hold?.mine || raf) return;
      window.clearTimeout(late);
      const all = stops();
      if (!all.length) return;
      const [first, last] = [all[0], all[all.length - 1]];
      // Running in from above, or back in from below: it stops at the first one it meets.
      if (flung && before < first - 3 && y > first + 3 && y < last) {
        kill();
        return go(all, 0);
      }
      if (flung && before > last + 3 && y < last - 3 && y > first) {
        kill();
        return go(all, all.length - 1);
      }
      // Anything else that leaves the page between two stops goes to the nearest one.
      if (inside(all, y) && Math.abs(all[nearest(all, y)] - y) > 2) late = window.setTimeout(() => !hold && !raf && go(stops(), nearest(stops(), window.scrollY)), 130);
    };

    const click = () => (flung = false);

    window.addEventListener('click', click, true);
    window.addEventListener('touchstart', start, { passive: true });
    window.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', end, { passive: true });
    window.addEventListener('touchcancel', end, { passive: true });
    window.addEventListener('scroll', scroll, { passive: true });
    return () => {
      stand();
      grown.disconnect();
      window.clearTimeout(late);
      window.removeEventListener('click', click, true);
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
      window.removeEventListener('scroll', scroll);
    };
  }, []);
  return null;
}
