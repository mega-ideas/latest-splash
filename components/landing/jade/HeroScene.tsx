import type { CSSProperties } from 'react';

import { RECEIPT_MARK } from '@/content/rails';
import Crate, { Shade, STEEL } from './Container';
import { CraneArm, CraneHook, CraneMast, LIFT } from './HeroCrane';
import { Belts, GateIn, Hub, Lock, Say, Vault } from './HeroPieces';
import { Ship, SHIPS } from './HeroShips';
import { Checker } from './People';
import { at, Box, brand, Coin, Drum, Flat, INK, IsoDefs, Key, line, MORE, move, on, OnTop, Prism, Reach, rect, round, Tick, TONE, up, WHITE, type CoinKind, type Tone } from './kit';

const Z = 46;
const L = (n: string) => `/jade/landing/${n}`;

/** Where money comes from, along the back edge. */
const FROM = [
  ['eth', L('coin-eth.webp')],
  ['sol', L('img-logo-solana.webp')],
  ['tron', L('coin-tron.webp')],
  ['arb', L('logo-arbitrum.webp')],
  ['base', L('logo-base.webp')],
  ['sui', L('logo-sui.webp')],
] as const;
const SPOUT = FROM.map((_, k) => 58 + k * 79);
const lane = (k: number) => ({ '--a': move(78, SPOUT[k]), '--b': move(107, SPOUT[k]), '--c': move(107, 266), '--d': move(250, 266) }) as CSSProperties;

/** The tile on the proof cabinet: night on top, the keeper's own mint down its sides. */
const KEEPER: Tone = ['var(--mk-keep-0)', 'var(--mk-keep)', 'var(--mk-keep-3)'];
/** How tall a chain's block stands. */
const TILE = 14;

/** Coins on their way in: down a chain's channel, or from a paid invoice, into the pool. */
const INTO: [CoinKind, CSSProperties][] = [
  ['usdt', lane(2)],
  ['usdb', { '--a': move(218, 450), '--b': move(218, 436), '--c': move(218, 330), '--d': move(250, 290) } as CSSProperties],
  ['usdc', lane(4)],
  ['usdg', lane(0)],
];
/** A part of it goes on, from the pool to the treasury. */
const SAVE = { '--a': move(252, 206), '--b': move(206, 200), '--c': move(187, 187), '--d': move(184, 112), '--e': move(184, 74) } as CSSProperties;
/** What goes out: dollars that stay dollars, no country's own money (Sky, 27 Dec 2026). Another one on top each time. */
const PAID_IN: CoinKind[][] = [
  ['usdt', 'usdg', 'usdc'],
  ['usdc', 'usdt', 'usdg'],
  ['usdg', 'usdc', 'usdt'],
];
/** How thick a coin is: they lie on each other. */
const THICK = 8;
/**
 * The way out for coin k: from under the pool, along the belt, through the
 * door, round the bend, and up on the coins before it, on the plate.
 */
const out = (k: number) => {
  const [x, y] = [418, 266];
  const [X, Y, r] = [LIFT.x, LIFT.y, 34];
  const bend = [30, 60, 90].map((a) => (a * Math.PI) / 180).map((a) => [X - r + r * Math.sin(a), y - r + r * Math.cos(a), 0]);
  const way = [[372, y, 0], [X - r, y, 0], ...bend, [X, Y + 12, k ? k * THICK + 9 : 0], [X, Y, k * THICK]];
  return { ...Object.fromEntries(way.map(([a, b, c], i) => [`--o${i}`, move(a - x, b - y, c)])), animationDelay: `${0.45 + k * 0.42}s` } as CSSProperties;
};
/** A few short waves, along the front. */
const WAVES = ([[20, 566], [128, 580], [236, 562], [352, 582], [470, 568], [588, 584], [664, 520], [656, 440]] as const).map(([x, y]) => `M${at(x, y, -22).map((v) => v.toFixed(1)).join(' ')}q7-5 14 0t14 0`).join('');

/**
 * The hero as one place, drawn in code (Sky, 25 Dec 2026). Stablecoins run in
 * from other chains and from invoices, and gather in the business's own pool.
 * There is one way out: a steel door with the lock on its seam, and it stays
 * shut until the owners approve. Then the lock turns green, the two halves slide
 * into the wall, the money rides out and is stacked, and the crane lifts all of
 * it onto the ship (Sky, 27 Dec 2026). Decorative: the words beside it say the
 * same.
 *
 * have is how many owners have said yes, say is whose message is up.
 */
export default function HeroScene({ have, say, open, sent, run }: { have: number; say: 0 | 1 | null; open: boolean; sent: boolean; run: number }) {
  const text = { fill: INK, fontWeight: 800, fontFamily: 'inherit' };
  const paid = PAID_IN[run % PAID_IN.length];
  const { hold } = SHIPS[run % SHIPS.length];
  /** Both owners said yes, and the money is not on the ship yet. */
  const free = have === 2 && !sent;
  // Each coin is drawn twice: behind the door until it is through, and with the ship after that.
  const coins = (side: 'before' | 'after') =>
    paid.map((kind, k) => (
      <g key={k} className="jln-out" data-side={side} data-gone={sent || undefined} style={out(k)}>
        <Coin x={418} y={266} z={Z} r={17} h={THICK} kind={kind} />
      </g>
    ));
  const stack = (x: number, y: number, z: number) => paid.map((kind, k) => <Coin key={k} x={x} y={y} z={z + k * THICK} r={17} h={THICK} kind={kind} />);
  return (
    <svg className="jln-place" viewBox="-486 -80 1096 800" aria-hidden>
      <IsoDefs />
      {/* The page itself is the sea (Sky, 27 Dec 2026): the foam round the island, a few waves, and the sand it stands on */}
      <g className="jln-sea">
        <Flat plan={round(-36, -36, 700, 600, 76)} z={-22} fill={WHITE} opacity={0.16} />
        <Flat plan={round(-24, -24, 672, 572, 66)} z={-22} fill={WHITE} opacity={0.34} />
      </g>
      <path d={WAVES} fill="none" stroke={WHITE} strokeOpacity=".55" strokeWidth="2.200" strokeLinecap="round" />
      <Prism plan={round(-12, -12, 644, 544, 52)} z={-22} h={22} tone={TONE.gold} />
      <Prism plan={round(0, 0, 620, 520, 44)} h={Z} tone={MORE.pale} />
      <Belts z={Z} spouts={SPOUT} plate={LIFT} />

      {/* Chains, each on its own block, pouring in */}
      {FROM.map(([key, href], k) => (
        <g key={key} className="jln-lift">
          <g className="jln-lift-shade">
            <Flat plan={round(21, SPOUT[k] - 22, 56, 54, 13)} z={Z} fill={INK} opacity={0.2} />
          </g>
          <Reach x={14} y={SPOUT[k] - 28} z={Z} s={56} h={TILE} />
          <g className="jln-lift-up">
            <Prism plan={round(14, SPOUT[k] - 28, 56, 56, 13)} z={Z} h={TILE} tone={brand(key)} />
            <OnTop href={href} x={14} y={SPOUT[k] - 28} z={Z + TILE} s={56} k={0.74} />
          </g>
        </g>
      ))}

      {/* What is set aside: into the treasury */}
      <Vault x={150} y={24} z={Z}>
        <g className="jln-save" style={SAVE}>
          <Coin x={0} y={0} z={Z} r={11.5} h={6} kind="usdc" />
        </g>
      </Vault>

      {/* Dollars that are kept, each stack its own coin, between the treasury and the pool */}
      <Coin x={298} y={98} z={Z} r={23} h={9} n={4} kind="usdt" />
      <Coin x={344} y={70} z={Z} r={23} h={9} n={5} kind="usdc" />
      <Coin x={347} y={121} z={Z} r={23} h={9} n={3} kind="usdg" />

      {/* Coins on their way in, under the gate (moved by HeroHarbour) */}
      <GateIn z={Z}>
        {INTO.map(([kind, style], k) => (
          <g key={kind} className="jln-in" data-in={k} style={style}>
            <Coin x={0} y={0} z={Z} r={17} h={8} kind={kind} />
          </g>
        ))}
      </GateIn>

      {/* What the money buys: containers on the quay. The last one lands when the payment does. */}
      <Shade x={502} y={26} z={Z} w={108} d={94} />
      <Crate x={502} y={26} z={Z} l={108} d={44} h={45} tone={STEEL.clay} ink={INK} />
      <Crate x={502} y={76} z={Z} l={108} d={44} h={45} tone={STEEL.jade} who="mekong" />
      <Crate x={502} y={26} z={Z + 45} l={108} d={44} h={45} tone={STEEL.snow} who="selat" ink={TONE.teal[1]} />
      <g className="jln-goods" data-shown={sent || undefined}>
        <Crate x={502} y={76} z={Z + 45} l={108} d={44} h={45} tone={STEEL.gold} who="kinabalu" ink={INK} />
      </g>

      {/* The one way out: the far wall, the money, the pool it comes from, the two halves of the door, the near wall */}
      <Flat plan={rect(486, 226, 34, 110)} z={Z} fill={INK} opacity={0.1} />
      <Box x={470} y={213} z={Z} w={30} d={28} h={70} />
      <Flat plan={rect(470, 241, 28, 50)} z={Z} fill={INK} opacity={0.16} />
      {coins('before')}
      <Hub x={310} y={266} z={Z} />
      <clipPath id="jln-way-out"><rect width="50" height="75" /></clipPath>
      <g transform={on.right(498, 291, Z + 70)} clipPath="url(#jln-way-out)">
        {[0, 1].map((k) => (
          <g key={k} className="jln-leaf" data-half={k} data-open={open || undefined}>
            <clipPath id={`jln-leaf-${k}`}><rect x={k * 25} width="25" height="75" /></clipPath>
            <rect x={k * 25} width="25" height="74" fill="var(--steel-2)" {...line} strokeWidth="1.400" />
            <rect x={k * 25} width="25" height="74" fill="url(#jl-iso-fall)" opacity=".6" />
            {[4, 54].map((v) => <rect key={v} x={3.5 + k * 25} y={v} width="18" height={v === 4 ? 13 : 16} rx="2" fill="var(--steel-1)" stroke={INK} strokeOpacity=".55" strokeWidth="1" />)}
            <g clipPath={`url(#jln-leaf-${k})`}>
              <Lock x={25} y={35.5} r={14} free={free} />
            </g>
          </g>
        ))}
      </g>
      <Box x={470} y={291} z={Z} w={30} d={28} h={70} />
      {[319, 241].map((y) => (
        <g key={y} transform={on.right(500, y, Z + 70)}>
          <rect x="6" y="7" width="16" height="33" rx="8" fill={INK} stroke="var(--steel-2)" strokeWidth="1.200" />
          {[16, 31].map((v) => <circle key={v} cx="14" cy={v} r="5.400" fill={MORE.ink[0]} />)}
          <g className="jln-lamp" data-on={!free || undefined}><circle cx="14" cy="16" r="9.500" fill="var(--stop)" fillOpacity=".3" /><circle cx="14" cy="16" r="5.400" fill="var(--stop)" /></g>
          <g className="jln-lamp" data-on={free || undefined}><circle cx="14" cy="31" r="9.500" fill="var(--go)" fillOpacity=".34" /><circle cx="14" cy="31" r="5.400" fill="var(--go)" /></g>
        </g>
      ))}
      <g transform={on.left(470, 319, Z + 70)}>
        <rect x="7" y="22" width="16" height="48" rx="2.5" fill={TONE.teal[1]} {...line} strokeWidth="1.2" />
        <circle cx="19" cy="47" r="1.7" fill={TONE.gold[1]} />
      </g>
      <Box x={464} y={207} z={Z + 70} w={42} d={118} h={31} tone={TONE.teal} />
      <Box x={460} y={203} z={Z + 101} w={50} d={126} h={6} tone={TONE.gold} />
      <g transform={on.right(506, 325, Z + 101)}>
        <text x="59" y="22" textAnchor="middle" fontSize="17.5" fontWeight={800} fontFamily="inherit" fill={WHITE}>MONEY OUT</text>
      </g>

      {/* The owners' box: one lamp for each yes */}
      <Shade x={458} y={362} z={Z} w={126} d={48} />
      <Crate x={458} y={362} z={Z} l={126} d={48} h={46} tone={STEEL.night} label="APPROVAL" />
      {[0, 1].map((k) => (
        <g key={k}>
          <Drum x={490 + k * 62} y={386} z={Z + 46} r={18.5} h={6} tone={TONE.paper} />
          <Key id={`jln-key-${k}`} className="jln-key" x={490 + k * 62} y={386} z={Z + 52} r={13} h={12} on={have > k} />
        </g>
      ))}

      <Checker x={597} y={392} z={Z} have={have} />

      {/* An invoice that has been paid, beside the proof of it: money from customers, behind it onto the belt */}
      <Flat plan={rect(222, 474, 114, 26)} z={Z} fill={INK} opacity={0.12} />
      <Box x={214} y={456} z={Z} w={108} d={36} h={14} tone={TONE.teal} />
      <Box x={220} y={474} z={Z + 14} w={96} d={7} h={104} />
      <g transform={on.left(220, 481, Z + 118)}>
        <text x="10" y="20.500" fontSize="13.500" {...text}>INVOICE</text>
        {[29, 38, 47].map((y, k) => <rect key={y} x="10" y={y} width={[76, 58, 68][k]} height="4" rx="2" fill={INK} fillOpacity=".2" />)}
        <text x="10" y="72.500" fontSize="20" letterSpacing="-.6" {...text}>4,200</text>
        <rect x="10" y="79" width="50" height="18" rx="5" fill={TONE.mint[1]} stroke={INK} strokeWidth="1.2" />
        <text x="35" y="92" fontSize="11.5" textAnchor="middle" {...text}>PAID</text>
      </g>

      {/* The record of it: a cabinet with the letter of the network that keeps the receipts */}
      <Flat plan={rect(374, 440, 96, 62)} z={Z} fill={INK} opacity={0.13} />
      <Box x={356} y={424} z={Z} w={98} d={68} h={90} tone={TONE.teal} />
      <g transform={on.left(356, 492, Z + 90)}>
        <rect x="7" y="7" width="84" height="77" rx="4" fill={TONE.teal[0]} {...line} strokeWidth="1.3" />
        <rect x="14" y="14" width="70" height="25" rx="3.5" fill={WHITE} {...line} strokeWidth="1.3" />
        <text x="49" y="32.6" fontSize="17" textAnchor="middle" letterSpacing=".2" {...text}>PROOF</text>
        <rect x="20" y="50" width="50" height="7" rx="3.5" fill={INK} />
        <g className="jln-slip" data-in={sent || undefined}>
          <rect x="26" y="53.5" width="38" height="24" fill={WHITE} {...line} strokeWidth="1.2" />
          <path d="M31 61h22M31 67h28M31 73h16" stroke={INK} strokeOpacity=".4" strokeWidth="2.4" />
        </g>
        <rect x="77" y="50" width="6" height="22" rx="3" fill={TONE.gold[1]} {...line} strokeWidth="1.2" />
      </g>
      <Prism plan={round(376, 429, 58, 58, 14)} z={Z + 90} h={15} tone={KEEPER} />
      <radialGradient id="jln-keep-a" cx=".16" cy=".72" r=".5"><stop offset="0" stopColor="var(--mk-keep)" /><stop offset="1" stopColor="var(--mk-keep)" stopOpacity="0" /></radialGradient>
      <radialGradient id="jln-keep-b" cx=".72" cy=".9" r=".5"><stop offset="0" stopColor="var(--mk-keep-2)" /><stop offset="1" stopColor="var(--mk-keep-2)" stopOpacity="0" /></radialGradient>
      {['a', 'b'].map((k) => <Flat key={k} plan={round(377, 430, 56, 56, 13)} z={Z + 105} fill={`url(#jln-keep-${k})`} />)}
      <path transform={`${up(405 - 13.2, 458 + 22, Z + 105)} scale(${(44 / RECEIPT_MARK.w).toFixed(4)})`} d={RECEIPT_MARK.d} fill={WHITE} />
      <g className="jln-pop" data-shown={sent || undefined} transform={on.left(356, 492, Z + 90)}>
        <Tick x={88} y={11} r={11} />
      </g>

      {/* The crane beside the containers, the stack it takes, the ship, and what the crane moves over all of it */}
      <CraneMast z={Z} />
      <g className="jln-stack">{coins('after')}</g>
      <Ship run={run} sent={sent} berth={LIFT.y} cargo={stack(hold.x, hold.y, hold.z)} />
      <CraneHook z={Z} deck={hold} high={paid.length * THICK} load={(z) => stack(LIFT.x, LIFT.y, z)} />
      <CraneArm />

      {/* Who just approved, said from their own key */}
      <Say x={490} y={386} z={Z + 64} up={say === 0} of={0} who="Wei Jie" then="One more to go" />
      <Say x={552} y={386} z={Z + 64} up={say === 1} of={1} who="Nurul" then="Both said yes" />
    </svg>
  );
}
