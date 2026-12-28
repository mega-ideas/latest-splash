import { memo, type ComponentProps, type CSSProperties, type ReactNode } from 'react';

import Crate, { Shade, STEEL } from './Container';
import { at, Box, Coin, Disc, Drum, Flat, INK, IsoDefs, line, MORE, move, on, Prism, RaisedMark, rect, round, TONE, WHITE, type CoinKind, type Tone } from './kit';
import Rail from './Rail';

const text = { fill: INK, fontWeight: 800, fontFamily: 'inherit' };
type P3 = [number, number, number];
const pts = (a: P3[]) => a.map((p) => at(...p).map((v) => v.toFixed(1)).join(',')).join(' ');
const Face = ({ p, fill, opacity }: { p: P3[]; fill: string; opacity?: number }) => <polygon points={pts(p)} fill={fill} fillOpacity={opacity} {...line} />;

/** Where each source stands along the belt: the first story is the furthest from the machine. */
const PAD = [480, 388, 296, 204];
const BELT = 20;
/** How high the belt is that runs through the machine. */
const LINE = 22;

const RAILS = {
  ways: { id: 'jlm-d', axis: 'y', path: [[564, BELT], [228, BELT], [206, 28], [68, 124]], legs: [108, 164, 232, 340, 448, 540], cross: [108, 164], motor: 486 },
  glass: { id: 'jlm-a', axis: 'x', path: [[95, LINE], [270, LINE]], legs: [142, 236] },
  check: { id: 'jlm-b', axis: 'x', path: [[277, LINE], [472, LINE]], legs: [290, 444], motor: 382 },
  down: { id: 'jlm-c', axis: 'x', path: [[552, 27], [618, 17]], legs: [584], rollers: true },
} satisfies Record<string, ComponentProps<typeof Rail>>;

/** A toothed wheel round 0, 0. */
function gear(r: number, n: number) {
  const p: string[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    const w = Math.PI / n;
    for (const [d, k] of [[-0.62, 1], [-0.36, 1.26], [0.36, 1.26], [0.62, 1]] as const) p.push(`${(r * k * Math.cos(a + d * w)).toFixed(2)} ${(r * k * Math.sin(a + d * w)).toFixed(2)}`);
  }
  return `M${p.join('L')}Z`;
}
const GEARS: [number, number, number, number, Tone, 1 | -1][] = [
  [17, 41, 11, 9, TONE.gold, 1],
  [42, 27, 14.5, 11, TONE.gold, -1],
  [70, 43, 14, 11, TONE.paper, 1],
  [99, 30, 15, 12, TONE.gold, -1],
  [122, 47, 9.5, 8, TONE.paper, 1],
  [70, 14, 9, 8, TONE.paper, -1],
  [14, 17, 9, 8, TONE.paper, 1],
];

const Gears = memo(function Gears({ fast }: { fast: boolean }) {
  return (
    <>
      {GEARS.map(([x, y, r, n, t, way1], i) => (
        <g key={i} transform={`translate(${x} ${y})`}>
          <g className="jlm-gear" data-way={way1} data-fast={fast || undefined}>
            <path d={gear(r, n)} transform="translate(-3.200 1.600)" fill={t[2]} stroke={INK} strokeWidth="1.300" />
            <path d={gear(r, n)} fill={t[1]} stroke={INK} strokeWidth="1.300" strokeLinejoin="round" />
            <circle r={r * 0.62} fill={t[0]} stroke={INK} strokeOpacity=".35" strokeWidth="1" />
            <circle r={r * 0.26} fill={INK} />
            <circle cx={r * 0.44} r={r * 0.1} fill={INK} fillOpacity=".5" />
          </g>
        </g>
      ))}
    </>
  );
});

/** The round-topped cover over the gears: its outline from the front foot, over the top, as far as it can be seen. */
const [HALF, WALL] = [54, 46];
const arch = (x: number, half = HALF, to = 135): P3[] => [[x, half, 0], [x, half, WALL], ...Array.from({ length: 13 }, (_, k): P3 => [x, half * Math.cos((k * to * Math.PI) / 2160), WALL + half * Math.sin((k * to * Math.PI) / 2160)])];
const span = (a: number, b: number): P3[] => [...arch(a), ...arch(b).reverse()];

/** The top of a stand. */
const Z = 24;
/** The invoice on its stand. When the money is in, it says so. */
const Invoice = memo(function Invoice({ x, y, paid }: { x: number; y: number; paid: boolean }) {
  return (
    <>
      <Flat plan={rect(x + 6, y + 6, 104, 34)} z={Z} fill={INK} opacity={0.14} />
      <Box x={x} y={y} z={Z} w={100} d={34} h={18} tone={TONE.teal} />
      <Box x={x + 7} y={y + 14} z={Z + 18} w={86} d={6} h={100} />
      <g transform={on.left(x + 7, y + 20, Z + 118)}>
        <text x="9" y="18" fontSize="11" {...text}>INVOICE</text>
        <text x="9" y="30" fontSize="8.5" {...text} fontWeight={600}>INV-0318</text>
        {[38, 47].map((v, k) => <rect key={v} x="9" y={v} width={[64, 48][k]} height="4" rx="2" fill={INK} fillOpacity=".2" />)}
        <text x="9" y="73" fontSize="18" letterSpacing="-.6" {...text}>4,200</text>
        <text x="9" y="88" fontSize="8.5" {...text} fontWeight={600}>USDC</text>
      </g>
      <g className="jlm-pop" data-on={paid || undefined}>
        <g transform={`${on.left(x + 7, y + 20, Z + 118)} translate(55 84) rotate(-7)`}>
          <rect x="-25" y="-11" width="50" height="21" rx="5" fill={TONE.mint[1]} stroke={INK} strokeWidth="1.8" />
          <text y="4.600" textAnchor="middle" fontSize="13" {...text}>PAID</text>
        </g>
      </g>
    </>
  );
});

/** The phone of whoever sends. */
const Phone = memo(function Phone({ x, y, amount, coin, act, done }: { x: number; y: number; amount: string; coin: CoinKind; act: string; done: boolean }) {
  return (
    <>
      <Flat plan={rect(x + 4, y + 3, 56, 17)} z={Z} fill={INK} opacity={0.18} />
      <Box x={x - 3} y={y - 4} z={Z} w={58} d={16} h={5} tone={TONE.gold} />
      <Box x={x} y={y} z={Z + 5} w={52} d={6} h={92} tone={MORE.ink} />
      <g transform={on.left(x, y + 6, Z + 97)}>
        <rect x="3.5" y="4" width="45" height="84" rx="4.500" fill={WHITE} stroke={INK} strokeWidth="1" />
        <text x="26" y="17" textAnchor="middle" fontSize="7.5" {...text} fontWeight={600}>You send</text>
        <text x="26" y="33" textAnchor="middle" fontSize="15" letterSpacing="-.6" {...text}>{amount}</text>
        <g transform="translate(26 49)">
          <Disc way="us" r={9.500} t={0} kind={coin} />
        </g>
        <rect x="8" y="66" width="36" height="16" rx="5" fill={TONE.mint[1]} stroke={INK} strokeWidth="1.2" />
        <g className="jlm-swap" data-on={!done || undefined}>
          <text x="26" y="77.700" textAnchor="middle" fontSize="10" {...text}>{act}</text>
        </g>
        <g className="jlm-swap" data-on={done || undefined}>
          <path d="M20.500 74l4 4.200 7.500-8.400" fill="none" stroke={INK} strokeWidth="2.800" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </g>
    </>
  );
});

/** A stand for one way money comes in. The one playing stands up on a gold rim. */
function Stand({ y, up, children }: { y: number; up: boolean; children: ReactNode }) {
  return (
    <g className="jlm-stand" data-up={up || undefined}>
      <Prism plan={round(-154, y - 1, 122, 86, 18)} h={9} tone={MORE.deep} />
      <g className="jlm-rim">
        <Prism plan={round(-154, y - 1, 122, 86, 18)} h={9} tone={TONE.gold} dots={false} />
      </g>
      <g className="jlm-stand-up">
        <Prism plan={round(-150, y + 3, 114, 78, 15)} z={9} h={15} tone={MORE.pale} />
        {children}
        <Box x={-41} y={y + 25} z={20} w={17} d={34} h={5} tone={up ? TONE.gold : MORE.pale} />
        {[33, 42, 51].map((v) => <path key={v} d={`M${pts([[-37, y + v, 25]])}L${pts([[-28, y + v, 25]])}`} stroke={INK} strokeOpacity=".45" strokeWidth="1.500" strokeLinecap="round" />)}
      </g>
    </g>
  );
}

/** A card and the machine that reads it. Bank and card are not open yet, so it carries a sign. */
const Card = memo(function Card({ y }: { y: number }) {
  return (
    <>
      <Flat plan={rect(-142, y + 22, 88, 16)} z={24} fill={INK} opacity={0.16} />
      <Box x={-146} y={y + 14} z={24} w={86} d={14} h={8} tone={TONE.teal} />
      <Box x={-140} y={y + 19} z={32} w={74} d={4} h={48} tone={['var(--iso-sea-1)', 'var(--iso-sea-2)', 'var(--iso-sea-3)']} />
      <g transform={on.left(-140, y + 23, 80)}>
        <rect x="8" y="13" width="14" height="11" rx="2" fill={TONE.gold[1]} stroke={INK} strokeWidth="1.1" />
        <rect x="8" y="31" width="42" height="4" rx="2" fill={WHITE} fillOpacity=".9" />
        <rect x="8" y="38.500" width="24" height="3.500" rx="1.700" fill={WHITE} fillOpacity=".6" />
        <circle cx="56" cy="13" r="5.500" fill={TONE.peach[1]} />
        <circle cx="62" cy="13" r="5.500" fill={TONE.gold[1]} fillOpacity=".9" />
      </g>
      <g className="jlm-sign">
        <Box x={-100} y={y + 58} z={24} w={4} d={4} h={16} tone={MORE.ink} />
        <Box x={-134} y={y + 57} z={40} w={72} d={5} h={22} tone={TONE.gold} />
        <g transform={on.left(-134, y + 62, 62)}>
          <text x="36" y="15.500" textAnchor="middle" fontSize="13" letterSpacing=".3" {...text}>COMING</text>
        </g>
      </g>
    </>
  );
});

/** What rides the belt, for each way in, one after the other. Each stands with its foot at 0, 0. */
const pile = (kind: CoinKind, n: number) => Array.from({ length: n }, (_, i) => <Coin key={i} x={0} y={0} r={17} h={8} n={2} kind={kind} />);
const RIDE = [
  { gap: 0.16, ride: 1.66, load: pile('usdt', 5) },
  { gap: 0.17, ride: 1.43, load: pile('usdc', 6) },
  { gap: 0.21, ride: 1.2, load: [<Crate key="c" x={-13} y={-22} l={44} d={26} h={24} along="y" tone={STEEL.gold} ink={INK} />, ...pile('usdc', 5)] },
];
/** The dollars that come out: how many, and how far apart. The last is drawn first, as it is the furthest from us. */
const OUT = [2, 1, 0];
const APART = 0.36;
const wait = (i: number) => ({ '--after': `${(i * APART).toFixed(2)}s` }) as CSSProperties;

/** Where the dollars pile up beside the wallet, one pile for each way that works. */
const STACKS = [[604, 74], [648, 76], [690, 74]] as const;

/** The floor, laid with slabs. */
const FLOOR = (
  <>
    <Flat plan={round(-190, -112, 900, 236, 40)} z={-34} fill={INK} opacity={0.16} />
    <Flat plan={round(-190, 70, 262, 530, 40)} z={-34} fill={INK} opacity={0.16} />
    <Prism plan={rect(-92, -90, 762, 190)} z={-18} h={18} tone={TONE.paper} />
    <Prism plan={rect(-166, 100, 212, 476)} z={-18} h={18} tone={TONE.paper} />
    <g stroke={INK} strokeOpacity=".12" strokeWidth="1.300">
      {Array.from({ length: 7 }, (_, k) => 4 + k * 94).map((x) => <path key={x} d={`M${pts([[x, -90, 0]])}L${pts([[x, 100, 0]])}`} />)}
      {[-28, 36].map((y) => <path key={y} d={`M${pts([[-92, y, 0]])}L${pts([[670, y, 0]])}`} />)}
      {Array.from({ length: 5 }, (_, k) => 200 + k * 92).map((y) => <path key={y} d={`M${pts([[-166, y, 0]])}L${pts([[46, y, 0]])}`} />)}
    </g>
  </>
);

type Props = { way: number; phase: number; run: number; stacks: number };
/**
 * The money machine, drawn part for part from the picture on the old page
 * (Sky, 26 Dec 2026) so every part can move: four ways in along one belt, the
 * funnel, the wheels under glass, the check, the press, and the business's
 * own wallet at the end. phase: 0 wakes up, 1 rides in, 2 the wheels and the
 * check, 3 the press, 4 down the slide, 5 in the wallet. The money comes as a
 * line of coins, so the first is through the check while the last still rides.
 */
export default function MachineScene({ way, phase, run, stacks }: Props) {
  const works = way < 3;
  const y0 = PAD[way] + 42;
  const train = RIDE[Math.min(way, 2)];
  const ride = { '--p0': move(way ? -44 : -62, y0, 33), '--p1': move(-26, y0, 33), '--p2': move(0, y0, BELT), '--p3': move(0, 216, BELT), '--p4': move(0, 70, 122), '--p5': move(0, 30, 140), '--p6': move(0, 4, 92) } as CSSProperties;
  const ok = works && phase >= 2;
  const rolls = works && (phase === 1 || phase === 2);
  const makes = ok && phase < 5;
  const target = STACKS[Math.min(way, 2)];
  return (
    <svg className="jlm-scene" viewBox="-640 -192 1296 612" aria-hidden data-phase={works ? phase : undefined} style={{ '--gap': `${train.gap}s`, '--ride': `${train.ride}s`, '--many': train.load.length } as CSSProperties}>
      <IsoDefs />
      <clipPath id="jlm-glass">
        <polygon points={pts(span(130, 262))} />
      </clipPath>

      {FLOOR}

      {/* The funnel */}
      <Flat plan={rect(-40, -38, 112, 108)} z={0} fill={INK} opacity={0.14} />
      <Box x={-50} y={-50} w={100} d={100} h={50} tone={TONE.teal} />
      <g transform={on.left(-50, 50, 50)}>
        <circle cx="16" cy="19" r="9" fill={TONE.paper[0]} stroke={INK} strokeWidth="1.500" />
        <path className="jlm-dial" d="M16 19l4.600-4.600" stroke={INK} strokeWidth="2" strokeLinecap="round" />
      </g>
      {/* The way out of it */}
      <g transform={on.right(50, 50, 50)}>
        <path d="M18 50V25a10 10 0 0 1 10-10h44a10 10 0 0 1 10 10v25z" fill={INK} />
        <path d="M18 50V25a10 10 0 0 1 10-10h44a10 10 0 0 1 10 10v25" fill="none" stroke={TONE.paper[2]} strokeWidth="3" />
      </g>
      <Box x={-39} y={-39} z={50} w={78} d={78} h={6} />
      <g className="jlm-funnel">
        <Face p={[[-68, 68, 112], [68, 68, 112], [35, 35, 56], [-35, 35, 56]]} fill={TONE.teal[1]} />
        <polygon points={pts([[-68, 68, 112], [68, 68, 112], [35, 35, 56], [-35, 35, 56]])} fill="url(#jl-iso-fall)" opacity=".7" />
        <Face p={[[68, 68, 112], [68, -68, 112], [35, -35, 56], [35, 35, 56]]} fill={TONE.teal[2]} />
        <polygon points={pts([[68, 68, 112], [68, -68, 112], [35, -35, 56], [35, 35, 56]])} fill="url(#jl-iso-dots)" />
        {/* Inside */}
        <clipPath id="jlm-mouth">
          <polygon points={pts([[-58, -58, 124], [58, -58, 124], [58, 58, 124], [-58, 58, 124]])} />
        </clipPath>
        <polygon points={pts([[-58, -58, 124], [58, -58, 124], [58, 58, 124], [-58, 58, 124]])} fill={TONE.teal[2]} />
        <g clipPath="url(#jlm-mouth)">
          <Face p={[[-58, 58, 124], [-58, -58, 124], [-30, -30, 60], [-30, 30, 60]]} fill={TONE.teal[1]} />
          <Face p={[[-58, -58, 124], [58, -58, 124], [30, -30, 60], [-30, -30, 60]]} fill={TONE.teal[2]} />
          <g className="jlm-heap" data-on={rolls || undefined}>
            <Coin x={-18} y={-20} z={78} r={17} h={7} kind="usd" />
            <Coin x={18} y={-22} z={76} r={17} h={7} kind="usdt" />
            <Coin x={-20} y={16} z={76} r={17} h={7} kind="usdc" />
            <Coin x={14} y={10} z={84} r={17} h={7} kind="usd" />
          </g>
        </g>
        {[[[-68, -68], [68, -68], [58, -58], [-58, -58]], [[-68, -68], [-58, -58], [-58, 58], [-68, 68]]].map((q, i) => <Face key={i} p={q.map(([x, y]) => [x, y, 124] as P3)} fill={TONE.teal[0]} />)}
        {rolls ? <g key={run} data-way={way} style={ride}>{train.load.map((x, i) => <g key={i} className="jlm-drop" style={{ '--i': i } as CSSProperties}>{x}</g>)}</g> : null}
        <Face p={[[-68, 68, 124], [68, 68, 124], [68, 68, 112], [-68, 68, 112]]} fill={TONE.teal[1]} />
        <Face p={[[68, 68, 124], [68, -68, 124], [68, -68, 112], [68, 68, 112]]} fill={TONE.teal[2]} />
        {[[[-68, 68], [-58, 58], [58, 58], [68, 68]], [[68, -68], [68, 68], [58, 58], [58, -58]]].map((q, i) => <Face key={i} p={q.map(([x, y]) => [x, y, 124] as P3)} fill={TONE.teal[0]} />)}
      </g>

      <g transform={`translate(${(-44 * 0.866).toFixed(1)} -22)`}>
      {/* The wheels under glass, and the rail that runs through under them */}
      <Flat plan={rect(124, -48, 156, 120)} z={0} fill={INK} opacity={0.13} />
      <polygon points={pts(span(130, 262))} fill={TONE.teal[1]} />
      <g clipPath="url(#jlm-glass)">
        <g transform={`${on.left(130, -14, 98)} translate(-13 -3) scale(1.14)`}>
          <Gears fast={ok} />
        </g>
      </g>
      <Rail {...RAILS.glass} fast={makes} />
      {makes ? (
        <g key={`i${run}`} style={{ '--p0': move(100, 0, LINE), '--p1': move(262, 0, LINE) } as CSSProperties}>
          {OUT.map((i) => <g key={i} className="jlm-in" style={wait(i)}><Coin x={0} y={0} r={17} h={8} kind="usd" /></g>)}
        </g>
      ) : null}
      <polygon points={pts(span(130, 262))} fill="var(--iso-water-1)" fillOpacity=".16" {...line} />
      <g clipPath="url(#jlm-glass)">
        <polygon points={pts([[140, 38, 84], [262, 38, 84], [262, 46, 70], [140, 46, 70]])} fill={WHITE} fillOpacity=".34" />
        <polygon points={pts([[140, 50, 60], [208, 50, 60], [208, 52, 54], [140, 52, 54]])} fill={WHITE} fillOpacity=".3" />
      </g>
      <Face p={span(118, 130)} fill={TONE.paper[1]} />
      <Face p={span(262, 276)} fill={TONE.paper[1]} />
      {/* The open end */}
      <polygon points={pts(arch(276, HALF, 180).concat([[276, -HALF, 0]]))} fill={TONE.paper[2]} {...line} />
      <polygon points={pts(arch(276, 33, 180).concat([[276, -33, 0]]))} fill={INK} {...line} />

      {/* The check, and the belt through it */}
      <Flat plan={rect(338, -58, 40, 132)} z={0} fill={INK} opacity={0.12} />
      <Box x={334} y={-64} w={28} d={22} h={88} />
      <Box x={492} y={-84} w={34} d={26} h={150} />
      <Rail {...RAILS.check} fast={makes} />
      <Drum x={508} y={0} r={46} h={19} tone={TONE.teal} />
      <Drum x={508} y={0} z={19} r={46} h={6} tone={TONE.paper} />
      <Drum x={508} y={0} z={25} r={27} h={3} tone={MORE.ink} />
      {makes ? (
        <g key={`b${run}`} style={{ '--p0': move(284, 0, LINE), '--p1': move(466, 0, LINE), '--p2': move(508, 0, 28) } as CSSProperties}>
          {OUT.map((i) => (
            <g key={i} style={wait(i)}>
              <g className="jlm-blank"><Coin x={0} y={0} r={17} h={8} kind="usd" /></g>
              <g className="jlm-was"><Coin x={508} y={0} z={28} r={17} h={8} kind="usd" /></g>
              <g className="jlm-is"><Coin x={508} y={0} z={28} r={17} h={8} kind="usdc" /></g>
            </g>
          ))}
        </g>
      ) : null}
      <Box x={334} y={42} w={28} d={22} h={88} />
      <Box x={328} y={-70} z={88} w={40} d={140} h={28} tone={TONE.teal} />
      <Box x={324} y={-74} z={116} w={48} d={148} h={6} tone={TONE.mint} />
      <g transform={on.right(368, 70, 116)}>
        <text x="58" y="20.500" textAnchor="middle" fontSize="17.500" {...text} fill={WHITE}>CHECK</text>
        <rect x="100" y="6" width="30" height="16" rx="8" fill={INK} />
        <circle className="jlm-lamp" data-on={ok || undefined} cx="122" cy="14" r="5" />
      </g>
      <g transform={on.right(362, 64, 88)}>
        <rect x="6" y="22" width="9" height="30" rx="4.500" fill={ok ? TONE.mint[1] : MORE.ink[0]} stroke={INK} strokeWidth="1.300" />
      </g>

      {/* The press */}
      <g className="jlm-press" data-down={makes || undefined}>
        <Drum x={508} y={0} z={98} r={9} h={72} tone={MORE.moon} />
        <Drum x={508} y={0} z={82} r={27} h={18} tone={TONE.gold} />
      </g>
      <Box x={490} y={-86} z={150} w={38} d={112} h={24} tone={TONE.teal} />
      <g transform={on.left(490, 26, 174)}>
        <circle cx="19" cy="12" r="5.500" fill={TONE.gold[1]} stroke={INK} strokeWidth="1.300" />
      </g>

      {/* Down the rollers, by its own weight */}
      <Rail {...RAILS.down} />

      {/* The business's own wallet */}
      <Drum x={658} y={4} r={52} h={7} tone={TONE.paper} />
      <Drum x={658} y={4} z={7} r={47} h={3} tone={TONE.gold} />
      <Drum x={658} y={4} z={10} r={44} h={12} tone={['var(--hub-2)', TONE.teal[1], TONE.teal[2]] as Tone} />
      <RaisedMark x={658} y={4} z={22} s={64} h={9} />
      {makes ? (
        <g key={`u${run}`} style={{ '--p0': move(508, 0, 28), '--p1': move(550, 0, 28), '--p2': move(614, 0, 18), '--p3': move((614 + target[0]) / 2, 40, 58), '--p4': move(target[0], target[1], 20) } as CSSProperties}>
          {OUT.map((i) => <g key={i} className="jlm-slide" style={wait(i)}><Coin x={0} y={0} r={17} h={8} kind="usdc" /></g>)}
        </g>
      ) : null}
      <Prism plan={round(578, 51, 136, 46, 21)} h={4} tone={MORE.pale} />
      {STACKS.map(([x, y], i) => (
        <g key={i}>
          <Coin x={x} y={y} z={4} r={17} h={8} n={2} kind="usdc" />
          {[0, 1, 2].map((n) => (
            <g key={n} className="jlm-more" data-on={stacks > i || (makes && way === i) || undefined} data-now={(makes && way === i) || undefined} style={{ '--after': way === i ? `${(1.72 + n * APART).toFixed(2)}s` : '0s' } as CSSProperties}>
              <Coin x={x} y={y} z={20 + n * 8} r={17} h={8} kind="usdc" />
            </g>
          ))}
        </g>
      ))}
      </g>

      {/* The ways in: the last one stands nearest the funnel, so it is drawn first */}
      <Stand y={PAD[3]} up={way === 3}><Card y={PAD[3]} /></Stand>
      {[2, 1, 0].map((k) => (
        <Stand key={k} y={PAD[k]} up={way === k}>
          {k === 2 ? (
            <>
              <Shade x={-140} y={PAD[2] + 32} z={24} w={92} d={38} />
              <Crate x={-140} y={PAD[2] + 32} z={24} l={92} d={38} h={42} tone={STEEL.gold} who="kinabalu" ink={INK} />
            </>
          ) : k === 1 ? (
            <Invoice x={-144} y={PAD[1] + 26} paid={way === 1 && phase >= 3} />
          ) : (
            <>
              <Phone x={-144} y={PAD[0] + 36} amount="2,500" coin="usdt" act="SEND" done={way === 0 && phase >= 1} />
              {[0, 1, 2, 3, 4].map((n) => (
                <g key={n} className="jlm-left" data-gone={(way === 0 && phase >= 1) || undefined} style={{ '--i': 4 - n } as CSSProperties}>
                  <Coin x={-62} y={PAD[0] + 44} z={24 + n * 8} r={17} h={8} kind="usdt" />
                </g>
              ))}
            </>
          )}
        </Stand>
      ))}
      <Rail {...RAILS.ways} fast={rolls} />
      {rolls ? <g key={`r${run}`} data-way={way} style={ride}>{train.load.map((x, i) => <g key={i} className="jlm-ride" style={{ '--i': i } as CSSProperties}>{x}</g>)}</g> : null}
    </svg>
  );
}
