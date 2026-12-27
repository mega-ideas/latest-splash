import { memo, type CSSProperties } from 'react';

import '@/styles/jade-rail.css';

import { at, Box, Flat, INK, line, MORE, move, on, rect, TONE, type Tone } from './kit';

type P3 = [number, number, number];
/** A point on the run of a rail: how far along, and how high the belt is there. */
type Run = [along: number, up: number];
const pts = (a: P3[]) => a.map((p) => at(...p).map((v) => v.toFixed(1)).join(',')).join(' ');

/** Half the belt, how thick a side plate is, how far it stands over the belt and hangs under it. */
const HALF = 23;
const PLATE = 5;
const LIP = 4;
const DEEP = 11;
const EDGE = HALF + PLATE;
/** A bar across the belt every 32, an arrow every 64: the belt repeats after 64. */
const BAR = 32;
const LOOP = 64;
const METAL: Tone = MORE.pale;

type Props = {
  id: string;
  /** y runs up and to the right as it goes, x down and to the right. */
  axis: 'x' | 'y';
  path: Run[];
  /** Where it stands on the floor. */
  legs?: number[];
  /** Tall legs with a cross between them, for a ramp: the two legs, and how high the cross reaches on each. */
  cross?: [number, number];
  /** Rollers with nothing on them: money slides down by its own weight. */
  rollers?: boolean;
  motor?: number;
  fast?: boolean;
};

/**
 * A conveyor, drawn once and used for every run of the money machine (Sky,
 * 26 Dec 2026): two side plates, a belt that moves between them, the ends of
 * the rollers in gold, a drum the belt turns round, legs, and a motor. It is
 * the same width everywhere, so money passes from one to the next.
 */
export default memo(function Rail({ id, axis, path, legs = [], cross, rollers, motor, fast }: Props) {
  const y = axis === 'y';
  const p = (along: number, side: number, up: number): P3 => (y ? [side, along, up] : [along, side, up]);
  const strip = (a: [number, number], b: [number, number]) => pts([...path.map(([s, z]) => p(s, a[0], z + a[1])), ...[...path].reverse().map(([s, z]) => p(s, b[0], z + b[1]))]);
  /** The belt stops short of the plates where it turns round its drum. */
  const belt: Run[] = y ? path.map((q, i) => (i ? q : [q[0] - 7, q[1]])) : path;
  const top = pts([...belt.map(([s, z]) => p(s, -HALF, z)), ...[...belt].reverse().map(([s, z]) => p(s, HALF, z))]);
  const near = y ? 2 : 1;
  const end = y ? 1 : 2;
  /** The end that looks at us. */
  const [last, high] = path.reduce((a, b) => (b[0] > a[0] ? b : a));
  const far = Math.min(...path.map(([s]) => s));
  const height = (s: number) => {
    for (let i = 1; i < path.length; i++) {
      const [[a, za], [b, zb]] = [path[i - 1], path[i]];
      if ((s - a) * (s - b) <= 0) return za + ((zb - za) * (s - a)) / (b - a);
    }
    return path[0][1];
  };
  const parts = belt.slice(1).map(([s, z], i) => {
    const [s0, z0] = belt[i];
    const from = belt.slice(1, i + 1).reduce((n, [a, b], k) => n + Math.hypot(a - belt[k][0], b - belt[k][1]), 0);
    const len = Math.hypot(s - s0, z - z0);
    return { s0, z0, s, z, from, len, ds: (s - s0) / len, dz: (z - z0) / len };
  });
  const post = (s: number, side: number) => {
    const h = height(s + 3.5) - DEEP + 3;
    const [x0, y0, w, d] = y ? [side, s, 6, 7] : [s, side, 7, 6];
    return (
      <g key={`${s} ${side}`}>
        <Box x={x0 - 2} y={y0 - 2} w={w + 4} d={d + 4} h={3} tone={TONE.gold} />
        <Box x={x0} y={y0} z={3} w={w} d={d} h={h - 3} tone={TONE.teal} />
      </g>
    );
  };
  const [w, d] = [EDGE * 2 + 8, last - far + 4];
  return (
    <>
      <Flat plan={y ? rect(-EDGE + 6, far + 8, w, d) : rect(far + 4, -EDGE + 8, d, w)} fill={INK} opacity={0.15} />
      {legs.map((s) => post(s, -EDGE))}

      {/* The far plate, the belt, and the drum it turns round */}
      <polygon points={strip([-HALF, LIP], [-HALF, 0])} fill={METAL[near]} {...line} />
      <polygon points={strip([-EDGE, LIP], [-HALF, LIP])} fill={METAL[0]} {...line} />
      <polygon points={pts([p(last, -EDGE, high + LIP), p(last, -HALF, high + LIP), p(last, -HALF, high - DEEP), p(last, -EDGE, high - DEEP)])} fill={METAL[end]} {...line} />
      <polygon points={top} fill={MORE.ink[rollers ? 1 : 0]} {...line} />
      {rollers
        ? parts.flatMap((g) =>
            Array.from({ length: Math.floor((g.len - 4) / 11) }, (_, k) => {
              const t = 8 + k * 11;
              const q = (v: number, side: number, up = 0) => p(g.s0 + g.ds * v, side, g.z0 + g.dz * v + up);
              return (
                <g key={`${g.from} ${k}`}>
                  <polygon points={pts([q(t - 3.6, -HALF), q(t + 3.6, -HALF), q(t + 3.6, HALF), q(t - 3.6, HALF)])} fill={METAL[0]} {...line} strokeWidth="1.2" />
                  <polygon points={pts([q(t + 1, -HALF), q(t + 3.6, -HALF), q(t + 3.6, HALF), q(t + 1, HALF)])} fill={METAL[2]} />
                </g>
              );
            }),
          )
        : parts.map((g, i) => {
            const spot = (t: number, side: number) => p(g.s0 + g.ds * t, side, g.z0 + g.dz * t);
            const every = (first: number, step: number) => {
              const a: number[] = [];
              for (let v = Math.ceil((g.from - LOOP - first) / step) * step + first; v < g.from + g.len + 12; v += step) a.push(v - g.from);
              return a;
            };
            return (
              <g key={g.from} clipPath={`url(#${id}-${i})`}>
                <clipPath id={`${id}-${i}`}>
                  <polygon points={pts([p(g.s0, -HALF, g.z0), p(g.s, -HALF, g.z), p(g.s, HALF, g.z), p(g.s0, HALF, g.z0)])} />
                </clipPath>
                <g className="jlr-run" data-fast={fast || undefined} style={{ '--by': move(...p(g.ds * LOOP, 0, g.dz * LOOP)) } as CSSProperties}>
                  {every(0, BAR).map((t) => <polyline key={t} points={pts([spot(t, -HALF), spot(t, HALF)])} fill="none" stroke={TONE.teal[0]} strokeWidth="2.4" />)}
                  {every(BAR / 2, LOOP).map((t) => <polyline key={t} points={pts([spot(t - 4, -9), spot(t + 5, 0), spot(t - 4, 9)])} fill="none" stroke={TONE.mint[1]} strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />)}
                </g>
              </g>
            );
          })}
      {y ? (
        <g>
          {[0, 1, 2, 3].map((k) => {
            const turn = (a: number): Run => [last - 7 + 6.5 * Math.sin(a), high - 6.5 + 6.5 * Math.cos(a)];
            const [a, b] = [turn((k * Math.PI) / 5), turn(((k + 1) * Math.PI) / 5)];
            return <polygon key={k} points={pts([p(a[0], -HALF, a[1]), p(a[0], HALF, a[1]), p(b[0], HALF, b[1]), p(b[0], -HALF, b[1])])} fill={[TONE.teal[0], MORE.ink[0], MORE.ink[1], MORE.ink[2]][k]} stroke={INK} strokeOpacity={k ? 0.35 : 0} strokeWidth="1" />;
          })}
        </g>
      ) : null}

      {/* The legs on our side */}
      {cross ? (
        <g fill="none" strokeLinecap="round">
          {[[cross[0], cross[1]], [cross[1], cross[0]]].map(([a, b]) => {
            const v = pts([p(a + 3.5, EDGE - 3, 10), p(b + 3.5, EDGE - 3, height(b) - DEEP - 6)]);
            return (
              <g key={a}>
                <polyline points={v} stroke={INK} strokeWidth="6" />
                <polyline points={v} stroke={TONE.teal[0]} strokeWidth="3" />
              </g>
            );
          })}
        </g>
      ) : null}
      {legs.map((s) => post(s, HALF - 1))}

      {/* The plate on our side, with the ends of the rollers */}
      <polygon points={strip([EDGE, LIP], [EDGE, -DEEP])} fill={METAL[near]} {...line} />
      {near === 2 ? <polygon points={strip([EDGE, LIP], [EDGE, -DEEP])} fill="url(#jl-iso-dots)" /> : null}
      <polyline points={pts(path.map(([s, z]) => p(s, EDGE, z - DEEP + 2.6)))} fill="none" stroke={INK} strokeOpacity=".28" strokeWidth="1.3" />
      {parts.flatMap((g) =>
        Array.from({ length: Math.floor((g.len + 6) / 26) }, (_, k) => {
          const t = (g.len - (Math.floor((g.len + 6) / 26) - 1) * 26) / 2 + k * 26;
          const [s, z] = [g.s0 + g.ds * t, g.z0 + g.dz * t - 3.4];
          return (
            <g key={`${g.from} ${k}`} transform={y ? on.right(EDGE, s, z) : on.left(s, EDGE, z)}>
              <circle r="4.7" fill={TONE.gold[1]} stroke={INK} strokeWidth="1.3" />
              <path className="jlr-cap" d="M-2.700 0h5.400" stroke={INK} strokeWidth="1.500" strokeLinecap="round" />
            </g>
          );
        }),
      )}
      <polygon points={strip([HALF, LIP], [EDGE, LIP])} fill={METAL[0]} {...line} />
      <polygon points={pts([p(last, HALF, high + LIP), p(last, EDGE, high + LIP), p(last, EDGE, high - DEEP), p(last, HALF, high - DEEP)])} fill={METAL[end]} {...line} />
      {motor !== undefined ? (
        <>
          <Box x={y ? EDGE : motor} y={y ? motor : EDGE} w={y ? 13 : 30} d={y ? 30 : 13} h={height(motor) - 1} tone={TONE.teal} />
          <Box x={y ? EDGE : motor + 4} y={y ? motor + 4 : EDGE} z={height(motor) - 1} w={y ? 9 : 22} d={y ? 22 : 9} h={4} tone={TONE.gold} />
          <g transform={y ? on.right(EDGE + 13, motor + 30, height(motor) - 1) : on.left(motor, EDGE + 13, height(motor) - 1)} stroke={TONE.mint[1]} strokeWidth="1.700" strokeLinecap="round">
            {[8, 13, 18, 23].map((u) => <path key={u} d={`M${u} 5v8`} />)}
          </g>
        </>
      ) : null}
    </>
  );
});
