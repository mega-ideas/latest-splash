import type { ReactNode } from 'react';

/**
 * Isometric drawing kit for the landing, drawn in code (Sky, 25 Dec 2026).
 * x runs down and to the right, y down and to the left, z up. Light comes from
 * the left: the top is lightest, the right side darkest. Every number is
 * rounded so the server and the browser write the same picture.
 */
const K = 0.866;
const f = (v: number) => v.toFixed(1);
export const at = (x: number, y: number, z = 0): [number, number] => [(x - y) * K, (x + y) / 2 - z];
const pts = (a: [number, number][]) => a.map(([x, y]) => `${f(x)},${f(y)}`).join(' ');

/** Top, left, right. The colours are the --iso-* variables in styles/jade-landing-d.css. */
export type Tone = [string, string, string];
const tone = (name: string): Tone => [`var(--iso-${name}-1)`, `var(--iso-${name}-2)`, `var(--iso-${name}-3)`];
export const TONE = { paper: tone('paper'), teal: tone('teal'), mint: tone('mint'), gold: tone('gold'), peach: tone('peach'), water: tone('water') };
export const INK = 'var(--jl-ink)';
export const WHITE = 'var(--iso-white)';
const line = { stroke: INK, strokeWidth: 1.5, strokeLinejoin: 'round' as const };

/** Where a flat drawing lies: on a top, on a face that looks left, or on one that looks right. */
export const on = {
  top: (x: number, y: number, z: number) => `matrix(.866 .5 -.866 .5 ${at(x, y, z).map(f).join(' ')})`,
  left: (x: number, y: number, z: number) => `matrix(.866 .5 0 1 ${at(x, y, z).map(f).join(' ')})`,
  right: (x: number, y: number, z: number) => `matrix(.866 -.5 0 1 ${at(x, y, z).map(f).join(' ')})`,
};
/** Move something along the three directions, for a CSS transform. */
export const move = (x: number, y: number, z = 0) => {
  const [a, b] = at(x, y, z);
  return `translate(${f(a)}px, ${f(b)}px)`;
};

type BoxProps = { x: number; y: number; z?: number; w: number; d: number; h: number; tone?: Tone; children?: ReactNode };
export function Box({ x, y, z = 0, w, d, h, tone = TONE.paper, children }: BoxProps) {
  const side = pts([at(x + w, y + d, z + h), at(x + w, y, z + h), at(x + w, y, z), at(x + w, y + d, z)]);
  return (
    <>
      <polygon points={pts([at(x, y + d, z + h), at(x + w, y + d, z + h), at(x + w, y + d, z), at(x, y + d, z)])} fill={tone[1]} {...line} />
      <polygon points={side} fill={tone[2]} {...line} />
      <polygon points={side} fill="url(#jl-iso-dots)" />
      <polygon points={pts([at(x, y, z + h), at(x + w, y, z + h), at(x + w, y + d, z + h), at(x, y + d, z + h)])} fill={tone[0]} {...line} />
      {children}
    </>
  );
}

type DrumProps = { x: number; y: number; z?: number; r: number; h: number; tone?: Tone };
export function Drum({ x, y, z = 0, r, h, tone = TONE.gold }: DrumProps) {
  const [a, b] = at(x, y, z + h);
  const rx = r * 1.2247;
  const ry = r * 0.7071;
  const body = `M${f(a - rx)} ${f(b)}V${f(b + h)}A${f(rx)} ${f(ry)} 0 0 0 ${f(a + rx)} ${f(b + h)}V${f(b)}`;
  return (
    <>
      <path d={`${body}Z`} fill={tone[1]} />
      <path d={`M${f(a + rx * 0.2)} ${f(b)}V${f(b + h + ry)}A${f(rx)} ${f(ry)} 0 0 0 ${f(a + rx)} ${f(b + h)}V${f(b)}Z`} fill={tone[2]} />
      <path d={body} fill="none" {...line} />
      <ellipse cx={f(a)} cy={f(b)} rx={f(rx)} ry={f(ry)} fill={tone[0]} {...line} />
    </>
  );
}

/** A flat patch on the ground: a road, water, a shadow. */
export function Patch({ x, y, z = 0, w, d, fill, opacity }: { x: number; y: number; z?: number; w: number; d: number; fill: string; opacity?: number }) {
  return <polygon points={pts([at(x, y, z), at(x + w, y, z), at(x + w, y + d, z), at(x, y + d, z)])} fill={fill} fillOpacity={opacity} />;
}

/** The stipple the shaded sides carry, like the printed grain on the rest of the page. One per drawing. */
export function IsoDefs() {
  return (
    <defs>
      <pattern id="jl-iso-dots" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(24)">
        <circle cx="1" cy="1" r=".7" fill={INK} fillOpacity=".24" />
      </pattern>
    </defs>
  );
}

/** A tick in a mint circle, drawn flat; put it on a face with `on`. */
export function Tick({ x, y, r = 8 }: { x: number; y: number; r?: number }) {
  return (
    <>
      <circle cx={x} cy={y} r={r} fill={TONE.mint[1]} {...line} />
      <path d={`M${x - r * 0.42} ${y}l${r * 0.32} ${r * 0.36} ${r * 0.56} ${-r * 0.72}`} fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </>
  );
}
