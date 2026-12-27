'use client';

import { useEffect } from 'react';

/** The drawings. Their words are beside them, so nothing a screen reader or a search in the page could want is in here. */
const DRAWN = '.jln-stage, .jln-edge, .jln-panel-art[aria-hidden], .jlm, .jlv-stage, .jlw-view, .jld-art, .jld-things, .jll-art';

/**
 * A drawing that is far from the window sleeps (Sky, 26 Dec 2026: the page may
 * not lag on a phone). The browser sorts every shape on the page again for each
 * frame that anything moves, seen or not, and this page has some thirty
 * thousand. Asleep, a drawing keeps its place and its size and costs nothing;
 * it wakes most of a screen before it can be seen, as it was.
 */
export default function Asleep() {
  useEffect(() => {
    if (!CSS.supports('content-visibility', 'hidden')) return;
    const all = [...document.querySelectorAll<HTMLElement>(DRAWN)];
    /** Those that would not keep their size: they stay awake. */
    const light = new Set<Element>();
    const wake = (el: HTMLElement) => {
      el.style.removeProperty('content-visibility');
      el.style.removeProperty('contain-intrinsic-size');
    };
    const sleep = (el: HTMLElement) => {
      if (light.has(el) || el.style.contentVisibility) return;
      const before = el.getBoundingClientRect().height;
      const s = getComputedStyle(el);
      const px = (...of: string[]) => of.reduce((sum, k) => sum + (parseFloat(s.getPropertyValue(k)) || 0), 0);
      const inner = s.boxSizing === 'border-box';
      const w = px('width') - (inner ? px('padding-left', 'padding-right', 'border-left-width', 'border-right-width') : 0);
      const h = px('height') - (inner ? px('padding-top', 'padding-bottom', 'border-top-width', 'border-bottom-width') : 0);
      el.style.setProperty('contain-intrinsic-size', `${w}px ${h}px`);
      el.style.setProperty('content-visibility', 'hidden');
      if (Math.abs(el.getBoundingClientRect().height - before) < 1) return;
      light.add(el);
      wake(el);
    };
    const io = new IntersectionObserver((seen) => seen.forEach((e) => (e.isIntersecting ? wake : sleep)(e.target as HTMLElement)), { rootMargin: '80% 0px' });
    const watch = () => all.forEach((el) => io.observe(el));
    watch();
    // A window of another width is another layout: everyone up, and to bed again.
    let width = window.innerWidth;
    const resize = () => {
      if (window.innerWidth === width) return;
      width = window.innerWidth;
      io.disconnect();
      all.forEach(wake);
      light.clear();
      watch();
    };
    window.addEventListener('resize', resize);
    return () => {
      io.disconnect();
      window.removeEventListener('resize', resize);
      all.forEach(wake);
    };
  }, []);
  return null;
}
