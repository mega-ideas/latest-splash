import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';

/*
 * Which section is on the screen, and whether the page is moving (Sky, 26 Dec
 * 2026). One quiet listener for the whole landing; the menu bar and the tab on
 * the edge both read it. React hears about it only when one of the two changes.
 */
const SECTIONS = [
  ['top', '#top', 'Splashz'],
  ['product', '#product', 'Product'],
  ['how', '#how', 'How it works'],
  ['routes', '#routes', 'Routes'],
  ['why', '#why', 'Why Splashz'],
  ['notes', '#notes', 'Notes'],
  ['faq', '#faq', 'Questions'],
  ['cta', '#cta', 'Get started'],
] as const;
export type SectionId = (typeof SECTIONS)[number][0];
export const nameOf = (id: SectionId) => SECTIONS.find((s) => s[0] === id)![2];
/** How long the page has to stand still before it counts as stopped, in ms. */
const REST = 700;

type Now = { id: SectionId; moving: boolean };
const START: Now = { id: 'top', moving: true };
let now = START;
const heard = new Set<() => void>();
const set = (next: Now) => {
  if (next.id === now.id && next.moving === now.moving) return;
  now = next;
  heard.forEach((cb) => cb());
};
const find = (): SectionId => {
  const line = window.innerHeight * 0.45;
  let id: SectionId = 'top';
  for (const [k, q] of SECTIONS) if ((document.querySelector(q)?.getBoundingClientRect().top ?? Infinity) <= line) id = k;
  return id;
};
let [raf, late] = [0, 0];
const onScroll = () => {
  window.clearTimeout(late);
  late = window.setTimeout(() => set({ id: find(), moving: false }), REST);
  raf ||= requestAnimationFrame(() => {
    raf = 0;
    set({ id: find(), moving: true });
  });
};
function subscribe(cb: () => void) {
  if (!heard.size) {
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }
  heard.add(cb);
  return () => {
    heard.delete(cb);
    if (heard.size) return;
    window.removeEventListener('scroll', onScroll);
    window.clearTimeout(late);
    cancelAnimationFrame(raf);
    raf = 0;
  };
}
export const useNow = () => useSyncExternalStore(subscribe, () => now, () => START);

/**
 * True once the element is about to be needed: one and a half screens away, or
 * when the page has been loaded for a while and has nothing else to do. The big
 * drawings wait for it, so the page itself opens fast.
 */
/** Drawings nobody is near yet are made one at a time, while the page is standing still. */
const line: (() => void)[] = [];
/** Every drawing that is not made yet. */
const undrawn = new Set<() => void>();
/** Makes them all, one at a time so the page keeps answering: behind the opening screen (Opening.tsx). */
export async function drawAll(stopped: () => boolean) {
  while (undrawn.size && !stopped()) {
    const [go] = undrawn;
    undrawn.delete(go);
    go();
    await new Promise((done) => window.setTimeout(done, 16));
  }
}
function next() {
  window.setTimeout(() => {
    if (!now.moving) line.shift()?.();
    if (line.length) next();
  }, 400);
}

export function useNear(root: RefObject<Element | null>, margin = '150% 0px') {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near || !root.current) return;
    const go = () => setNear(true);
    undrawn.add(go);
    const io = new IntersectionObserver((all) => all.some((e) => e.isIntersecting) && go(), { rootMargin: margin });
    io.observe(root.current);
    const later = window.setTimeout(() => line.push(go) === 1 && next(), 2500);
    return () => {
      io.disconnect();
      undrawn.delete(go);
      window.clearTimeout(later);
      if (line.includes(go)) line.splice(line.indexOf(go), 1);
    };
  }, [root, near, margin]);
  return near;
}

/**
 * Whether a section has arrived: undefined until the page runs, false while it
 * waits below the window, true from the moment half a window of it shows. It
 * goes back to false when it is below again, so what it does on arrival happens
 * every time someone comes down to it, and never when they come back up.
 */
export function useArrive(root: RefObject<Element | null>) {
  const [here, setHere] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (all) => {
        const e = all[all.length - 1];
        if (e.intersectionRect.height >= Math.min(window.innerHeight * 0.5, e.boundingClientRect.height * 0.6)) setHere(true);
        else if (!e.isIntersecting && e.boundingClientRect.top > 0) setHere(false);
        else if (e.boundingClientRect.top < 0) setHere(true);
      },
      { threshold: Array.from({ length: 21 }, (_, k) => k / 20) },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [root]);
  return here;
}
