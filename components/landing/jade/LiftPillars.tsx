import { at, Box, Drum, INK, line, on, TONE, WHITE, type Tone } from './kit';

/**
 * The pillars of the building in Routes: a Roman pair on every storey (Sky,
 * 26 Dec 2026). x, y is the middle of the foot, h how high the storey is.
 */
type At = { x: number; y: number; h: number };
const f = (v: number) => v.toFixed(1);
const { paper: CREAM, gold: GOLD } = TONE;

/** A square block round the middle. */
const Slab = ({ x, y, z, s, h, tone: t = CREAM }: { x: number; y: number; z: number; s: number; h: number; tone?: Tone }) => <Box x={x - s / 2} y={y - s / 2} z={z} w={s} d={s} h={h} tone={t} />;

/** Grooves down a round shaft: a shadow and, beside it, the light on the edge. */
function Flutes({ x, y, z, r, h }: { x: number; y: number; z: number; r: number; h: number }) {
  const [a, b] = at(x, y, z + h);
  return [22, 44, 66, 88, 110, 132, 154].map((d) => {
    const [u, v] = [a + r * 1.2247 * Math.cos((d * Math.PI) / 180), b + r * 0.7071 * Math.sin((d * Math.PI) / 180)];
    return (
      <g key={d} strokeLinecap="round">
        <path d={`M${f(u)} ${f(v + 7)}v${f(h - 14)}`} stroke={INK} strokeOpacity=".3" strokeWidth="2.6" />
        <path d={`M${f(u - 2.2)} ${f(v + 7)}v${f(h - 14)}`} stroke={WHITE} strokeOpacity=".85" strokeWidth="1.4" />
      </g>
    );
  });
}

/** Ionic: a fluted shaft on a round foot, and a scroll at every corner of the head. */
export function Roman({ x, y, h }: At) {
  const top = h - 56;
  const scroll = (fill: string) =>
    [-24, 24].map((u) => (
      <g key={u}>
        <circle cx={u} cy="6" r="13" fill={fill} {...line} />
        <circle cx={u} cy="6" r="7.400" fill="none" {...line} strokeWidth="1.3" />
        <circle cx={u} cy="6" r="2.400" fill={INK} />
      </g>
    ));
  return (
    <>
      <Slab x={x} y={y} z={0} s={60} h={12} />
      <Drum x={x} y={y} z={12} r={27} h={9} tone={CREAM} />
      <Drum x={x} y={y} z={21} r={22} h={5} tone={CREAM} />
      <Drum x={x} y={y} z={26} r={25} h={8} tone={CREAM} />
      <Drum x={x} y={y} z={34} r={19.5} h={top - 34} tone={CREAM} />
      <Flutes x={x} y={y} z={34} r={19.5} h={top - 34} />
      <Drum x={x} y={y} z={top} r={21.5} h={6} tone={GOLD} />
      <Drum x={x} y={y} z={top + 6} r={25} h={10} tone={CREAM} />
      <Slab x={x} y={y} z={top + 16} s={48} h={18} />
      <g transform={on.left(x, y + 24, top + 34)}>{scroll(CREAM[1])}</g>
      <g transform={on.right(x + 24, y, top + 34)}>{scroll(CREAM[2])}</g>
      <Slab x={x} y={y} z={top + 34} s={58} h={9} />
      <Slab x={x} y={y} z={top + 43} s={66} h={13} />
    </>
  );
}
