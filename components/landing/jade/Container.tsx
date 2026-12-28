import { at, Flat, INK, on, rect, TONE, WHITE, type Tone } from './kit';

const f = (v: number) => v.toFixed(1);
const thin = { stroke: INK, strokeWidth: 1.15, strokeLinejoin: 'round' as const };
type Pt = [number, number];
const pts = (a: Pt[]) => a.map(([x, y]) => `${f(x)},${f(y)}`).join(' ');

/** Sample businesses, each with its own mark, drawn 24 high. They are made up. */
const CLIENT = {
  kinabalu: { name: 'KINABALU', art: <path d="M0 22 9.5 5l5 8.4L19.4 2 31 22Z" />, w: 31 },
  cebu: { name: 'CEBU PACK', art: <path fillRule="evenodd" d="M12 0 24 6.4v11.4L12 24 0 17.8V6.4ZM12 4.2 5.6 7.6 12 11l6.4-3.4ZM3.4 10.6v5.2l6.8 3.5v-5.2Zm17.2 0-6.8 3.5v5.2l6.8-3.5Z" />, w: 24 },
  mekong: { name: 'MEKONG', art: <path d="M0 5.4c4.6-5.4 9.2-5.4 13.8 0s9.2 5.4 13.8 0V11c-4.6 5.4-9.2 5.4-13.8 0S4.6 5.6 0 11Zm0 9.8c4.6-5.4 9.2-5.4 13.8 0s9.2 5.4 13.8 0v5.6c-4.6 5.4-9.2 5.4-13.8 0s-9.2-5.4-13.8 0Z" />, w: 27.6 },
  selat: { name: 'SELAT', art: <path d="M11.6 0v17.4H1.4ZM14.2 4.4 24 17.4h-9.8ZM0 19.6h25.6L21.8 24H4Z" />, w: 25.6 },
} as const;
export type Client = keyof typeof CLIENT;

/** A client's mark and name, painted on the steel: under the ribs, so the ribs run through the paint. */
function Livery({ who, l, h, ink }: { who: Client; l: number; h: number; ink: string }) {
  const c = CLIENT[who];
  const k = (h * 0.4) / 24;
  const size = h * 0.36;
  const wide = c.w * k + h * 0.12 + c.name.length * size * 0.665;
  const fit = Math.min(1, (l - 18) / wide);
  return (
    <g fill={ink} transform={`translate(${f((l - wide * fit) / 2)} ${f(h * 0.5)}) scale(${fit.toFixed(3)})`}>
      <g transform={`translate(0 ${f(-12 * k)}) scale(${k.toFixed(3)})`}>{c.art}</g>
      <text x={f(c.w * k + h * 0.12)} y={f(size * 0.355)} fontSize={f(size)} fontWeight={900} letterSpacing="-.2" fontFamily="inherit" textLength={f(c.name.length * size * 0.665)} lengthAdjust="spacingAndGlyphs">
        {c.name}
      </text>
    </g>
  );
}

/** The steel corners a crane locks on to, each with its eye. */
const Castings = ({ l, h, s }: { l: number; h: number; s: number }) => (
  <>
    {[[0, 0], [l - s, 0], [0, h - s], [l - s, h - s]].map(([u, v]) => (
      <g key={`${u} ${v}`}>
        <rect x={f(u)} y={f(v)} width={s} height={s} fill={INK} />
        <ellipse cx={f(u + s / 2)} cy={f(v + s / 2)} rx={f(s * 0.2)} ry={f(s * 0.29)} fill={WHITE} fillOpacity=".55" />
      </g>
    ))}
  </>
);

/** The long side: a steel frame round one pressed sheet, a client's paint on it, and pockets for a forklift. */
function Side({ l, h, tone: t, who, label, ink = WHITE }: { l: number; h: number; tone: Tone; who?: Client; label?: string; ink?: string }) {
  const e = h * 0.095;
  return (
    <>
      <rect width={l} height={h} fill={t[0]} />
      <rect y={f(h - e)} width={l} height={f(e)} fill={t[2]} />
      <rect x={f(e)} y={f(e)} width={f(l - 2 * e)} height={f(h - 2 * e)} fill={t[1]} />
      {who ? <Livery who={who} l={l} h={h} ink={ink} /> : null}
      <rect x={f(e)} y={f(e)} width={f(l - 2 * e)} height={f(h - 2 * e)} fill="url(#jl-iso-rib)" />
      <rect x={f(e)} y={f(e)} width={f(l - 2 * e)} height={f(h - 2 * e)} fill="url(#jl-iso-fall)" stroke={INK} strokeOpacity=".75" strokeWidth=".9" />
      <path d={`M${f(e)} ${f(e + 1)}H${f(l - e)}`} stroke={INK} strokeOpacity=".35" strokeWidth="1.6" />
      {label ? (
        <text x={f(l / 2)} y={f(h * 0.645)} textAnchor="middle" fontSize={f(h * 0.45)} fontWeight={900} letterSpacing=".2" fontFamily="inherit" fill={ink}>
          {label}
        </text>
      ) : null}
      {[0.33, 0.57].map((u) => <rect key={u} x={f(l * u)} y={f(h - e * 0.82)} width={f(l * 0.1)} height={f(e * 0.64)} rx=".6" fill={INK} fillOpacity=".85" />)}
      <Castings l={l} h={h} s={e * 1.25} />
    </>
  );
}

/** The end with two doors: panels, a seal between them, four locking rods with their handles, hinges, and the plate with its number. */
function Doors({ l, h, tone: t }: { l: number; h: number; tone: Tone }) {
  const e = h * 0.095;
  const m = l / 2;
  const w = m - e;
  return (
    <>
      <rect width={l} height={h} fill={t[2]} />
      <rect width={l} height={h} fill="url(#jl-iso-dots)" />
      <rect x={f(e)} y={f(e)} width={f(l - 2 * e)} height={f(h - 2 * e)} fill={INK} fillOpacity=".5" />
      {[e, m + 0.5].map((x) => (
        <g key={x}>
          <rect x={f(x + 0.4)} y={f(e + 0.6)} width={f(w - 1)} height={f(h - 2 * e - 1.2)} fill={t[2]} />
          {[0.27, 0.5, 0.73].map((v) => (
            <g key={v}>
              <path d={`M${f(x + 1.4)} ${f(h * v)}H${f(x + w - 1.6)}`} stroke={INK} strokeOpacity=".5" strokeWidth="1.3" />
              <path d={`M${f(x + 1.4)} ${f(h * v + 1.3)}H${f(x + w - 1.6)}`} stroke={WHITE} strokeOpacity=".26" strokeWidth=".9" />
            </g>
          ))}
        </g>
      ))}
      {[0.17, 0.38, 0.62, 0.83].map((u) => (
        <g key={u}>
          <path d={`M${f(l * u + 0.9)} ${f(e * 0.5)}V${f(h - e * 0.5)}`} stroke={INK} strokeOpacity=".7" strokeWidth="2.2" />
          <path d={`M${f(l * u)} ${f(e * 0.5)}V${f(h - e * 0.5)}`} stroke="var(--steel-1)" strokeWidth="1.5" />
          {[e * 0.9, h - e * 1.5].map((v) => <rect key={v} x={f(l * u - 1.7)} y={f(v)} width="3.4" height={f(e * 0.62)} rx=".5" fill="var(--steel-2)" stroke={INK} strokeWidth=".5" />)}
        </g>
      ))}
      {[0.17, 0.62].map((u, k) => (
        <path key={u} d={`M${f(l * u)} ${f(h * (0.6 + k * 0.03))}h${f(l * 0.17)}`} stroke={INK} strokeWidth="3" strokeLinecap="round" />
      ))}
      {[0.17, 0.62].map((u, k) => (
        <path key={u} d={`M${f(l * u)} ${f(h * (0.595 + k * 0.03))}h${f(l * 0.17)}`} stroke="var(--steel-1)" strokeWidth="1.5" strokeLinecap="round" />
      ))}
      {[e + 0.4, l - e - 1.9].flatMap((x) => [0.22, 0.42, 0.62, 0.8].map((v) => <rect key={`${x}${v}`} x={f(x)} y={f(h * v)} width="1.6" height="2.6" fill="var(--steel-2)" />))}
      <rect x={f(m + w * 0.4)} y={f(h * 0.15)} width={f(w * 0.46)} height={f(h * 0.07)} rx=".5" fill={WHITE} fillOpacity=".85" />
      <Castings l={l} h={h} s={e * 1.25} />
    </>
  );
}

type CrateProps = { x: number; y: number; z?: number; l?: number; d?: number; h?: number; along?: 'x' | 'y'; tone: Tone; who?: Client; label?: string; ink?: string };
/** A shipping container, built like one: pressed steel in a frame, castings at the corners, a corrugated roof, doors on the short end. It lies along x, or along y. */
export default function Crate({ x, y, z = 0, l = 88, d = 38, h = 40, along = 'x', tone: t, who, label, ink }: CrateProps) {
  const [w, dd] = along === 'x' ? [l, d] : [d, l];
  const rim = 3;
  const corner = (dx: number, dy: number, dz: number) => at(x + dx, y + dy, z + dz);
  return (
    <>
      <Flat plan={rect(x, y, w, dd)} z={z + h} fill={t[0]} />
      <g transform={on.top(x, y, z + h)}>
        <rect x={rim} y={rim} width={w - 2 * rim} height={dd - 2 * rim} fill={`url(#jl-iso-roof-${along})`} stroke={INK} strokeOpacity=".5" strokeWidth=".9" />
        {[[0, 0], [w - 4, 0], [0, dd - 4], [w - 4, dd - 4]].map(([u, v]) => <rect key={`${u} ${v}`} x={u} y={v} width="4" height="4" fill={INK} />)}
      </g>
      <g transform={on.left(x, y + dd, z + h)}>{along === 'x' ? <Side l={l} h={h} tone={t} who={who} label={label} ink={ink} /> : <Doors l={d} h={h} tone={[t[0], t[1], t[1]]} />}</g>
      <g transform={on.right(x + w, y + dd, z + h)}>{along === 'x' ? <Doors l={d} h={h} tone={t} /> : <Side l={l} h={h} tone={[t[1], t[2], t[2]]} who={who} ink={ink} />}</g>
      <polygon points={pts([corner(0, 0, h), corner(w, 0, h), corner(w, 0, 0), corner(w, dd, 0), corner(0, dd, 0), corner(0, dd, h)])} fill="none" {...thin} />
      <polyline points={pts([corner(0, dd, h), corner(w, dd, h), corner(w, 0, h)])} fill="none" {...thin} />
      <path d={`M${corner(w, dd, h).map(f).join(' ')}L${corner(w, dd, 0).map(f).join(' ')}`} fill="none" {...thin} />
      <path d={`M${corner(1.5, dd - 1.5, h).map(f).join(' ')}L${corner(w - 1.5, dd - 1.5, h).map(f).join(' ')}L${corner(w - 1.5, 1.5, h).map(f).join(' ')}`} fill="none" stroke={WHITE} strokeOpacity=".5" strokeWidth="1" />
    </>
  );
}

/** The shadow a container throws on the ground beside it. */
export const Shade = ({ x, y, z, w, d }: { x: number; y: number; z: number; w: number; d: number }) => (
  <>
    <Flat plan={rect(x + 6, y + 4, w + 12, d + 5)} z={z} fill={INK} opacity={0.12} />
    <Flat plan={rect(x + 2, y + 1, w + 6, d + 3)} z={z} fill={INK} opacity={0.2} />
  </>
);

/** Container colours a shipping line would use, from the page's own set. */
export const STEEL = {
  jade: TONE.teal,
  gold: TONE.gold,
  clay: TONE.peach,
  /** A white reefer box. */
  snow: ['var(--iso-white)', 'var(--iso-pale-1)', 'var(--iso-pale-2)'] as Tone,
  night: ['var(--iso-sea-2)', 'var(--iso-sea-3)', 'var(--steel-sea)'] as Tone,
};
