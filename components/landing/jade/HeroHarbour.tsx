'use client';

import { useEffect, useRef, useState } from 'react';

import HeroScene from './HeroScene';
import { useOpened } from './opened';
import { useReduced } from './useStory';

/**
 * One payment, from start to end, and how long each part stays: waiting, Wei
 * Jie says yes, the message goes, Nurul says yes, the message goes, the money
 * rides out and the crane sets it on deck (as long as --lift in
 * styles/jade-hero.css), it has arrived and the ship sails off with it. The next
 * one comes in while the owners read the next payment.
 */
const BEATS = [2000, 2400, 500, 2400, 420, 6000, 4300];
const LAST = BEATS.length - 1;

/**
 * The hero's picture plays by itself (Sky, 26 Dec 2026): each owner's key goes
 * down, a message says who approved, and once both have, the door opens, the
 * money rides out, the crane lifts it onto the ship and it sails, in another
 * coin each time. The door shuts behind it. There is nothing to press. It
 * waits while it is off the screen, and under reduced motion it stands still
 * with the payment made.
 */
export default function HeroHarbour() {
  const [{ beat, run }, set] = useState({ beat: 0, run: 0 });
  const [shown, setSeen] = useState(false);
  const seen = useOpened() && shown;
  const reduced = useReduced();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver((all) => setSeen(all[all.length - 1].isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!seen || reduced) return;
    const t = window.setTimeout(() => set((v) => (v.beat === LAST ? { beat: 0, run: v.run + 1 } : { ...v, beat: v.beat + 1 })), BEATS[beat]);
    return () => window.clearTimeout(t);
  }, [seen, reduced, beat]);

  const now = reduced ? LAST : beat;
  return (
    <div ref={root} className="jln-harbour" data-open={now >= 5 || undefined} data-sent={now === LAST || undefined} data-play={(seen && !reduced) || undefined}>
      <p className="jl-sr">In the picture, two owners approve a payment, one after the other. Then the door opens, and a crane lifts the money onto a ship.</p>
      <div className="jln-stage">
        <HeroScene have={now >= 3 ? 2 : now >= 1 ? 1 : 0} say={now === 1 ? 0 : now === 3 ? 1 : null} open={now === 5} sent={now === LAST} run={run} />
      </div>
    </div>
  );
}
