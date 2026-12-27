import { memo, type CSSProperties, type ReactNode } from 'react';

import { at, Box, Coin, Disc, Drum, Flat, INK, IsoDefs, line, MORE, on, Prism, RaisedMark, rect, round, TONE, WHITE, type Tone } from './kit';
import { Bank } from './LiftFloors';
import { Checker } from './People';
import Swing from './Swing';

const f = (v: number) => v.toFixed(1);
const text = { fill: INK, fontWeight: 900, fontFamily: 'inherit' };
/** From one house to the next, along the street. */
export const BLOCK = 1000;
/** What is drawn, in the drawing's own units. */
export const PLAN = { x: -760, y: -420, w: 3500, h: 2300 };
export const Move = ({ x, y, by = 1, children }: { x: number; y: number; by?: number; children: ReactNode }) => <g transform={`translate(${at(x, y).map(f).join(' ')}) scale(${by})`}>{children}</g>;

/*
 * The payment on the tuk-tuk is two piles of coins, and goes into the wallet two
 * coins at a time: from the top of one pile, then the other. `from` and `on` are
 * how many pairs lie under this one, on the tuk-tuk and in the wallet.
 */
export const LOAD = 14;
export const LOADS = [[0, 4], [1, 3], [0, 3], [1, 2], [0, 2], [1, 1], [0, 1], [1, 0], [0, 0]].map(([home, from], i) => ({ i, home, from, on: (home ? 3 : 4) - from }));
/** The two piles in the wallet, from the corner of the house, and where the house stands from the middle of the tuk-tuk once it has stopped: worked out from styles/jade-why.css. */
const SAFE = [[134, 156], [180, 160]];
const HOUSE = [240.5, -235];
export const safeAt = (home: number, level: number) => at(SAFE[home][0], SAFE[home][1], 14 + level * LOAD).map((v, k) => v + HOUSE[k]);

/** The leaves of a tree, dark to light, and their outline: a few round clumps, on the top of the trunk. */
const LEAF = ['var(--leaf-1)', 'var(--leaf-2)', 'var(--leaf-3)'];
const CROWN = 'M-14 2C-30 5-41-8-36-22-46-34-37-51-23-52-20-70 6-78 18-65 35-66 44-49 37-37 47-24 39-6 24-5 16 5-4 8-14 2Z';
export const Tree = ({ x, y, tall = 1 }: { x: number; y: number; tall?: number }) => (
  <>
    <Flat plan={round(x - 26, y - 12, 62, 44, 20)} fill={INK} opacity={0.13} />
    <Drum x={x} y={y} r={4.500} h={36 * tall} tone={MORE.moon} />
    <g transform={`translate(${at(x, y, 36 * tall).map(f).join(' ')}) scale(${tall})`}>
      <path d={CROWN} fill={LEAF[2]} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d={CROWN} fill={LEAF[1]} transform="translate(-4 -6) scale(.86)" />
      <path d="M-29-40c-1-14 9-22 20-21 3-12 20-16 28-6-14-2-22 5-24 14-10-3-18 3-24 13Z" fill={LEAF[0]} />
      <path d="M-20-14c6 5 14 5 19 0M8-30c5 4 11 4 16 0M-8-46c4 3 9 3 13 0" fill="none" stroke={INK} strokeOpacity=".32" strokeWidth="2" strokeLinecap="round" />
    </g>
  </>
);
/** A tuft of grass, or a flower, wherever this small counter says. The same on the server and in the browser. */
function meadow(x: number, y: number, w: number, d: number, n: number, seed: number) {
  let s = seed;
  const roll = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const [tufts, buds]: [string[], string[]] = [[], []];
  for (let k = 0; k < n; k++) {
    const [a, b] = at(x + roll() * w, y + roll() * d);
    const h = 7 + roll() * 7;
    if (roll() < 0.17) buds.push(`M${f(a)} ${f(b)}h.01`);
    else tufts.push(`M${f(a - 4)} ${f(b - h * 0.6)}L${f(a)} ${f(b)}L${f(a + 0.6)} ${f(b - h)}M${f(a)} ${f(b)}L${f(a + 5)} ${f(b - h * 0.62)}`);
  }
  return { tufts: tufts.join(''), buds: buds.join('') };
}
/** A lawn: flat, with tufts and a few flowers in it. */
export const Lawn = ({ x, y, w, d, z = 0, n, seed = 7 }: { x: number; y: number; w: number; d: number; z?: number; n: number; seed?: number }) => {
  const { tufts, buds } = meadow(x + 12, y + 14, w - 24, d - 20, n, seed);
  return (
    <>
      <Flat plan={rect(x, y, w, d)} z={z} fill={MORE.grass[0]} stroke />
      <g transform={`translate(0 ${-z})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d={tufts} stroke={MORE.grass[2]} strokeWidth="2.400" />
        <path d={tufts} stroke="var(--grass-tip)" strokeWidth="1.100" transform="translate(-1.200 -.800)" />
        <path d={buds} stroke={INK} strokeWidth="9" />
        <path d={buds} stroke={WHITE} strokeWidth="6.400" />
        <path d={buds} stroke={TONE.gold[1]} strokeWidth="2.600" />
      </g>
    </>
  );
};
export const Lamp = ({ x, y }: { x: number; y: number }) => (
  <>
    <Drum x={x} y={y} r={9} h={6} tone={MORE.ink} />
    <Drum x={x} y={y} z={6} r={3} h={112} tone={MORE.ink} />
    <Drum x={x} y={y} z={118} r={12} h={20} tone={TONE.gold} />
    <Drum x={x} y={y} z={138} r={14} h={5} tone={MORE.ink} />
  </>
);
/** A post with a board on it, facing the street. */
const Post = ({ x, y, words, tone, w = 92 }: { x: number; y: number; words: string; tone: Tone; w?: number }) => (
  <>
    <Flat plan={rect(x - w / 2, y + 6, w + 10, 16)} fill={INK} opacity={0.13} />
    <Box x={x - w / 2 + 6} y={y} w={7} d={7} h={58} tone={MORE.ink} />
    <Box x={x + w / 2 - 13} y={y} w={7} d={7} h={58} tone={MORE.ink} />
    <Box x={x - w / 2} y={y - 1} z={34} w={w} d={9} h={38} tone={tone} />
    <text transform={on.left(x, y + 8, 72)} y="25" textAnchor="middle" fontSize="19" {...text}>{words}</text>
  </>
);

/** The app: a telephone as tall as a house. The coins are inside it. */
const Phone = () => {
  const [w, d, h] = [196, 34, 336];
  return (
    <>
      <Flat plan={rect(24, 20, w + 16, d + 30)} fill={INK} opacity={0.15} />
      <Prism plan={round(-26, -26, w + 52, d + 66, 18)} h={14} tone={MORE.moon} />
      <Prism plan={round(0, 0, w, d, 12)} z={14} h={h} tone={MORE.ink} />
      <g transform={on.left(0, d, h + 14)}>
        <rect x="12" y="13" width={w - 24} height={h - 26} rx="17" fill={WHITE} {...line} strokeWidth="2" />
        <rect x={w / 2 - 29} y="13" width="58" height="15" rx="7" fill={INK} />
        <text x="30" y="64" fontSize="21" letterSpacing="-.6" {...text}>Your money</text>
        <rect x="30" y="78" width={w - 60} height="138" rx="14" fill="var(--iso-peach-1)" {...line} />
        <path d={`M30 248h${w - 60}M30 268h${w - 92}`} stroke={INK} strokeOpacity=".24" strokeWidth="8" strokeLinecap="round" />
        <rect x="30" y="286" width={w - 60} height="30" rx="11" fill={TONE.peach[1]} {...line} />
      </g>
      <Move x={w / 2} y={d + 3}><g transform="translate(0 -198)"><Disc way="left" r={44} t={9} kind="usd" /></g></Move>
    </>
  );
};

/**
 * Your own wallet: a small strong house. The payment goes in and its door shuts:
 * a flat steel slab with a screen in it, nothing to turn. The light beside it
 * goes from red to green, a tick says it is done and goes, and the screen comes
 * on (Sky, 27 Dec 2026). paid is how much came in.
 */
const Own = ({ paid }: { paid: string }) => {
  const [w, d, h] = [300, 176, 168];
  const [door, wide, tall] = [96, 118, 122];
  return (
    <>
      <Flat plan={rect(30, 24, w + 20, d + 22)} fill={INK} opacity={0.16} />
      <Prism plan={round(-22, -18, w + 44, d + 62, 16)} h={14} tone={TONE.paper} />
      <Box x={0} y={0} z={14} w={w} d={d} h={h} tone={TONE.teal} />
      {/* The doorway, a room behind it, and the coins */}
      <g transform={on.left(0, d, h + 14)}>
        <path d={`M${door} ${h}V${h - tall}h${wide}V${h}Z`} fill={MORE.ink[2]} {...line} strokeWidth="2" />
        <path d={`M${door} ${h}V${h - tall}h26V${h - 26}Z`} fill={MORE.ink[1]} />
        <path d={`M${door} ${h}l26-26h${wide - 26}V${h}Z`} fill="var(--iso-gold-3)" />
      </g>
      {/* What the tuk-tuk brought: each pair shows from the moment it lands (styles/jade-why.css) */}
      {LOADS.map(({ i, home, on: level }) => (
        <g key={i} className="jlw-safe" style={{ '--i': i } as CSSProperties}>
          <Coin x={SAFE[home][0]} y={SAFE[home][1]} z={14 + level * LOAD} r={16.5} h={LOAD / 2} n={2} kind="usdc" />
        </g>
      ))}
      {/* The light round the doorway, and the door. It stands open until the money is in, and then it shuts. */}
      <path transform={on.left(0, d, h + 14)} d={`M${door - 5} ${h}V${h - tall - 5}h${wide + 10}V${h}`} fill="none" stroke={TONE.gold[0]} strokeWidth="4.500" />
      {[16, 82].map((k) => <Drum key={k} x={door - 4} y={d + 5} z={14 + k} r={4.500} h={20} tone={['var(--steel-1)', 'var(--steel-2)', 'var(--steel-3)']} />)}
      <g transform={`translate(${at(door, d, tall + 14).map(f).join(' ')})`}>
        <Swing w={wide} h={tall} n={11}>
          {/* The slab, and the dark glass of its screen */}
          <rect width={wide} height={tall} fill="var(--steel-2)" {...line} strokeWidth="1.300" />
          <rect width={wide} height={tall} fill="url(#jl-iso-fall)" opacity=".5" />
          <rect x="8" y="8" width={wide - 16} height={tall - 16} rx="11" fill="var(--steel-1)" stroke={INK} strokeOpacity=".45" strokeWidth="1.100" />
          <rect x="13" y="13" width={wide - 26} height={tall - 26} rx="8" fill={MORE.ink[1]} {...line} strokeWidth="1.600" />
          <path d="M20 58 58 20H76L20 76Z" fill={WHITE} fillOpacity=".07" />
          <g transform="translate(59 61)">
            <g className="jlw-screen">
              <rect x="-46" y="-48" width="92" height="96" rx="8" fill={TONE.mint[0]} {...line} strokeWidth="1.600" />
              <circle cy="-20" r="18" fill={TONE.teal[1]} />
              <path d="M-8-19.500-2.500-14 8.500-26" fill="none" stroke={WHITE} strokeWidth="4.600" strokeLinecap="round" strokeLinejoin="round" />
              <text y="20" textAnchor="middle" fontSize="19.500" letterSpacing="-.7" {...text} fontWeight={900}>Success</text>
              <text y="36" textAnchor="middle" fontSize="12" letterSpacing="-.2" {...text}>{paid} USDC</text>
            </g>
            <g className="jlw-done">
              <circle r="37" fill={TONE.mint[1]} {...line} strokeWidth="2.400" />
              <path d="M-16.500 1.500-5.500 13 17-12.500" fill="none" stroke={INK} strokeWidth="8.500" strokeLinecap="round" strokeLinejoin="round" />
            </g>
          </g>
        </Swing>
      </g>
      {/* The light: red until the door is shut, then green */}
      <g transform={on.left(238, d, 118)}>
        <rect width="38" height="70" rx="19" fill={INK} stroke="var(--steel-2)" strokeWidth="1.600" />
        {[19.500, 50.500].map((v) => <circle key={v} cx="19" cy={v} r="11.500" fill={MORE.ink[0]} />)}
        <g className="jlw-red"><circle cx="19" cy="19.500" r="17" fill="var(--stop)" fillOpacity=".3" /><circle cx="19" cy="19.500" r="11.500" fill="var(--stop)" /></g>
        <g className="jlw-green"><circle cx="19" cy="50.500" r="17" fill="var(--go)" fillOpacity=".34" /><circle cx="19" cy="50.500" r="11.500" fill="var(--go)" /></g>
      </g>
      {/* The roof, the name and a striped awning on the short side */}
      <Box x={-10} y={-10} z={h + 14} w={w + 20} d={d + 20} h={14} tone={TONE.gold} />
      <Prism plan={round(10, 8, w - 20, d - 16, 14)} z={h + 28} h={12} tone={TONE.teal} />
      <Box x={36} y={d + 10} z={h - 8} w={w - 72} d={8} h={44} tone={TONE.peach} />
      <text transform={on.left(w / 2, d + 18, h + 36)} y="31" textAnchor="middle" fontSize="28" letterSpacing="-.5" {...text}>YOUR WALLET</text>
      <RaisedMark x={w / 2} y={d / 2 - 6} z={h + 40} s={104} h={15} />
      <g transform={on.right(w, d, h + 14)}>
        {[0, 1].map((k) => <rect key={k} x={24 + k * 74} y="46" width="54" height="52" rx="5" fill="var(--iso-water-1)" {...line} />)}
        <path d="M24 72h54M98 72h54M51 46v52M125 46v52" stroke={INK} strokeWidth="1.500" />
      </g>
    </>
  );
};

/** One day, on a board on two legs: shut, or open. */
export const Day = ({ day, word, open, w = 84 }: { day: string; word: string; open: boolean; w?: number }) => (
  <>
    <Flat plan={rect(4, 8, w + 8, 18)} fill={INK} opacity={0.13} />
    <Box x={10} y={0} w={8} d={8} h={26} tone={MORE.ink} />
    <Box x={w - 18} y={0} w={8} d={8} h={26} tone={MORE.ink} />
    <Box x={0} y={-1} z={24} w={w} d={10} h={96} tone={open ? TONE.gold : TONE.paper} />
    <g transform={on.left(0, 9, 120)}>
      <path d={`M0 0H${w}V26H0Z`} fill={open ? MORE.ink[1] : TONE.peach[1]} {...line} />
      <path d={`M20 8v10M${w - 20} 8v10`} stroke={open ? WHITE : INK} strokeWidth="4" strokeLinecap="round" />
      <text x={w / 2} y="60" textAnchor="middle" fontSize="33" letterSpacing="-1.2" {...text}>{day}</text>
      <text x={w / 2} y="83" textAnchor="middle" fontSize="16" {...text}>{word}</text>
    </g>
  </>
);
/** The weekend, standing along the pavement: two days shut, and Monday. */
const Weekend = () => <>{['SAT', 'SUN', 'MON'].map((day, k) => <Move key={day} x={k * 98} y={0}><Day day={day} word={k === 2 ? 'OPEN' : 'CLOSED'} open={k === 2} /></Move>)}</>;

/**
 * A padlock as big as a person, standing up. The body first, then two holes in
 * its top, and the bow standing in them: slices of it, one in front of the
 * other. Its foot is at x, y, z.
 */
const Padlock = ({ x, y, z }: { x: number; y: number; z: number }) => {
  const [mid, tall] = [y + 4, 56];
  const bow = 'M-19.500 0V-19a19.500 19.500 0 0 1 39 0V0';
  const slices = [-4, -3, -2, -1, 0, 1, 2, 3, 4];
  return (
    <>
      <Flat plan={rect(x - 30, y - 6, 78, 30)} z={z} fill={INK} opacity={0.2} />
      <Prism plan={round(x - 36, y - 9, 72, 26, 6)} z={z} h={tall} tone={TONE.gold} dots={false} />
      {[-19.5, 19.5].map((k) => <Flat key={k} plan={round(x + k - 8, mid - 7.5, 16, 15, 7)} z={z + tall} fill={INK} />)}
      {slices.map((k) => <path key={`b${k}`} d={bow} transform={on.left(x, mid + k * 0.95, z + tall)} fill="none" stroke={INK} strokeWidth="12.500" />)}
      {slices.map((k) => <path key={`s${k}`} d={bow} transform={on.left(x, mid + k * 0.95, z + tall)} fill="none" stroke={`var(--steel-${k === 4 ? 1 : k > 1 ? 2 : 3})`} strokeWidth="8.500" />)}
      <g transform={on.left(x, y + 17, z + tall)}>
        <rect x="-30" y="6" width="60" height="44" rx="6" fill="none" stroke={INK} strokeOpacity=".35" strokeWidth="1.600" />
        <circle cy="23" r="7.500" fill={INK} />
        <path d="M0 25v13" stroke={INK} strokeWidth="6.500" strokeLinecap="round" />
      </g>
    </>
  );
};

/** Money that is somewhere else: in the app's glass box, with the app's lock standing on it. */
const Held = () => {
  const [w, d, z, h] = [152, 96, 34, 132];
  const glass = (p: [number, number, number][], o: number) => <polygon points={p.map((q) => at(...q).map(f).join(',')).join(' ')} fill="var(--iso-water-1)" fillOpacity={o} stroke={INK} strokeWidth="1.800" strokeLinejoin="round" />;
  return (
    <>
      <Flat plan={rect(14, 12, w + 10, d + 14)} fill={INK} opacity={0.15} />
      <Box x={-8} y={-8} w={w + 16} d={d + 16} h={z} tone={MORE.ink} />
      <text transform={on.left(w / 2, d + 8, z)} y="23" textAnchor="middle" fontSize="18" letterSpacing="-.2" {...text} fill={WHITE}>APP BALANCE</text>
      {glass([[0, 0, z + h], [w, 0, z + h], [w, 0, z], [0, 0, z]], 0.22)}
      {glass([[0, 0, z + h], [0, d, z + h], [0, d, z], [0, 0, z]], 0.22)}
      <Coin x={46} y={48} z={z} r={27} h={11} n={8} kind="usd" />
      <Coin x={108} y={48} z={z} r={27} h={11} n={5} kind="usd" />
      {glass([[0, d, z + h], [w, d, z + h], [w, d, z], [0, d, z]], 0.2)}
      {glass([[w, 0, z + h], [w, d, z + h], [w, d, z], [w, 0, z]], 0.3)}
      <Box x={-5} y={-5} z={z + h} w={w + 10} d={d + 10} h={12} tone={TONE.peach} />
      <Padlock x={w / 2} y={d / 2} z={z + h + 12} />
    </>
  );
};

/** Where to walk across: white bars from one pavement to the other. */
export const Zebra = ({ x, y = 52, n = 5, z = -10 }: { x: number; y?: number; n?: number; z?: number }) => <>{Array.from({ length: n }, (_, k) => <Flat key={k} plan={rect(x, y + k * 36, 84, 19)} z={z} fill="var(--iso-moon-1)" />)}</>;
const Bench = ({ x, y }: { x: number; y: number }) => (
  <>
    <Flat plan={rect(x + 3, y + 4, 78, 24)} fill={INK} opacity={0.13} />
    <Box x={x + 6} y={y + 2} w={7} d={16} h={14} tone={MORE.ink} />
    <Box x={x + 61} y={y + 2} w={7} d={16} h={14} tone={MORE.ink} />
    <Box x={x} y={y - 2} z={22} w={74} d={5} h={18} tone={TONE.gold} />
    <Box x={x} y={y} z={14} w={74} d={20} h={5} tone={TONE.gold} />
  </>
);
const Hedge = ({ x, y, w }: { x: number; y: number; w: number }) => (
  <>
    <Flat plan={round(x + 5, y + 6, w, 26, 10)} fill={INK} opacity={0.13} />
    <Prism plan={round(x, y, w, 24, 10)} h={22} tone={['var(--leaf-1)', 'var(--leaf-2)', 'var(--leaf-3)']} dots={false} />
  </>
);

const View = ({ children }: { children: ReactNode }) => <svg viewBox={`${PLAN.x} ${PLAN.y} ${PLAN.w} ${PLAN.h}`} aria-hidden>{children}</svg>;

/** The road and its pavements. */
export const StreetGround = memo(function StreetGround() {
  const [start, long, wide] = [-640, BLOCK * 3 + 860, 196];
  return (
    <View>
      <IsoDefs />
      <Lawn x={start} y={-250} w={long} d={232} n={170} seed={41} />
      <Box x={start} y={-18} z={-10} w={long} d={54} h={10} tone={TONE.paper} />
      <Flat plan={rect(start, 36, long, wide)} z={-10} fill="var(--iso-ink-2)" stroke />
      <path d={`M${at(start, 36 + wide / 2, -10).map(f).join(' ')}L${at(start + long, 36 + wide / 2, -10).map(f).join(' ')}`} stroke="var(--iso-moon-1)" strokeWidth="5" strokeDasharray="42 34" fill="none" />
      <Zebra x={330} />
      <Zebra x={BLOCK + 604} />
      <Box x={start} y={36 + wide} z={-10} w={long} d={70} h={10} tone={TONE.paper} />
      <Lawn x={start} y={106 + wide} z={-10} w={long} d={900} n={330} seed={97} />
    </View>
  );
});

/** Where the bank stands, and what of it is above the ground while it rises: the front of its steps is the edge. In parts of the whole drawing. */
const [HX, HY, BY] = [-62, -226, 1.72];
const corner = (x: number, y: number) => at(HX, HY).map((v, k) => v + BY * at(x, y)[k]);
const share = ([x, y]: number[], dx = 0) => `${(((x + dx - PLAN.x) / PLAN.w) * 100).toFixed(2)}% ${(((y - PLAN.y) / PLAN.h) * 100).toFixed(2)}%`;
const [LEFT, FRONT, RIGHT] = [corner(0, 106), corner(142, 106), corner(142, 0)];
export const ABOVE = `polygon(${share([LEFT[0], PLAN.y - 400], -8)}, ${share([RIGHT[0], PLAN.y - 400], 8)}, ${share(RIGHT, 8)}, ${share([FRONT[0], FRONT[1] + 4])}, ${share(LEFT, -8)})`;
/** The middle of the bank's floor, and half its width. */
export const FOOT = { x: (LEFT[0] + RIGHT[0]) / 2, y: (LEFT[1] + RIGHT[1]) / 2, r: (RIGHT[0] - LEFT[0]) / 2 };
export const StreetBank = memo(function StreetBank() {
  return <View><Move x={HX} y={HY} by={BY}><Bank x={0} y={0} name="BANK" kind="usd" roof={MORE.sea} /></Move></View>;
});

/** Everything else that stands along it: it never changes, so it is drawn once. */
export default memo(function StreetScene({ paid }: { paid: string }) {
  return (
    <View>
      <Lamp x={-196} y={2} />
      <Tree x={-300} y={-120} tall={1.1} />
      <Tree x={-128} y={-96} />
      <Post x={244} y={4} words="CLOSED" tone={TONE.peach} />
      <Hedge x={330} y={-126} w={96} />
      <Tree x={404} y={-70} tall={0.9} />
      <Lamp x={490} y={2} />
      <Move x={552} y={-66}><Weekend /></Move>
      <Tree x={BLOCK - 78} y={-196} tall={1.1} />
      <Move x={BLOCK - 14} y={-96} by={0.95}><Phone /></Move>
      <Post x={BLOCK + 262} y={0} words="ONE MOMENT" tone={MORE.moon} w={134} />
      <Tree x={BLOCK + 376} y={-124} tall={1.15} />
      <Bench x={BLOCK + 398} y={-34} />
      <Lamp x={BLOCK + 506} y={2} />
      <Move x={BLOCK + 566} y={-118}><Held /></Move>
      <Tree x={BLOCK * 2 - 176} y={-168} tall={1.1} />
      <Tree x={BLOCK * 2 - 138} y={-60} tall={0.85} />
      <Move x={BLOCK * 2 - 76} y={-214}><Own paid={paid} /></Move>
      <Move x={BLOCK * 2 + 194} y={14} by={1.18}><Checker x={0} y={0} z={0} have={3} /></Move>
      <Hedge x={BLOCK * 2 + 262} y={-190} w={120} />
      <Tree x={BLOCK * 2 + 330} y={-110} tall={1.2} />
      <Lamp x={BLOCK * 2 + 400} y={2} />
    </View>
  );
});
