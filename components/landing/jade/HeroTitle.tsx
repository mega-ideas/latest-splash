'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';

import Money, { type MoneyKind } from './Money';
import { useReduced } from './useStory';

/** What money does, and last the name. */
const WORDS = ['freely.', 'faster.', 'safer.', 'on time.', 'smarter.', 'together.', 'anywhere.', null];
/** The coin in "money" is always the next one to fall: a stablecoin or a chain's own coin, then one from somebody's pocket (Sky, 27 Dec 2026). */
const COINS: MoneyKind[] = ['usdc', 'usd', 'usdt', 'myr', 'sui', 'sgd', 'usdg', 'idr', 'bnb', 'thb', 'usde', 'php'];
/** How long one word stays, in ms. */
const STAY = 2900;

/** The letter o, as a coin. */
const O = ({ kind, role }: { kind: MoneyKind; role: 'next' | 'here' | 'gone' }) => (
  <svg className="jlh-coin" data-role={role} viewBox="-48 -50 96 100">
    <Money kind={kind} />
  </svg>
);
const Word = ({ of, was }: { of: string | null; was?: boolean }) => (
  <em data-was={was || undefined} data-name={of === null || undefined}>
    {of ?? (
      <>
        <Image src="/jade/splash-logo-white.png" alt="" width={96} height={96} />
        Splashz.
      </>
    )}
  </em>
);

/**
 * Make money move (Sky, 26 Dec 2026). The sentence does what it says: the o in
 * money is a coin, it falls into the o of move under it, and where it lands the
 * last word changes. Another coin each time. The letters are
 * plain and big: the coins are what shines. Read aloud it is one plain sentence.
 * It rests while it is off the screen, and stands still for whoever asked for
 * less motion.
 */
export default function HeroTitle() {
  const root = useRef<HTMLHeadingElement>(null);
  const still = useReduced();
  const [n, setN] = useState(0);
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    const io = new IntersectionObserver((all) => setSeen(all[all.length - 1].isIntersecting));
    io.observe(root.current!);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!seen || still) return;
    const t = window.setInterval(() => setN((v) => v + 1), STAY);
    return () => window.clearInterval(t);
  }, [seen, still]);
  const word = (k: number) => WORDS[(n + k + WORDS.length) % WORDS.length];
  const coin = (k: number) => COINS[(n + k + COINS.length) % COINS.length];
  return (
    <h1 ref={root} className="jlh" data-ran={n > 0 || undefined}>
      <span className="jl-sr">Make money move freely.</span>
      <span aria-hidden>
        <span>Make</span>
        <span>
          m<i className="jlh-o"><O key={n} kind={coin(1)} role="next" /></i>ney
        </span>
        <span>
          m<i className="jlh-o">
            {n ? <O key={`${n}-`} kind={coin(-1)} role="gone" /> : null}
            <O key={n} kind={coin(0)} role="here" />
          </i>ve
        </span>
        <span>
          {n ? <Word key={`${n}-`} of={word(-1)} was /> : null}
          <Word key={n} of={word(0)} />
        </span>
      </span>
    </h1>
  );
}
