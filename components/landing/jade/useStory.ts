import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';

const REDUCED = '(prefers-reduced-motion: reduce)';
function subscribe(cb: () => void) {
  const mq = window.matchMedia(REDUCED);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}
/** True when the reader has asked for less motion. */
export const useReduced = () =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );

/** By then the container has closed over the picture, in ms. */
const GONE = 900;

/**
 * A few short stories that play one after the other by themselves (Sky,
 * 26 Dec 2026). `beats` is how long each part of each story stays, in
 * milliseconds. They wait while they are off the screen, while money out is
 * showing, and while paused. Under reduced motion nothing plays, and the story
 * picked stands at its end. `end` is asked when the last one is over: if it
 * takes the visitor somewhere else, the first story waits until that is done.
 */
export function useStory(root: RefObject<HTMLElement | null>, beats: readonly (readonly number[])[], end?: () => boolean) {
  const [{ k, beat, run }, set] = useState({ k: 0, beat: 0, run: 0 });
  const [paused, setPaused] = useState(false);
  const [seen, setSeen] = useState(false);
  const [away, setAway] = useState(false);
  const reduced = useReduced();
  const playing = seen && !away && !paused && !reduced;

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver((all) => setSeen(all[all.length - 1].isIntersecting), { threshold: 0.4 });
    io.observe(el);
    // The side it stands on is inert while the container turns, and while money out is showing.
    const side = el.closest<HTMLElement>('[data-side]');
    const mo = new MutationObserver(() => setAway(Boolean(side?.inert)));
    if (side) mo.observe(side, { attributes: true, attributeFilter: ['inert'] });
    return () => {
      io.disconnect();
      mo.disconnect();
    };
  }, [root]);

  const ms = beats[k][beat];
  /** When the part before this one was due to end. Each part is timed from there, so small delays do not add up. */
  const due = useRef(0);
  useEffect(() => {
    if (!playing) {
      due.current = 0;
      return;
    }
    const now = performance.now();
    // Just started, or far behind (the tab was asleep): count from now.
    const from = now - due.current < 400 ? due.current : now;
    due.current = from + ms;
    const next = () => set((v) => (v.beat + 1 < beats[v.k].length ? { ...v, beat: v.beat + 1 } : { k: (v.k + 1) % beats.length, beat: 0, run: v.run + 1 }));
    const over = k === beats.length - 1 && beat === beats[k].length - 1;
    const t = window.setTimeout(() => (over && end?.() ? window.setTimeout(next, GONE) : next()), Math.max(0, due.current - now));
    return () => window.clearTimeout(t);
  }, [playing, k, beat, run, ms, beats, end]);

  return {
    k,
    beat: reduced ? beats[k].length - 1 : beat,
    /** Changes each time a story starts, so its animations start again. */
    run,
    reduced,
    playing,
    paused,
    /** How long the story lasts, for the line that fills. */
    length: beats[k].reduce((a, b) => a + b, 0),
    jump: (to: number) => {
      due.current = 0;
      set((v) => ({ k: to, beat: 0, run: v.run + 1 }));
    },
    toggle: () => setPaused((v) => !v),
  };
}
export type Story = ReturnType<typeof useStory>;
