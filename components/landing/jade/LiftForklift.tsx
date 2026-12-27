import { memo, type ReactNode } from 'react';

import { at, Box, Coin, INK, line, MORE, on, Prism, TONE, WHITE, type Tone } from './kit';
import { Forks, Truck, turned } from './LiftTruck';

/*
 * The ground floor in motion (Sky, 26 Dec 2026): the lift opens to the road, a
 * forklift takes the USDC out and stacks it at SPLASH; scrolling up brings it
 * back. All of it is one number, a, from 0 (in the lift) to 1 (stacked), so it
 * runs both ways. Everything is measured from the ground's own back corner.
 */
const f = (v: number) => v.toFixed(1);
const clamp = (v: number) => Math.min(1, Math.max(0, v));
/** How far one part of the job is, eased at both ends. */
const part = (a: number, from: number, to: number) => {
  const t = clamp((a - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const mix = (p: number, q: number, t: number) => p + (q - p) * t;

/** The middle of the lift, and its right face, where the doors are. */
export const LIFT = { x: 180, y: 340 };
const DOORS = LIFT.x + 34;
/** Where the stack goes: the middle of the SPLASH box, and how high the box is. */
export const SPOT = { x: 414, y: 129, h: 28 };
/** From the front wheels to the middle of what lies on the forks. */
const REACH = 48;
/** The ways it can stand: from facing the lift to facing SPLASH. */
const WAYS = [180, 195, 210, 225, 240, 255, 270];

/** Where everything is at a. */
export function scene(a: number) {
  const way = Math.round(part(a, 0.5, 0.63) * (WAYS.length - 1));
  const rad = (WAYS[way] * Math.PI) / 180;
  const x = a < 0.23 ? mix(292, LIFT.x + REACH, part(a, 0.05, 0.19)) : mix(LIFT.x + REACH, SPOT.x, part(a, 0.25, 0.51));
  const y = a < 0.84 ? mix(LIFT.y, SPOT.y + REACH, part(a, 0.62, 0.8)) : mix(SPOT.y + REACH, 360, part(a, 0.86, 1));
  const lift = a < 0.5 ? mix(10, 16, part(a, 0.2, 0.25)) : a < 0.8 ? mix(16, SPOT.h + 10, part(a, 0.52, 0.66)) : mix(SPOT.h + 10, SPOT.h, part(a, 0.8, 0.85));
  const held = a > 0.2 && a < 0.85;
  const load = held ? { x: x + REACH * Math.cos(rad), y: y + REACH * Math.sin(rad), z: lift } : a <= 0.2 ? { ...LIFT, z: 10 } : { x: SPOT.x, y: SPOT.y, z: SPOT.h };
  return { way, x, y, load, forks: a >= 0.85 ? mix(SPOT.h, 7, part(a, 0.9, 1)) : lift, open: part(a, 0, 0.08) };
}
const shift = (x: number, y: number, z = 0) => `translate(${at(x, y, z).map(f).join(' ')})`;

/** Moves the ground floor to a, straight on the page: nothing here goes through React. */
export function yardOf(root: HTMLElement) {
  const all = (name: string) => [...root.querySelectorAll<SVGElement>(`[data-${name}]`)];
  const [doors, trucks, rises, ways, loads] = ['door', 'truck', 'rise', 'way', 'load'].map(all);
  let was = -1;
  return (a: number) => {
    if (a === was) return;
    was = a;
    const s = scene(a);
    doors.forEach((el, k) => el.setAttribute('transform', shift(0, (k ? 33 : -33) * s.open)));
    trucks.forEach((el) => el.setAttribute('transform', shift(s.x, s.y)));
    rises.forEach((el) => el.setAttribute('transform', `translate(0 ${f(-s.forks)})`));
    ways.forEach((el) => { el.style.display = Number(el.dataset.way) === s.way ? '' : 'none'; });
    // Drawn twice: inside the lift, behind its front post, and out here. It changes over in the doorway.
    const out = s.load.x > DOORS + 1;
    loads.forEach((el) => {
      el.style.display = (el.dataset.load === 'out') === out ? '' : 'none';
      el.setAttribute('transform', shift(s.load.x, s.load.y, s.load.z));
    });
  };
}

/** One drawing for each way it can stand. Only one shows at a time. */
const Ways = ({ children }: { children: (deg: number) => ReactNode }) => WAYS.map((deg, k) => <g key={deg} data-way={k} style={k ? { display: 'none' } : undefined}>{children(deg)}</g>);

/** What is being paid: USDC on a pallet. */
export const Load = memo(function Load() {
  return (
    <>
      <Ways>
        {(deg) => {
          const { go } = turned(deg);
          return <Prism plan={[go(-21, -21), go(21, -21), go(21, 21), go(-21, 21)]} h={8} tone={MORE.moon} />;
        }}
      </Ways>
      <Coin x={0} y={0} z={8} r={18.5} h={8} n={6} kind="usdc" />
    </>
  );
});

const GLASS: Tone = ['var(--iso-water-1)', 'var(--iso-pale-2)', 'var(--iso-pale-3)'];
/** Half of the lift's door on this floor, shut. */
const Door = ({ y }: { y: number }) => (
  <>
    <polygon points={[at(DOORS, y, 96), at(DOORS, y + 33, 96), at(DOORS, y + 33, 3), at(DOORS, y, 3)].map((p) => p.map(f).join(',')).join(' ')} fill="var(--iso-teal-1)" {...line} strokeWidth="1.8" />
    <polygon points={[at(DOORS, y + 5, 88), at(DOORS, y + 28, 88), at(DOORS, y + 28, 12), at(DOORS, y + 5, 12)].map((p) => p.map(f).join(',')).join(' ')} fill="var(--iso-water-1)" fillOpacity=".7" stroke={INK} strokeWidth="1.2" />
  </>
);

/** The part of the picture this happens in, so that only this part is drawn again. */
export const YARD = { x: -230, y: 96, w: 560, h: 330 };
export const Yard = memo(function Yard() {
  const [y0, y1] = [LIFT.y - 33, LIFT.y + 33];
  return (
    <svg viewBox={`${YARD.x} ${YARD.y} ${YARD.w} ${YARD.h}`} aria-hidden>
      <g data-door><Door y={y0} /></g>
      <g data-door><Door y={y1 - 33} /></g>
      {/* The front of the lift: glass on both sides, gold round the doors, and which floor this is */}
      <Box x={DOORS} y={y0 - 20} w={4} d={14} h={96} tone={GLASS} />
      <Box x={DOORS} y={y0 - 6} w={7} d={6} h={98} tone={TONE.gold} />
      <Box x={DOORS} y={y0 - 20} z={98} w={8} d={y1 - y0 + 58} h={24} tone={TONE.teal} />
      <g transform={on.right(DOORS + 8, y1, 122)}>
        <text x="33" y="17.500" fontSize="15" letterSpacing=".6" textAnchor="middle" fill={WHITE} fontWeight={900} fontFamily="inherit">GROUND</text>
      </g>
      <g data-truck>
        <Ways>{(deg) => <Forks deg={deg} />}</Ways>
      </g>
      <g data-load="out" style={{ display: 'none' }}><Load /></g>
      <Box x={DOORS} y={y1} w={7} d={6} h={98} tone={TONE.gold} />
      <Box x={DOORS} y={y1 + 6} w={4} d={32} h={96} tone={GLASS} />
      <g data-truck>
        <Ways>{(deg) => <Truck deg={deg} />}</Ways>
      </g>
    </svg>
  );
});
