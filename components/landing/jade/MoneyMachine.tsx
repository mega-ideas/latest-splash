'use client';

import { useContext, useRef, type CSSProperties } from 'react';
import Image from 'next/image';

import { formatUsdc } from '@/lib/fees/copy';

import '@/styles/jade-machine.css';

import Count from './Count';
import MachineScene from './MachineScene';
import StoryBar from './StoryBar';
import { Turn } from './turn';
import { useNear } from './useNow';
import { useStory } from './useStory';

const M = 1_000_000n;
const BEFORE = 8_280_200_000n;
const L = (n: string) => `/jade/landing/${n}.webp`;
const WAYS = [
  { title: 'Another wallet', line: 'Your coins on Tron, Solana, Ethereum and more.', who: 'Your Tron wallet', sends: '2,500.00 USDT', img: 'coin-usdt', gets: 2_494_450_000n, now: ['Moving in', 'Checking the sender', 'Turning into USDC', 'In your wallet'] },
  { title: 'An invoice', line: 'Your customer opens the link and pays.', who: 'Lumen Foods', sends: '4,200.00 USDC', img: 'coin-usdc', gets: 4_200n * M, now: ['Moving in', 'Matching the amount', 'Closing the invoice', 'In your wallet'] },
  { title: 'A Splashz business', line: 'Their owners approve, and it is on its way.', who: 'Kinabalu Trading Co.', sends: '2,975.00 USDC', img: 'splash-logo', gets: 2_975n * M, now: ['Moving in', 'Checking both sides', 'Filing the receipt', 'In your wallet'] },
  { title: 'A bank card', tag: 'Coming', line: 'Top up from a card or from your bank.', who: 'Coming', sends: 'Bank or card', img: 'icon-card-bank-topup', gets: 0n },
];
/** Wakes up, rides in, the wheels and the check, the press, down the rollers, in the wallet. Six seconds each (Sky, 26 Dec 2026). */
const RUN = [300, 1950, 920, 900, 680, 1250] as const;
const BEATS = [RUN, RUN, RUN, [2600]] as const;
/** Which of the four words on the card each part of the story is, and how long each word stays. */
const WORD = [0, 0, 1, 2, 2, 3];
const STAY = [2250, 920, 1580, 240];

/**
 * Money in, as one machine (Sky, 26 Dec 2026): four ways in, one rail, one
 * balance. It plays by itself, and is hidden from screen readers: the captions
 * under it say the same. Bank and card are not open yet, so that stand has a
 * sign on it and adds nothing. Sample names and sums. The way to money out
 * stands in the middle, between the two arms of the machine.
 */
export default function MoneyMachine() {
  const root = useRef<HTMLDivElement>(null);
  const near = useNear(root);
  const turn = useContext(Turn);
  const story = useStory(root, BEATS, turn.end);
  const { k, beat, run, reduced, playing } = story;
  const w = WAYS[k];
  const before = WAYS.slice(0, k).reduce((n, x) => n + x.gets, BEFORE);
  const landed = beat === 5;
  /** The first dollar is on the pile: the balance starts to count. */
  const adds = beat >= 4;
  const word = WORD[beat];
  return (
    <div className="jls" ref={root}>
      <div className="jlm" data-run={playing || undefined} aria-hidden>
        {near ? <MachineScene way={k} phase={beat} run={run} stacks={k + (landed ? 1 : 0)} /> : <i className="jlm-scene" />}
        <div className="jlm-card jlm-from">
          <small><b key={`${run} ${word}`}>{w.now ? w.now[word] : 'Not open yet'}</b> <span className="jlt-sample">Sample</span></small>
          <p key={k}>
            <Image src={L(w.img)} alt="" width={88} height={88} />
            <span>
              <b>{w.sends}</b>
              <small>{w.who}</small>
            </span>
          </p>
          {w.now ? (
            <i className="jlm-now" key={`n${run}`}>{STAY.map((ms, i) => <u key={i} data-on={word >= i || undefined} style={{ '--stay': `${ms}ms` } as CSSProperties} />)}</i>
          ) : null}
        </div>
        <div className="jlm-card jlm-to">
          <small>Your balance <span className="jlt-sample">Sample</span></small>
          <b>$<Count value={adds ? before + w.gets : before} still={reduced} wait={0} ms={900} /></b>
          <em data-shown={landed || undefined}>+{formatUsdc(w.gets)}</em>
        </div>
      </div>
      <div className="jlm-next">{turn.button}</div>
      <StoryBar story={story} items={WAYS.map(({ title, line, tag }) => ({ title, line, tag }))} label="Ways money comes in" />
    </div>
  );
}
