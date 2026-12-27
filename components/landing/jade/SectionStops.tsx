'use client';

import { useEffect } from 'react';

import { held } from './held';

/** Where the sections are one screen tall: the same line as in styles/jade-landing-next.css. */
const SCREENS = '(min-width: 1200px) and (min-height: 600px)';
/** One stop for each section. A section that stays put while its story moves has a stop for each part instead. */
const STOPS = '.jln main > section:not(:has(> [data-stop])), .jln main > section > [data-stop], .jln > footer';
/** Wheel events closer together than this are one push of the hand (or the glide after it), in ms. */
const PAUSE = 160;

/** Whether something between the pointer and the page scrolls by itself in this direction: a menu, a list, a window on top. */
function scrollsInside(from: EventTarget | null, down: boolean) {
  for (let el = from instanceof Element ? from : null; el && el !== document.body; el = el.parentElement) {
    if (el.matches('dialog, [role="dialog"], [aria-modal="true"]')) return true;
    if (el.scrollHeight <= el.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
    if (down ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0) return true;
  }
  return false;
}

/**
 * One push of the wheel, one section (Sky, 25 Dec 2026). The stops themselves
 * are CSS scroll snapping; but Chrome goes back to where it was unless a push
 * covers half the window, so a gentle one never got anywhere. A section longer
 * than the window scrolls normally until its end, and a story that is still
 * being told is not left halfway (held.ts). Keys, touch, the scroll bar
 * and the menu links are left to the browser.
 */
export default function SectionStops() {
  useEffect(() => {
    const screens = window.matchMedia(SCREENS);
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    let last = 0;
    let size = 0;
    let moving = 0;
    const arrived = () => {
      window.clearTimeout(moving);
      moving = 0;
    };

    const wheel = (e: WheelEvent) => {
      if (!screens.matches || e.defaultPrevented || e.ctrlKey || e.shiftKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const down = e.deltaY > 0;
      if (scrollsInside(e.target, down)) return;

      const stops = [...document.querySelectorAll<HTMLElement>(STOPS)];
      const footer = stops.length - 1;
      const box = stops.map((s) => s.getBoundingClientRect());
      const high = window.innerHeight;
      const here = box.findLastIndex((b) => b.top <= 2);
      const longer = here >= 0 && box[here].height > high + 4;
      // Inside a section longer than the window: the wheel does what it always does.
      if (longer && !moving && (down ? box[here].bottom > high + 2 : box[here].top < -2 && box[here].bottom > high - 2)) return;
      const to = down ? here + 1 : box.findLastIndex((b, k) => k < footer && b.top < -2);
      if (to < 0 || to > footer || (down && to === footer && box[footer].bottom <= high + 2)) return;

      e.preventDefault();
      const now = Math.abs(e.deltaY);
      // A new push: after a pause, or a wheel still being turned. The glide after a swipe only gets weaker.
      const push = e.timeStamp - last > PAUSE || (now >= 90 && now >= size);
      last = e.timeStamp;
      size = now;
      if (moving || !push || (down && held())) return;
      moving = window.setTimeout(arrived, 1100);
      const end = to === footer || (!down && box[to].height > high + 4);
      stops[to].scrollIntoView({ block: end ? 'end' : 'start', behavior: calm.matches ? 'instant' : 'smooth' });
    };

    // The stops in the styles are for this page only, so the page says it is here.
    const root = document.documentElement;
    root.dataset.landing = '';
    window.addEventListener('wheel', wheel, { passive: false });
    document.addEventListener('scrollend', arrived);
    return () => {
      delete root.dataset.landing;
      window.clearTimeout(moving);
      window.removeEventListener('wheel', wheel);
      document.removeEventListener('scrollend', arrived);
    };
  }, []);
  return null;
}
