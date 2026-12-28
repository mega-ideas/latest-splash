'use client';

import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import Image from 'next/image';

import Money, { LOGOS, type MoneyKind } from './Money';
import { useOpened } from './opened';
import { useReduced } from './useStory';

/** How money moves, and last the name. */
const WORDS = ['safely.', 'freely.', 'faster.', 'on time.', 'anywhere.', null];
/** The two o's take turns, and each time the next one of these comes. Eleven of them and no other (Sky, 27 Dec 2026). The first two are drawn in code, so they are there at once. */
const COINS: MoneyKind[] = ['usd', 'usdt', 'btc', 'usdc', 'eth', 'eur', 'usdg', 'sol', 'usde', 'sui', 'bnb'];
/** How long until the other one moves, in ms: a word stays for two of these. */
const STAY = 2100;

type Role = 'was' | 'now';
const Coin = ({ kind, role }: { kind: MoneyKind; role: Role }) => (
  <svg viewBox="-48 -50 96 100" data-role={role}>
    <Money kind={kind} />
  </svg>
);
const kindAt = (first: 0 | 1, k: number) => COINS[(first + k * 2) % COINS.length];

/** The o of move: thrown up, and it comes down as another coin. */
const Tossed = ({ k }: { k: number }) => (
  <i className="jlh-o" data-toss={k > 0 || undefined}>
    {k > 0 ? <Coin key={`${k}-`} kind={kindAt(0, k - 1)} role="was" /> : null}
    <Coin key={k} kind={kindAt(0, k)} role="now" />
  </i>
);
/** The o of money: it turns half round, and its other side is another coin. */
const Turned = ({ k }: { k: number }) => (
  <i className="jlh-o">
    <i key={k} className="jlh-turn" data-go={k > 0 || undefined}>
      <i className="jlh-rim jlh-money" data-kind={kindAt(1, k)} />
      {k > 0 ? <Coin kind={kindAt(1, k - 1)} role="was" /> : null}
      <Coin kind={kindAt(1, k)} role="now" />
    </i>
  </i>
);

/** The letters that stand beside the coin of move: they feel it land. */
const Beside = ({ k, children }: { k: number; children: ReactNode }) => (
  <span key={k} className="jlh-t" data-bump={k > 0 || undefined}>
    {children}
  </span>
);
/** The word under it. Its letters roll over one after the other, like the board at an airport. */
const Word = ({ of, role }: { of: string | null; role: Role }) => (
  <span className="jlh-word" data-role={role} data-name={of === null || undefined}>
    {of === null ? <Image src="/jade/splash-logo-white.png" alt="" width={128} height={128} className="jlh-l" /> : null}
    {[...(of ?? 'Splashz.')].map((c, i) => (
      <span key={i} className="jlh-t jlh-l" style={{ '--i': of === null ? i + 1 : i } as CSSProperties}>
        {c === ' ' ? '\u00a0' : c}
      </span>
    ))}
  </span>
);

/**
 * Move money (Sky, 27 Dec 2026), in the footer's own lettering, with the
 * harbour in front of it. The o of move is thrown up and lands as another coin,
 * and where it lands the word under it changes; then the o of money turns over.
 * Read aloud it is one plain sentence. It rests while it is off the screen, and
 * stands still for whoever asked for less motion.
 */
export default function HeroTitle() {
  const root = useRef<HTMLHeadingElement>(null);
  const still = useReduced();
  const [n, setN] = useState(0);
  const [shown, setSeen] = useState(true);
  const seen = useOpened() && shown;
  // Every logo is fetched before its coin comes in, and kept, so that no coin is ever blank.
  useEffect(() => {
    const kept = LOGOS.map((src) => Object.assign(new window.Image(), { src }));
    return () => { kept.length = 0; };
  }, []);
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
  const [toss, turn] = [Math.ceil(n / 2), Math.floor(n / 2)];
  return (
    <h1 ref={root} className="jlh">
      <span className="jl-sr">Move money safely.</span>
      <span aria-hidden>
        <b><Beside key={`M${toss}`} k={toss}>M</Beside><Tossed k={toss} /><Beside key={`v${toss}`} k={toss}>ve</Beside> </b>
        <b><span className="jlh-t">m</span><Turned k={turn} /><span className="jlh-t">ney</span></b>
      </span>
      <span aria-hidden className="jlh-line">
        {toss ? <Word key={`${toss}-`} of={WORDS[(toss - 1) % WORDS.length]} role="was" /> : null}
        <Word key={toss} of={WORDS[toss % WORDS.length]} role="now" />
      </span>
    </h1>
  );
}
