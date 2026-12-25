'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Fingerprint, RotateCcw } from 'lucide-react';

import HeroScene from './HeroScene';

const OWNERS = [
  { initials: 'WJ', name: 'Wei Jie' },
  { initials: 'NA', name: 'Nurul' },
] as const;

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How many times it plays by itself for people who only look. */
const TURNS = 3;

/**
 * The hero's picture you can use (Sky, 25 Dec 2026): two owners approve a
 * sample payment, the gate opens and the money sails, in another coin each
 * time. It plays a few times by itself, and stops for good at the first press.
 */
export default function HeroHarbour() {
  const [have, setHave] = useState(0);
  const [sent, setSent] = useState(false);
  const [run, setRun] = useState(0);
  const [byHand, setByHand] = useState(false);
  const [seen, setSeen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // The gate opens with the second yes; the money needs a moment to reach the ship.
  useEffect(() => {
    if (have < 2 || sent) return;
    const t = window.setTimeout(() => setSent(true), still() ? 0 : 3500);
    return () => window.clearTimeout(t);
  }, [have, sent]);

  useEffect(() => {
    if (byHand || !seen || have >= 2 || still()) return;
    const t = window.setTimeout(() => setHave((v) => v + 1), have === 0 ? 3200 : 1900);
    return () => window.clearTimeout(t);
  }, [byHand, seen, have]);

  const restart = () => {
    setHave(0);
    setSent(false);
    setRun((v) => v + 1);
  };
  useEffect(() => {
    if (byHand || !seen || !sent || run >= TURNS - 1 || still()) return;
    const t = window.setTimeout(restart, 4800);
    return () => window.clearTimeout(t);
  }, [byHand, seen, sent, run]);

  const press = (k: number) => {
    setByHand(true);
    if (have === k) setHave(k + 1);
  };
  const again = () => {
    setByHand(true);
    restart();
  };

  const line = have === 0 ? 'Two owners must say yes' : have === 1 ? 'One more yes' : sent ? 'Sent. The receipt is filed.' : 'The gate is open';

  return (
    <div ref={root} className="jln-harbour" data-have={have} data-sent={sent || undefined} data-play={seen || undefined}>
      <div className="jln-stage">
        <HeroScene have={have} sent={sent} run={run} />
      </div>
      <div className="jl-card jln-ask" role="group" aria-label="A sample payment">
        <div className="jln-ask-top">
          <span>
            <small>Steel order, to Kinabalu Trading Co.</small>
            <b>
              26,500<i>.00 USDC</i>
            </b>
          </span>
          <span className="jln-sample">Sample</span>
        </div>
        <p className="jln-ask-line" aria-live={byHand ? 'polite' : 'off'}>
          {line}
        </p>
        {sent ? (
          <button type="button" className="jl-btn jl-btn-white jln-again" onClick={again}>
            <RotateCcw size={16} aria-hidden /> Do it again
          </button>
        ) : (
          <div className="jln-yes">
            {OWNERS.map((o, k) => (
              <button key={o.name} type="button" className="jl-btn jl-btn-gold" data-done={have > k || undefined} disabled={have !== k} onClick={() => press(k)}>
                {have > k ? <Check size={17} aria-hidden /> : <Fingerprint size={17} aria-hidden />}
                {have > k ? `${o.name} said yes` : `Approve as ${o.name}`}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
