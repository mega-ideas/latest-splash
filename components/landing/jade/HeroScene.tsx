import type { CSSProperties } from 'react';

import { at, Box, brand, Canals, Coin, Crate, Drum, Flat, INK, IsoDefs, line, MORE, move, on, OnTop, Prism, RaisedMark, Reach, rect, round, Tick, TONE, up, WHITE, type CoinKind } from './kit';

const Z = 46;
const L = (n: string) => `/jade/landing/${n}`;

/** Where money comes from, along the back edge. */
const FROM = [
  ['eth', L('coin-eth.webp')],
  ['sol', L('img-logo-solana.webp')],
  ['tron', L('coin-tron.webp')],
  ['arb', L('logo-arbitrum.webp')],
  ['base', L('logo-base.webp')],
  ['near', L('logo-near.webp')],
] as const;
const SPOUT = FROM.map((_, k) => 58 + k * 79);
const lane = (k: number) => ({ '--a': move(78, SPOUT[k]), '--b': move(107, SPOUT[k]), '--c': move(107, 266), '--d': move(250, 266) }) as CSSProperties;

/** Coins on their way in: down a chain's channel, or from a paid invoice, into the pool. */
const INTO: [CoinKind, CSSProperties][] = [
  ['usdt', lane(2)],
  ['usdb', { '--a': move(310, 88), '--b': move(310, 98), '--c': move(310, 140), '--d': move(310, 206) } as CSSProperties],
  ['usdc', lane(4)],
  ['usdg', lane(0)],
];
/** What goes out changes every time: the payee picks what they are paid in. */
const PAID_IN: CoinKind[][] = [
  ['usdc', 'php', 'usdc'],
  ['php', 'usdt', 'idr'],
  ['idr', 'usdc', 'php'],
];
/** The way out: from the pool to the gate, through it, to the edge, a hop, on the ship. */
const OUT = { '--o0': move(0, 0), '--o1': move(62, 0), '--o2': move(188, 0), '--o3': move(256, 14, 40), '--o4': move(316, 42, -19) } as CSSProperties;

/**
 * The hero as one place, drawn in code (Sky, 25 Dec 2026). Stablecoins run in
 * from other chains and from invoices, and gather in the business's own pool.
 * There is one way out, and it stays shut until the owners approve. Decorative:
 * the words beside it and the ticket say the same.
 */
export default function HeroScene({ have, sent, run }: { have: number; sent: boolean; run: number }) {
  const open = have > 1;
  const text = { fill: INK, fontWeight: 800, fontFamily: 'inherit' };
  const paid = PAID_IN[run % PAID_IN.length];
  // Each coin is drawn twice: behind the gate until it is through, in front of everything after.
  const out = (side: 'before' | 'after') =>
    paid.map((kind, k) => (
      <g key={k} className="jln-out" data-side={side} data-gone={sent || undefined} style={{ ...OUT, animationDelay: `${0.25 + k * 0.46}s` }}>
        <Coin x={418} y={266} z={Z - 6} r={17} h={8} kind={kind} />
      </g>
    ));
  return (
    <svg className="jln-place" viewBox="-486 -84 1096 712" aria-hidden>
      <IsoDefs />
      {/* The sea round the island */}
      <g className="jln-sea">
        <Flat plan={round(-52, -52, 730, 630, 90)} z={-22} fill="var(--iso-water-2)" opacity={0.16} />
        <Flat plan={round(-26, -26, 676, 576, 70)} z={-22} fill="var(--iso-water-1)" opacity={0.24} />
      </g>
      <Prism plan={round(-12, -12, 644, 544, 52)} z={-22} h={22} tone={MORE.deep} />
      <Prism plan={round(0, 0, 620, 520, 44)} h={Z} tone={MORE.pale} />
      {/* The quay is paved */}
      <g stroke={INK} strokeOpacity=".07" strokeWidth="1.2">
        {Array.from({ length: 9 }, (_, k) => 62 * (k + 1)).map((x) => <path key={x} d={`M${at(x, 4, Z).map((v) => v.toFixed(1)).join(' ')}L${at(x, 516, Z).map((v) => v.toFixed(1)).join(' ')}`} />)}
        {Array.from({ length: 7 }, (_, k) => 65 * (k + 1)).map((y) => <path key={y} d={`M${at(4, y, Z).map((v) => v.toFixed(1)).join(' ')}L${at(616, y, Z).map((v) => v.toFixed(1)).join(' ')}`} />)}
      </g>

      <Canals
        z={Z}
        shapes={[rect(90, 40, 34, 456), rect(120, 249, 100, 34), rect(293, 84, 34, 90), round(196, 152, 228, 228, 62), rect(410, 249, 210, 34), ...SPOUT.map((y) => rect(66, y - 8, 28, 16))]}
        walls={[[[90, 40], [124, 40]], [[124, 249], [198, 249]], [[258, 152], [293, 152]], [[327, 152], [362, 152]], [[424, 249], [620, 249]], [[90, 66], [90, 129]]]}
        flow={[[[107, 56], [107, 266], [222, 266]], [[107, 480], [107, 266], [222, 266]], [[310, 98], [310, 186]], [[396, 266], [616, 266]]]}
      />
      <text transform={up(142, 482, Z)} x="0" y="35" fontSize="36" letterSpacing="-1" {...text} fillOpacity=".26">MONEY IN</text>

      {/* Chains, each on its own block, pouring in */}
      {FROM.map(([key, href], k) => (
        <g key={key} className="jln-lift">
          <g className="jln-lift-shade">
            <Flat plan={rect(28, SPOUT[k] - 16, 56, 50)} z={Z} fill={INK} opacity={0.2} />
          </g>
          <Reach x={14} y={SPOUT[k] - 28} z={Z} s={56} h={32} />
          <g className="jln-lift-up">
            <Prism plan={round(14, SPOUT[k] - 28, 56, 56, 13)} z={Z} h={32} tone={brand(key)} />
            <OnTop href={href} x={14} y={SPOUT[k] - 28} z={Z + 32} s={56} k={0.74} />
          </g>
        </g>
      ))}

      {/* An invoice that has been paid: money from customers */}
      <Flat plan={rect(262, 62, 122, 34)} z={Z} fill={INK} opacity={0.12} />
      <Box x={252} y={40} z={Z} w={116} d={40} h={24} tone={TONE.teal} />
      <Box x={262} y={56} z={Z + 24} w={96} d={7} h={112} />
      <g transform={on.left(262, 63, Z + 136)}>
        <text x="10" y="21" fontSize="12.5" {...text}>INVOICE</text>
        {[31, 41, 51].map((y, k) => <rect key={y} x="10" y={y} width={[76, 58, 68][k]} height="4" rx="2" fill={INK} fillOpacity=".2" />)}
        <text x="10" y="78" fontSize="19" letterSpacing="-.6" {...text}>4,200</text>
        <rect x="10" y="86" width="50" height="18" rx="5" fill={TONE.mint[1]} stroke={INK} strokeWidth="1.2" />
        <text x="35" y="99" fontSize="11.5" textAnchor="middle" {...text}>PAID</text>
      </g>

      {/* Coins on their way in (moved by HeroHarbour) */}
      {INTO.map(([kind, style], k) => (
        <g key={kind} className="jln-in" data-in={k} style={style}>
          <Coin x={0} y={0} z={Z - 6} r={17} h={8} kind={kind} />
        </g>
      ))}

      {/* What the money buys: containers on the quay. The last one lands when the payment does. */}
      <Flat plan={rect(440, 44, 108, 92)} z={Z} fill={INK} opacity={0.13} />
      <Crate x={426} y={30} z={Z} l={106} d={44} h={43} tone={TONE.peach} />
      <Crate x={426} y={78} z={Z} l={106} d={44} h={43} tone={TONE.teal} plate />
      <Crate x={426} y={30} z={Z + 43} l={106} d={44} h={43} tone={TONE.mint} plate />
      <g className="jln-goods" data-shown={sent || undefined}>
        <Crate x={426} y={78} z={Z + 43} l={106} d={44} h={43} tone={TONE.gold} plate />
      </g>

      {/* The pool: the business's own wallet */}
      <Drum x={310} y={266} z={Z - 6} r={82} h={12} tone={TONE.water} />
      <Drum x={310} y={266} z={Z + 2} r={70} h={10} tone={TONE.paper} />
      <Drum x={310} y={266} z={Z + 12} r={66} h={24} tone={TONE.teal} />
      <g transform={on.top(310, 266, Z + 36)}>
        <circle r="58" fill="none" stroke={INK} strokeWidth="6.4" />
        <circle r="58" fill="none" stroke={TONE.gold[1]} strokeWidth="4" />
      </g>
      <RaisedMark x={310} y={266} z={Z + 36} s={104} white />

      {/* The gate on the one way out: a lock house with a shutter */}
      <Flat plan={rect(486, 226, 34, 110)} z={Z} fill={INK} opacity={0.1} />
      <Box x={470} y={213} z={Z} w={30} d={28} h={70} />
      {out('before')}
      <g transform={on.right(498, 291, Z + 70)}>
        <rect x="0" y="0" width="50" height="76" fill={INK} fillOpacity={open ? 0.28 : 1} />
        <g className="jln-shutter" data-up={open || undefined}>
          {Array.from({ length: 9 }, (_, k) => (
            <rect key={k} x="0" y={k * 8.4} width="50" height="8.4" fill={TONE.gold[k % 2]} stroke={INK} strokeWidth="1.1" />
          ))}
          <path d="M18.5 33v-5.4a6.5 6.5 0 0 1 13 0V33" fill="none" stroke={INK} strokeWidth="3.8" />
          <rect x="13.5" y="32" width="23" height="18" rx="3.6" fill={INK} />
          <circle cx="25" cy="41" r="2.9" fill={TONE.gold[0]} />
        </g>
      </g>
      <Box x={470} y={291} z={Z} w={30} d={28} h={70} />
      {[319, 241].map((y) => (
        <g key={y} transform={on.right(500, y, Z + 70)}>
          <rect x="7.5" y="9" width="13" height="29" rx="6.5" fill={INK} />
          <circle cx="14" cy="16.5" r="4.4" fill={open ? MORE.ink[0] : TONE.peach[1]} />
          <circle cx="14" cy="30" r="4.4" fill={open ? TONE.mint[1] : MORE.ink[0]} />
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
      <Flat plan={rect(486, 372, 134, 48)} z={Z} fill={INK} opacity={0.13} />
      <Crate x={474} y={362} z={Z} l={130} d={48} h={46} tone={TONE.peach} label="APPROVAL" />
      {[0, 1].map((k) => (
        <g key={k}>
          <Drum x={507 + k * 64} y={386} z={Z + 46} r={18} h={5} tone={TONE.paper} />
          <g className="jln-key" data-on={have > k || undefined}>
            <Drum x={507 + k * 64} y={386} z={Z + 51} r={13} h={13} tone={have > k ? TONE.mint : TONE.gold} />
          </g>
          <g className="jln-pop" data-shown={have > k || undefined}>
            <path transform={up(500 + k * 64, 393, Z + 56)} d="M2 7.6l3.8 4 7-8" fill="none" stroke={INK} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </g>
      ))}

      {/* Dollars set aside, each stack its own coin */}
      <Coin x={256} y={400} z={Z} r={23} h={9} n={3} kind="usdt" />
      <Coin x={234} y={452} z={Z} r={23} h={9} n={4} kind="usdc" />
      <Coin x={288} y={480} z={Z} r={23} h={9} n={2} kind="usdg" />

      {/* The record of it: a cabinet with the Sui drop on top */}
      <Flat plan={rect(386, 440, 96, 62)} z={Z} fill={INK} opacity={0.13} />
      <Box x={368} y={424} z={Z} w={98} d={68} h={90} tone={TONE.teal} />
      <g transform={on.left(368, 492, Z + 90)}>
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
      <Prism plan={round(388, 429, 58, 58, 14)} z={Z + 90} h={15} tone={brand('sui')} />
      <OnTop href={L('logo-sui.webp')} x={388} y={429} z={Z + 105} s={58} k={0.86} />
      <g className="jln-pop" data-shown={sent || undefined} transform={on.left(368, 492, Z + 90)}>
        <Tick x={88} y={11} r={11} />
      </g>

      {/* Over the edge, down to the ship */}
      <polygon points={[at(620, 249, Z - 1), at(620, 283, Z - 1), at(626, 283, -22), at(626, 249, -22)].map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ')} fill="var(--iso-water-2)" stroke={INK} strokeWidth="1.2" />
      {[256, 266, 276].map((y) => <path key={y} className="jln-flow" d={`M${at(622, y, Z - 4).map((v) => v.toFixed(1)).join(' ')}L${at(626, y, -18).map((v) => v.toFixed(1)).join(' ')}`} stroke={WHITE} strokeWidth="2" strokeDasharray="9 11" strokeOpacity=".8" />)}
      <Flat plan={round(622, 236, 46, 60, 20)} z={-22} fill={WHITE} opacity={0.35} />

      <g className="jln-ship" data-off={sent || undefined} style={{ '--off': move(0, 34) } as CSSProperties}>
        <Flat plan={[[676, 128], [790, 128], [790, 376], [733, 446], [676, 376]]} z={-24} fill="var(--iso-white)" opacity={0.2} />
        <Prism plan={[[690, 140], [776, 140], [776, 366], [733, 424], [690, 366]]} z={-22} h={40} tone={TONE.peach} />
        <Prism plan={[[697, 147], [769, 147], [769, 362], [733, 410], [697, 362]]} z={18} h={3} tone={TONE.paper} dots={false} />
        <Box x={702} y={152} z={21} w={62} d={36} h={48} tone={TONE.paper} />
        <g transform={on.right(764, 188, 69)}>
          {[5, 20].map((x) => <rect key={x} x={x} y="9" width="11" height="13" rx="2" fill={TONE.teal[1]} {...line} strokeWidth="1.1" />)}
        </g>
        <Box x={698} y={148} z={69} w={70} d={44} h={7} tone={TONE.teal} />
        <Drum x={720} y={166} z={76} r={8} h={24} tone={TONE.gold} />
        <Crate x={699} y={198} z={21} l={64} d={33} h={30} along="y" tone={TONE.gold} />
        <Crate x={734} y={198} z={21} l={64} d={33} h={30} along="y" tone={TONE.teal} />
        <Crate x={734} y={198} z={51} l={64} d={33} h={30} along="y" tone={TONE.mint} />
        <g transform={on.right(776, 360, 10)}>
          <text x="22" y="18" fontSize="17" {...text}>KINABALU</text>
        </g>
        <g className="jln-pop" data-shown={sent || undefined}>
          <Coin x={734} y={308} z={21} r={17} h={8} n={3} kind={paid[2]} />
        </g>
      </g>
      {out('after')}
    </svg>
  );
}
