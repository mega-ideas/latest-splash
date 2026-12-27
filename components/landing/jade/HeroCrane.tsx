import type { CSSProperties, ReactNode } from 'react';

import { at, Box, Drum, Flat, INK, line, MORE, move, on, rect, TONE, WHITE, type Tone } from './kit';

const xy = (x: number, y: number, z = 0) => at(x, y, z).map((v) => v.toFixed(1)).join(' ');
const STEEL: Tone = ['var(--steel-1)', 'var(--steel-2)', 'var(--steel-3)'];

/** The line the arm lies on, where the coins are stacked under it, and how high it hangs. */
export const LIFT = { x: 586, y: 206, stand: 540, z: 304 };
/** How high the magnet hangs while it waits, and while it carries. */
const [REST, CARRY] = [196, 212];
const { x: X, y: Y, stand: S, z: T } = LIFT;

/** Cross braces on a face of w by h, drawn n times over its length. */
const braces = (n: number, w: number, h: number, down = false) =>
  Array.from({ length: n }, (_, k) => (down ? `M0 ${(h * k) / n}L${w} ${(h * (k + 1)) / n}M${w} ${(h * k) / n}L0 ${(h * (k + 1)) / n}M0 ${(h * k) / n}H${w}` : `M${(w * k) / n} ${h}L${(w * (k + 0.5)) / n} 0L${(w * (k + 1)) / n} ${h}`)).join('');

/** The part that stands on the quay, z up to the arm: a foot, a mast, and the cabin. */
export function CraneMast({ z }: { z: number }) {
  const [w, h] = [22, T - z - 12];
  const [x, y] = [S - w / 2, Y - w / 2];
  return (
    <>
      <Flat plan={rect(S - 16, Y - 16, 52, 48)} z={z} fill={INK} opacity={0.15} />
      <Box x={S - 22} y={Y - 22} z={z} w={44} d={44} h={12} tone={TONE.teal} />
      <Box x={x} y={y} z={z + 12} w={w} d={w} h={h} />
      {[on.left(x, y + w, T), on.right(x + w, y + w, T)].map((t) => (
        <path key={t} transform={t} d={braces(8, w, h, true)} fill="none" stroke={INK} strokeOpacity=".62" strokeWidth="1.500" />
      ))}
      <Box x={x + w} y={y + 1} z={T - 52} w={20} d={20} h={26} />
      <g transform={on.left(x + w, y + 21, T - 26)}><rect x="4" y="4" width="13" height="14" rx="2" fill={TONE.water[0]} {...line} strokeWidth="1.200" /></g>
      <g transform={on.right(x + w + 20, y + 21, T - 26)}><rect x="3" y="4" width="14" height="14" rx="2" fill={TONE.teal[1]} {...line} strokeWidth="1.200" /></g>
      <Box x={x + w - 1} y={y - 1} z={T - 26} w={23} d={24} h={4} tone={TONE.teal} />
    </>
  );
}

/** What hangs over everything: the arm out to the ship, the weight behind it, and the rods that hold it. */
export function CraneArm() {
  const [from, to, h, d] = [506, 786, 13, 14];
  const tip = xy(S, Y, T + 58);
  return (
    <>
      <Drum x={S} y={Y} z={T - 5} r={15} h={5} tone={STEEL} />
      <Box x={from} y={Y - d / 2} z={T} w={to - from} d={d} h={h} tone={TONE.gold} />
      <path transform={on.left(from, Y + d / 2, T + h)} d={braces(20, to - from, h)} fill="none" stroke={INK} strokeOpacity=".62" strokeWidth="1.400" />
      <Box x={from - 4} y={Y - 12} z={T - 12} w={19} d={24} h={23} tone={TONE.teal} />
      <path d={`M${xy(from + 6, Y, T + 11)}L${tip}L${xy(S + 100, Y, T + h)}M${tip}L${xy(to - 26, Y, T + h)}`} fill="none" stroke={INK} strokeWidth="2.200" strokeLinejoin="round" />
      <path d={`M${xy(S - 11, Y, T + h)}L${tip}L${xy(S + 11, Y, T + h)}`} fill={TONE.gold[1]} fillOpacity=".001" stroke={INK} strokeWidth="6.500" strokeLinejoin="round" />
      <path d={`M${xy(S - 11, Y, T + h)}L${tip}L${xy(S + 11, Y, T + h)}`} fill="none" stroke={TONE.gold[0]} strokeWidth="3.600" strokeLinejoin="round" />
      <circle cx={at(S, Y, T + 58)[0].toFixed(1)} cy={at(S, Y, T + 58)[1].toFixed(1)} r="4" fill="var(--stop)" stroke={INK} strokeWidth="1.300" />
    </>
  );
}

/**
 * What moves: a cart under the arm, two ropes and a round magnet. It takes the
 * whole stack at once, carries it over the water and sets it down on deck (the
 * clock is .jln-lift-*, in styles/jade-hero.css). load is the stack, drawn with
 * its foot at z on the plate; deck is where the ship wants it.
 */
export function CraneHook({ z, deck, high, load }: { z: number; deck: { x: number; z: number }; high: number; load: (z: number) => ReactNode }) {
  const [a, b] = at(X, Y, T);
  const down = (to: number) => `translateY(${(REST - to).toFixed(1)}px)`;
  const way = { '--over': move(deck.x - X, 0), '--pick': down(z + high), '--carry': down(CARRY), '--drop': down(deck.z + high) } as CSSProperties;
  const top = at(X, Y, REST + 15)[1];
  return (
    <g className="jln-cart" style={way}>
      <clipPath id="jln-under-arm"><rect x={(a - 80).toFixed(1)} y={(b - 4).toFixed(1)} width="160" height="420" /></clipPath>
      <g className="jln-swing" style={{ transformOrigin: `${a.toFixed(1)}px ${b.toFixed(1)}px` }}>
        <g clipPath="url(#jln-under-arm)">
          <g className="jln-hook">
            <g className="jln-held">{load(REST - high)}</g>
            <path d={`M${(a - 4).toFixed(1)} ${(top + 2).toFixed(1)}v-300M${(a + 4).toFixed(1)} ${(top + 2).toFixed(1)}v-300`} stroke={INK} strokeWidth="1.700" />
            <Drum x={X} y={Y} z={REST} r={18} h={7} tone={STEEL} />
            <Drum x={X} y={Y} z={REST + 7} r={13} h={3} tone={TONE.gold} />
            <Drum x={X} y={Y} z={REST + 10} r={5} h={6} tone={MORE.ink} />
          </g>
        </g>
      </g>
      <Box x={X - 13} y={Y - 9} z={T - 9} w={26} d={18} h={9} tone={MORE.ink} />
      <path d={`M${xy(X - 9, Y + 9, T - 4)}h.01M${xy(X + 9, Y + 9, T - 4)}h.01`} stroke={WHITE} strokeWidth="4" strokeLinecap="round" />
    </g>
  );
}
