import { at, Drum, Flat, INK, line, MARK, MORE, Prism, round, TONE, WHITE, type Tone } from './kit';

/*
 * The forklift on the ground floor and its driver (Sky, 26 Dec 2026). It always
 * drives away from us, so what is ahead is drawn first. u is ahead, v to the
 * side, 0, 0 the middle of the front wheels.
 */
type P2 = [number, number];
const f = (v: number) => v.toFixed(1);

/** Turns a ground plan to the way it stands. */
export const turned = (deg: number) => {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  // Rounded, so the server and the browser pick the same side of a corner to draw.
  const two = (n: number) => Math.round(n * 100) / 100;
  return { c, s, go: (u: number, v: number): P2 => [two(u * c - v * s), two(u * s + v * c)] };
};
const shell = (deg: number) => {
  const { c, s, go } = turned(deg);
  /** A block with square or round corners, from u to u1 and from v to v1. */
  const block = (u: number, u1: number, v: number, v1: number, z: number, h: number, tone: Tone, r = 0) => (
    <Prism plan={(r ? round(u, v, u1 - u, v1 - v, r, 5) : ([[u, v], [u1, v], [u1, v1], [u, v1]] as P2[])).map(([a, b]) => go(a, b))} z={z} h={h} tone={tone} dots={false} />
  );
  const p = (u: number, v: number, z: number) => at(...go(u, v), z).map(f).join(' ');
  /** Flat on the side that shows, or on the back: along the ground, and down. */
  const side = (v: number, u = 0, z = 0) => `matrix(${((c - s) * 0.866).toFixed(3)} ${((c + s) / 2).toFixed(3)} 0 1 ${p(u, v, z)})`;
  const back = (u: number, z: number) => `matrix(${((-s - c) * 0.866).toFixed(3)} ${((c - s) / 2).toFixed(3)} 0 1 ${p(u, 0, z)})`;
  return { c, s, go, block, p, side, back, near: c - s >= 0 ? 1 : -1 };
};

/** Under the load: its shadow and the two forks. */
export function Forks({ deg }: { deg: number }) {
  const { go, block } = shell(deg);
  return (
    <>
      <Flat plan={round(-58, -19, 84, 42, 14, 4).map(([u, v]) => go(u, v))} fill={INK} opacity={0.18} />
      <g data-rise>
        {block(15, 70, -13, -8, 2, 3, MORE.moon)}
        {block(15, 70, 8, 13, 2, 3, MORE.moon)}
      </g>
    </>
  );
}

const TYRE = [0, 1, 2, 3, 4, 5, 6];
const HAT: Tone = [WHITE, 'var(--iso-paper-2)', 'var(--iso-paper-3)'];
const RED: Tone = TONE.peach;

export function Truck({ deg }: { deg: number }) {
  const { s, c, go, block, p, side, back, near } = shell(deg);
  const wheel = (u: number, way: number, r: number) => {
    const at = (k: number) => side(way * 13.5 + near * (k - 3) * 1.5, u, r);
    return (
      <>
        {TYRE.map((k) => <circle key={k} transform={at(k)} r={r} fill={INK} stroke={INK} strokeWidth="2.6" />)}
        {TYRE.map((k) => <circle key={k} transform={at(k)} r={r} fill={MORE.ink[k === 6 ? 1 : 2]} />)}
        {way === near ? (
          <g transform={at(6)}>
            <circle r={r * 0.56} fill={TONE.gold[0]} stroke={INK} strokeWidth="1.3" />
            <circle r={r * 0.2} fill={INK} />
          </g>
        ) : null}
      </>
    );
  };
  const post = (u: number, v: number, z: number) => block(u - 1.4, u + 1.4, v - 1.4, v + 1.4, z, 88 - z, MORE.ink);
  /** On the round of the driver's head, seen from the middle: which way, and how high. */
  const [hx, hy] = go(-21, 0);
  const onHead = (a: number, z: number, r = 8.2) => at(hx + r * Math.cos((a * Math.PI) / 180), hy + r * Math.sin((a * Math.PI) / 180), z).map(f).join(' ');
  const hair = Array.from({ length: 9 }, (_, k) => Math.max(-45, deg - 180 - 72) + (k * (Math.min(135, deg - 180 + 72) - Math.max(-45, deg - 180 - 72))) / 8);
  const [tx, ty] = at(hx, hy, 74);
  const arm = (v: number) => `M${p(-21, v * 10.5, 52)}Q${p(-17, v * 15, 40)} ${p(-4, v * 8, 45)}`;
  const sleeve = (v: number) => (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={arm(v)} stroke={INK} strokeWidth="9" />
      <path d={arm(v)} stroke={TONE.teal[v === near ? 1 : 2]} strokeWidth="6.300" />
    </g>
  );
  return (
    <>
      {wheel(0, -near, 10.5)}
      {wheel(-35, -near, 9)}
      {/* The mast: what carries the forks runs up and down between two rails */}
      <g data-rise>
        {block(12, 15, -14, 14, -2, 9, MORE.ink)}
        {block(12, 14, -14, 14, 14, 3, MORE.ink)}
      </g>
      {block(8, 12, -near * 11 - 2, -near * 11 + 2, 5, 90, MORE.ink)}
      {block(9, 11, -2, 2, 8, 76, MORE.moon)}
      {block(8, 12, -9, 9, 60, 5, MORE.ink)}
      {block(8, 12, near * 11 - 2, near * 11 + 2, 5, 90, MORE.ink)}
      {block(7, 13, -14, 14, 93, 5, TONE.gold, 2)}
      {/* The body: a dark frame, and the yellow cover over it */}
      {block(-54, 8, -14, 14, 6, 7, MORE.ink, 5)}
      {block(-2, 7, -14, 14, 13, 27, TONE.gold, 3)}
      {post(4, -near * 12, 40)}
      <ellipse cx={at(...go(-5, 0), 47)[0].toFixed(1)} cy={at(...go(-5, 0), 47)[1].toFixed(1)} rx="8" ry="5" fill="none" stroke={INK} strokeWidth="2.600" />
      {block(-42, -11, -14, 14, 13, 19, TONE.gold, 5)}
      {/* The driver, from behind */}
      {block(-33, -11, -10, 10, 32, 4, MORE.ink, 4)}
      {sleeve(-near)}
      {block(-27.5, -14.5, -10.5, 10.5, 35, 6, TONE.teal, 6)}
      {block(-27.5, -14.5, -10.5, 10.5, 41, 4, TONE.gold, 6)}
      {block(-27.5, -14.5, -10.5, 10.5, 45, 11, TONE.teal, 6)}
      {sleeve(near)}
      <Drum x={hx} y={hy} z={56} r={4.4} h={3} tone={['var(--skin-2)', 'var(--skin-2)', 'var(--skin-2)']} />
      <Drum x={hx} y={hy} z={58} r={8.2} h={14} tone={['var(--skin-1)', 'var(--skin-1)', 'var(--skin-2)']} />
      <polygon points={[...hair.map((a) => onHead(a, 72)), ...hair.map((a) => onHead(a, 62)).reverse()].join(' ')} fill={INK} />
      <Prism plan={round(-31, -10, 23, 20, 9.6, 5).map(([a, b]) => go(a, b))} z={70} h={2.4} tone={HAT} dots={false} />
      <path d={`M${f(tx - 11)} ${f(ty)}c0-13.500 22-13.500 22 0a11 6.300 0 0 1-22 0Z`} fill={HAT[1]} {...line} />
      <path d={`M${f(tx - 8.6)} ${f(ty - 1)}c.4-5.600 3.400-8 7-8.600-2.600 2-3.900 5-3.700 9.400Z`} fill={WHITE} />
      {/* The weight at the back that keeps it level, with our mark on it */}
      {block(-58, -38, -15, 15, 8, 30, TONE.gold, 9)}
      <g transform={back(-58, 38)}>
        <path transform="translate(-7.500 6) scale(.15)" d={MARK} fill={WHITE} stroke={INK} strokeWidth="9" paintOrder="stroke" />
      </g>
      {[-1, 1].map((k) => <Drum key={k} x={go(-52, k * 10.5)[0]} y={go(-52, k * 10.5)[1]} z={38} r={2.3} h={3.6} tone={RED} />)}
      {/* The near side: arches over the wheels, then the wheels */}
      {c - s === 0 ? null : <path transform={side(near * 14, 0, 10.5)} d="M-13.500 2.500V0A13.500 13.500 0 0 1 8 -11V2.500Z" fill={MORE.ink[2]} />}
      {wheel(-35, near, 9)}
      {wheel(0, near, 10.5)}
      {post(4, near * 12, 40)}
      {post(-38, -near * 12, 32)}
      {post(-38, near * 12, 32)}
      {/* The roof over the driver */}
      {block(-43, 9, -16, 16, 88, 4, TONE.gold, 6)}
      <Flat plan={round(-37.500, -11.500, 41, 23, 4, 4).map(([u, v]) => go(u, v))} z={92} fill="var(--iso-water-1)" stroke />
      {[-24, -10].map((u) => <path key={u} d={`M${p(u, -11.500, 92)}L${p(u, 11.500, 92)}`} stroke={INK} strokeWidth="1.800" />)}
      <Drum x={go(-39, 0)[0]} y={go(-39, 0)[1]} z={92} r={3.2} h={6} tone={RED} />
    </>
  );
}
