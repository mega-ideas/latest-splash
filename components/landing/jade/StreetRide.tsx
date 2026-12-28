import { memo, type CSSProperties } from 'react';

import { at, Box, Coin, Flat, INK, line, MORE, on, Prism, RaisedMark, rect, round, TONE, WHITE, type Tone } from './kit';
import { Arm, Driver } from './People';
import { LOAD, LOADS, safeAt } from './StreetScene';

const f = (v: number) => v.toFixed(1);
const go = (x: number, y: number, z: number) => at(x, y, z).map(f).join(' ');
const pane = (...p: [number, number, number][]) => p.map(([x, y, z]) => at(x, y, z).map(f).join(',')).join(' ');
const TYRE = [0, 1, 2, 3, 4, 5, 6];
const BODY: Tone = TONE.gold;
const ROOF_TONE: Tone = TONE.teal;
/** The mudguard over the front wheel, seen from the side. */
const GUARD = 'M-17.500 0A18.500 18.500 0 0 1 12-14';
const RIM: Tone = [WHITE, 'var(--iso-paper-2)', 'var(--iso-paper-3)'];
/** How high the roof is, where the driver sits (in the middle), and where the hands are on the bar: one each side. */
const [ROOF, SEAT, BAR] = [140, { x: 6, y: 0, z: 36 }, { x: 34, y: 17, z: 70 }];

/** The two piles in the open back. */
const PILE = [[-58, -1], [-26, 3]];
/** One hop from its pile to the pile in the wallet, in eight steps. */
const flight = ({ home, from, on: level }: (typeof LOADS)[number]) => {
  const a = at(PILE[home][0], PILE[home][1], 23 + from * LOAD);
  const b = safeAt(home, level);
  const high = 520;
  return Object.fromEntries(Array.from({ length: 9 }, (_, k) => {
    const t = k / 8;
    return [`--p${k}`, `translate(${f(a[0] + (b[0] - a[0]) * t)}px, ${f(a[1] + (b[1] - a[1]) * t - high * t * (1 - t))}px)`];
  }));
};

/** A wheel that stands along the street: seven rings for its width, a rim, and a hub that turns. */
const Wheel = ({ x, y, r }: { x: number; y: number; r: number }) => (
  <>
    {TYRE.map((k) => <circle key={`o${k}`} transform={on.left(x, y + k * 1.4, r)} r={r} fill={INK} stroke={INK} strokeWidth="2.6" />)}
    {TYRE.map((k) => <circle key={k} transform={on.left(x, y + k * 1.4, r)} r={r} fill={MORE.ink[k === 6 ? 1 : 2]} />)}
    <g transform={on.left(x, y + 8.4, r)}>
      <circle r={f(r * 0.8)} fill="none" stroke={INK} strokeOpacity=".5" strokeWidth="1.2" />
      <circle r={f(r * 0.62)} fill={WHITE} stroke={INK} strokeWidth="1.4" />
      <g className="jlw-wheel">
        <path d={`M${f(-r * 0.6)} 0H${f(r * 0.6)}M${f(-r * 0.3)} ${f(-r * 0.52)}L${f(r * 0.3)} ${f(r * 0.52)}M${f(r * 0.3)} ${f(-r * 0.52)}L${f(-r * 0.3)} ${f(r * 0.52)}`} stroke={INK} strokeWidth="1.600" />
        <circle r={f(r * 0.24)} fill={TONE.gold[1]} stroke={INK} strokeWidth="1.3" />
      </g>
    </g>
  </>
);

/**
 * The payment on its way (Sky, 26 Dec 2026): a tuk-tuk, the three-wheeler that
 * carries everything in Southeast Asia, with the USDC in its open back. One
 * wheel in front, two behind, and the driver in the middle with both hands on
 * the bar. x is ahead, 0, 0 its middle on the road. What is furthest away is
 * drawn first.
 */
export default memo(function StreetRide({ paid }: { paid: string }) {
  const post = (x: number, y: number) => <Box x={x} y={y} z={48} w={4} d={4} h={ROOF - 46} tone={MORE.ink} />;
  const [sx, sy] = at(SEAT.x, SEAT.y, SEAT.z);
  const [near, far] = [at(BAR.x, BAR.y, BAR.z), at(BAR.x, -BAR.y, BAR.z)];
  return (
    <svg viewBox="-150 -196 300 270" aria-hidden>
      <Flat plan={round(-88, -26, 184, 70, 18)} fill={INK} opacity={0.32} />
      {/* The far wheel behind, seen under the floor */}
      <Wheel x={-46} y={-32} r={15} />
      <g className="jlw-body">
        <Prism plan={[[-84, -30], [36, -30], [54, -13], [54, 13], [36, 30], [-84, 30]]} z={14} h={8} tone={MORE.ink} dots={false} />
        {/* The open back: two far sides, the money, and the side with the amount on it */}
        <Box x={-82} y={-30} z={22} w={5} d={60} h={27} tone={BODY} />
        <Box x={-78} y={-30} z={22} w={70} d={5} h={27} tone={BODY} />
        <Flat plan={rect(-77, -25, 69, 50)} z={22.5} fill={MORE.ink[1]} />
        {[...LOADS].reverse().map(({ i, home, from }) => (
          <g key={i} className="jlw-load" style={{ '--i': i } as CSSProperties}>
            <Coin x={PILE[home][0]} y={PILE[home][1]} z={23 + from * LOAD} r={16.5} h={LOAD / 2} n={2} kind="usdc" />
          </g>
        ))}
        <Box x={-82} y={25} z={22} w={74} d={5} h={27} tone={BODY} />
        <text transform={on.left(-45, 30, 49)} y="12" textAnchor="middle" fontSize="10.200" letterSpacing="-.3" fill={INK} fontWeight={900} fontFamily="inherit">{paid} USDC</text>
        {/* The cab: its back wall, two far posts, a bench as wide as the cab */}
        <Box x={-8} y={-30} z={22} w={5} d={60} h={58} tone={TONE.teal} />
        {post(-7, -30)}
        {post(44, -27)}
        <Box x={-3} y={-24} z={22} w={26} d={48} h={13} tone={TONE.peach} />
        <Box x={-3} y={-24} z={35} w={6} d={48} h={27} tone={TONE.peach} />
        <g transform={`translate(${f(sx)} ${f(sy)})`}><Driver /></g>
        {/* Far arm, the bar with its two mirrors, and the arm on our side */}
        <Arm from={[sx + 9, sy - 25]} bend={[sx + 22, sy - 14]} to={[far[0], far[1] + 1]} turn={-24} />
        <path d={`M${go(44, 0, 50)}L${go(BAR.x, 0, BAR.z)}M${go(BAR.x, -BAR.y - 5, BAR.z + 1)}L${go(BAR.x, BAR.y + 5, BAR.z + 1)}`} fill="none" stroke={INK} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        <Arm from={[sx - 9, sy - 25]} bend={[sx - 4, sy - 8]} to={near} turn={-24} />
        {/* The nose gets narrower towards the one wheel in front */}
        <Prism plan={[[38, -29], [48, -29], [64, -15], [64, 15], [48, 29], [38, 29]]} z={22} h={30} tone={BODY} dots={false} />
        <Prism plan={[[36, -31], [49, -31], [67, -16], [67, 16], [49, 31], [36, 31]]} z={49} h={5} tone={RIM} dots={false} />
        <g transform={on.right(64, 0, 38)}>
          <circle r="9.800" fill={MORE.ink[1]} {...line} />
          <circle r="7" fill={TONE.gold[0]} {...line} strokeWidth="1.200" />
          <path d="M-4-2.400A4.800 4.800 0 0 1 0-4.800" fill="none" stroke={WHITE} strokeWidth="2" strokeLinecap="round" />
        </g>
        {/* The side of the nose on our side: a small lamp, and the name */}
        <polygon points={pane([48, 29, 40], [54, 23.8, 40], [54, 23.8, 33], [48, 29, 33])} fill={TONE.peach[1]} {...line} strokeWidth="1.200" />
      </g>
      {/* The wheel in front: its fork, the wheel, and the guard over it */}
      <path d={`M${go(60, -6, 26)}L${go(74, -6, 15)}`} stroke={INK} strokeWidth="5" strokeLinecap="round" />
      <Wheel x={76} y={-5} r={15} />
      <g className="jlw-body">
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((k) => <path key={`i${k}`} d={GUARD} transform={on.left(76, -5.500 + k, 16)} fill="none" stroke={INK} strokeWidth="6.400" strokeLinecap="round" />)}
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((k) => <path key={k} d={GUARD} transform={on.left(76, -5.500 + k, 16)} fill="none" stroke={k === 10 ? BODY[1] : BODY[0]} strokeWidth="3.400" strokeLinecap="round" />)}
        <path d={`M${go(58, 6, 26)}L${go(76, 6, 15)}`} stroke={INK} strokeWidth="5" strokeLinecap="round" />
        <path d={`M${go(58, 6, 26)}L${go(76, 6, 15)}`} stroke={MORE.moon[1]} strokeWidth="2.200" strokeLinecap="round" />
        {/* Glass in front of the driver, and the roof with our mark */}
        <polygon points={pane([58, -26, 54], [58, 26, 54], [49, 26, ROOF], [49, -26, ROOF])} fill="var(--iso-water-1)" fillOpacity=".17" stroke={INK} strokeWidth="1.800" strokeLinejoin="round" />
        <polygon points={pane([57.600, -21, 58], [57.600, -14, 58], [49.500, -14, ROOF - 6], [49.500, -21, ROOF - 6])} fill={WHITE} fillOpacity=".5" />
        {post(-7, 26)}
        <path d={`M${go(58, 26, 54)}L${go(49, 26, ROOF)}`} stroke={INK} strokeWidth="5" strokeLinecap="round" />
        <Prism plan={round(-15, -35, 76, 68, 12)} z={ROOF} h={5} tone={RIM} dots={false} />
        <Prism plan={round(-13, -33, 72, 64, 12)} z={ROOF + 5} h={7} tone={ROOF_TONE} dots={false} />
        <RaisedMark x={23} y={-1} z={ROOF + 12} s={58} h={6} />
      </g>
      {/* The near back wheel, whole, under its arch */}
      <path d="M-21 6V0A20 20 0 0 1 19 0V6Z" transform={on.left(-46, 31, 14)} fill={BODY[1]} {...line} />
      <Wheel x={-46} y={25} r={15} />
      {/* At the last house the money goes home: over the roof, through the door of the wallet */}
      {LOADS.map((l) => (
        <g key={l.i} className="jlw-fly" style={{ '--i': l.i, ...flight(l) } as CSSProperties}>
          <Coin x={0} y={0} r={16.5} h={LOAD / 2} n={2} kind="usdc" />
        </g>
      ))}
    </svg>
  );
});
