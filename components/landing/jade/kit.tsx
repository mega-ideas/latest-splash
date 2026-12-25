import type { ReactNode } from 'react';

import { at, Box, Drum, INK, on, TONE, WHITE, type Tone } from './iso';

export * from './iso';

type P2 = [number, number];
const f = (v: number) => v.toFixed(1);
const pts = (a: P2[]) => a.map(([x, y]) => `${f(x)},${f(y)}`).join(' ');
export const line = { stroke: INK, strokeWidth: 1.5, strokeLinejoin: 'round' as const };

const tone = (name: string): Tone => [`var(--iso-${name}-1)`, `var(--iso-${name}-2)`, `var(--iso-${name}-3)`];
export const MORE = { pale: tone('pale'), deep: tone('deep'), ink: tone('ink'), moon: tone('moon'), sea: tone('sea') };
/** White on top, the brand's own colour down the sides. */
export const brand = (name: string): Tone => ['var(--iso-white)', `var(--mk-${name})`, `var(--mk-${name})`];

/** On a flat top, reading up and to the right. x, y is the left corner of the drawing. */
export const up = (x: number, y: number, z: number) => `matrix(.866 -.5 .866 .5 ${at(x, y, z).map(f).join(' ')})`;

/** A rectangle with round corners, as a ground plan. */
export function round(x: number, y: number, w: number, d: number, r: number, n = 6): P2[] {
  const arc = (cx: number, cy: number, a: number): P2[] => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos(((a + (90 * i) / n) * Math.PI) / 180), cy + r * Math.sin(((a + (90 * i) / n) * Math.PI) / 180)]);
  return [...arc(x + w - r, y + r, -90), ...arc(x + w - r, y + d - r, 0), ...arc(x + r, y + d - r, 90), ...arc(x + r, y + r, 180)];
}

/** Any ground plan without dents, given clockwise, pulled up into a solid. */
export function Prism({ plan, z = 0, h, tone: t, dots = true, children }: { plan: P2[]; z?: number; h: number; tone: Tone; dots?: boolean; children?: ReactNode }) {
  const n = plan.length;
  const face = (i: number) => {
    const [a, b] = [plan[i], plan[(i + 1) % n]];
    const [nx, ny] = [b[1] - a[1], a[0] - b[0]];
    return nx + ny <= 1e-6 ? 0 : ny >= nx ? 1 : 2;
  };
  const kinds = plan.map((_, i) => face(i));
  const start = kinds.findIndex((k, i) => k > 0 && kinds[(i + n - 1) % n] === 0);
  const runs: { kind: number; from: number; len: number }[] = [];
  for (let i = 0; i < n; i++) {
    const k = kinds[(start + i) % n];
    const last = runs[runs.length - 1];
    if (last && last.kind === k) last.len++;
    else runs.push({ kind: k, from: start + i, len: 1 });
  }
  return (
    <>
      {runs
        .filter((r) => r.kind > 0)
        .map((r) => {
          const edge = Array.from({ length: r.len + 1 }, (_, i) => plan[(r.from + i) % n]);
          const p = pts([...edge.map(([x, y]) => at(x, y, z + h)), ...edge.map(([x, y]) => at(x, y, z)).reverse()]);
          return (
            <g key={r.from}>
              <polygon points={p} fill={t[r.kind]} {...line} />
              {dots && r.kind === 2 ? <polygon points={p} fill="url(#jl-iso-dots)" /> : null}
            </g>
          );
        })}
      <polygon points={pts(plan.map(([x, y]) => at(x, y, z + h)))} fill={t[0]} {...line} />
      {children}
    </>
  );
}

/** A flat shape on the ground from a plan. */
export function Flat({ plan, z = 0, fill, stroke, opacity }: { plan: P2[]; z?: number; fill: string; stroke?: boolean; opacity?: number }) {
  return <polygon points={pts(plan.map(([x, y]) => at(x, y, z)))} fill={fill} fillOpacity={opacity} {...(stroke ? line : {})} />;
}

export const rect = (x: number, y: number, w: number, d: number): P2[] => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];

/** What the pointer can touch round a block that floats up: the block where it stands and where it floats to, so it never slips from under the pointer. */
export function Reach({ x, y, z, s, h, up: by = 20 }: { x: number; y: number; z: number; s: number; h: number; up?: number }) {
  return <polygon points={pts([at(x, y, z + h + by), at(x + s, y, z + h + by), at(x + s, y, z), at(x + s, y + s, z), at(x, y + s, z), at(x, y + s, z + h + by)])} fill="transparent" pointerEvents="all" />;
}

/** Water cut into a top at height z: the shapes join without lines between them, and the far walls show. */
export function Canals({ z, shapes, walls, flow }: { z: number; shapes: P2[][]; walls: [P2, P2][]; flow: P2[][] }) {
  return (
    <>
      {shapes.map((s, i) => <Flat key={`l${i}`} plan={s} z={z} fill="var(--iso-water-2)" stroke />)}
      {shapes.map((s, i) => <Flat key={`f${i}`} plan={s} z={z} fill="var(--iso-water-2)" />)}
      {walls.map(([a, b], i) => <polygon key={`w${i}`} points={pts([at(a[0], a[1], z), at(b[0], b[1], z), at(b[0], b[1], z - 7), at(a[0], a[1], z - 7)])} fill="var(--iso-water-3)" />)}
      {flow.map((p, i) => (
        <polyline key={`d${i}`} className="jln-flow" points={pts(p.map(([x, y]) => at(x, y, z - 5)))} fill="none" stroke="var(--iso-white)" strokeOpacity=".75" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="14 22" />
      ))}
    </>
  );
}

/** A picture flat on a square top of side s. */
export function OnTop({ href, x, y, z, s, k = 0.66 }: { href: string; x: number; y: number; z: number; s: number; k?: number }) {
  const w = s * k;
  const o = (s - w) / 2;
  return <image href={href} width={w} height={w} transform={up(x + o, y + s - o, z)} preserveAspectRatio="xMidYMid meet" />;
}

/** The Splash mark as a shape, so it stays sharp at any size. 100 by 100, traced from public/jade/splash-logo-white.png. */
export const MARK =
  'M81.1 28.2C80.6 27.8 79.2 26.7 78.2 26.0C77.1 25.3 76.1 24.6 75.0 24.0C73.8 23.4 72.6 22.8 71.3 22.3C70.0 21.9 68.6 21.5 67.1 21.2C65.6 21.0 64.0 20.8 62.5 20.8C60.9 20.8 59.2 21.0 57.6 21.2C56.1 21.5 54.6 21.9 53.3 22.3C51.9 22.7 50.7 23.3 49.5 23.8C48.4 24.4 47.2 25.1 46.3 25.8C45.3 26.5 44.3 27.3 43.6 28.2C42.9 29.2 42.1 30.4 41.8 31.6C41.6 32.9 41.7 34.5 42.0 35.8C42.4 37.0 43.2 38.0 43.9 39.0C44.6 40.0 45.6 40.9 46.5 41.8C47.4 42.6 48.3 43.4 49.3 44.2C50.2 45.0 51.2 45.7 52.1 46.4C53.1 47.2 54.5 48.3 54.9 48.7C54.2 48.6 52.2 48.4 50.8 48.2C49.4 47.9 47.9 47.6 46.6 47.2C45.2 46.9 43.8 46.6 42.6 46.2C41.3 45.8 40.1 45.3 38.9 44.8C37.8 44.3 36.6 43.8 35.6 43.2C34.6 42.5 33.6 41.8 32.7 41.0C31.9 40.2 31.0 39.4 30.4 38.4C29.7 37.4 29.1 36.2 28.8 35.0C28.4 33.8 28.3 32.2 28.4 30.9C28.5 29.5 29.0 28.2 29.4 27.0C29.9 25.9 30.6 24.9 31.3 23.9C32.0 22.9 32.8 22.0 33.7 21.2C34.6 20.3 35.5 19.5 36.5 18.8C37.5 18.1 38.5 17.5 39.5 16.9C40.6 16.3 41.7 15.8 42.9 15.3C44.1 14.9 45.3 14.4 46.6 14.1C47.9 13.8 49.3 13.5 50.8 13.3C52.2 13.1 53.9 13.1 55.4 13.1C56.9 13.1 58.5 13.3 60.0 13.5C61.4 13.8 62.8 14.1 64.1 14.5C65.4 14.9 66.5 15.4 67.7 15.9C68.9 16.5 70.1 17.1 71.2 17.8C72.3 18.5 73.3 19.2 74.3 20.0C75.2 20.8 76.0 21.6 76.8 22.4C77.7 23.3 78.5 24.1 79.2 25.1C79.9 26.1 80.8 27.7 81.1 28.2ZM32.5 15.2C32.1 15.7 31.0 17.0 30.2 17.9C29.4 18.7 28.6 19.6 27.9 20.6C27.1 21.5 26.5 22.5 25.9 23.5C25.2 24.6 24.7 25.7 24.2 27.0C23.7 28.2 23.3 29.5 23.1 31.0C22.9 32.4 22.8 34.0 22.9 35.5C23.0 36.9 23.4 38.3 23.8 39.5C24.2 40.8 24.8 41.8 25.5 42.9C26.2 43.9 27.0 44.9 27.8 45.8C28.6 46.7 29.5 47.5 30.5 48.2C31.5 49.0 32.6 49.7 33.7 50.3C34.8 50.9 36.0 51.5 37.2 52.0C38.4 52.5 39.6 52.9 40.8 53.3C42.1 53.8 43.4 54.1 44.7 54.6C45.9 55.1 47.2 55.5 48.2 56.3C49.2 57.0 50.2 57.9 50.6 58.9C50.9 60.0 50.8 61.5 50.4 62.5C50.0 63.5 49.0 64.3 48.0 65.0C47.0 65.7 45.7 66.3 44.4 66.7C43.1 67.1 41.7 67.4 40.2 67.5C38.7 67.6 37.0 67.5 35.5 67.3C34.0 67.1 32.6 66.8 31.4 66.4C30.1 66.0 29.0 65.5 27.9 65.0C26.8 64.4 25.7 63.8 24.7 63.1C23.7 62.4 22.8 61.7 21.9 60.9C21.0 60.2 20.2 59.3 19.4 58.4C18.6 57.5 17.9 56.6 17.3 55.5C16.6 54.4 16.0 53.3 15.6 52.0C15.1 50.7 14.7 49.4 14.5 47.9C14.3 46.5 14.3 44.8 14.4 43.3C14.5 41.8 14.8 40.2 15.1 38.8C15.4 37.4 15.8 36.2 16.3 35.0C16.7 33.8 17.3 32.6 17.8 31.4C18.4 30.3 19.0 29.2 19.6 28.1C20.3 27.1 21.0 26.0 21.7 25.0C22.4 24.0 23.2 23.0 24.1 22.1C24.9 21.2 25.7 20.3 26.6 19.5C27.4 18.7 28.4 17.8 29.4 17.1C30.4 16.4 32.0 15.6 32.5 15.2ZM16.3 65.2C16.7 65.6 17.9 66.8 18.8 67.6C19.7 68.4 20.6 69.3 21.6 70.1C22.7 70.9 23.8 71.7 24.9 72.3C26.0 73.0 27.2 73.6 28.4 74.1C29.7 74.7 30.9 75.1 32.3 75.5C33.7 75.9 35.1 76.2 36.6 76.4C38.2 76.6 39.9 76.7 41.5 76.6C43.1 76.6 44.6 76.4 46.1 76.1C47.5 75.9 48.9 75.5 50.3 75.0C51.6 74.6 52.7 74.2 53.9 73.6C55.1 73.1 56.2 72.5 57.3 71.9C58.4 71.3 59.5 70.5 60.5 69.8C61.5 69.1 62.4 68.3 63.2 67.5C64.1 66.7 64.9 65.8 65.7 64.8C66.4 63.8 67.2 62.8 67.7 61.6C68.2 60.4 68.7 59.0 68.9 57.6C69.0 56.2 68.9 54.4 68.7 53.1C68.4 51.7 67.9 50.6 67.2 49.5C66.6 48.4 65.8 47.5 65.0 46.7C64.1 45.8 63.1 45.1 62.1 44.3C61.1 43.6 60.1 43.0 59.0 42.4C57.9 41.8 56.7 41.2 55.6 40.6C54.4 40.0 53.2 39.5 52.2 38.7C51.3 37.9 50.2 37.0 49.9 36.0C49.6 34.9 49.8 33.4 50.4 32.4C51.0 31.5 52.2 30.9 53.4 30.4C54.7 29.9 56.2 29.6 57.7 29.4C59.2 29.3 60.9 29.3 62.4 29.5C63.9 29.7 65.4 30.0 66.7 30.4C68.1 30.8 69.4 31.4 70.5 32.0C71.7 32.5 72.8 33.2 73.8 33.9C74.8 34.6 75.7 35.4 76.6 36.2C77.5 37.0 78.2 37.9 79.0 38.8C79.7 39.8 80.4 40.8 81.1 41.9C81.7 43.0 82.3 44.2 82.8 45.4C83.2 46.7 83.6 47.9 83.9 49.4C84.2 50.8 84.4 52.5 84.4 54.0C84.5 55.6 84.4 57.2 84.2 58.7C83.9 60.2 83.6 61.5 83.2 62.8C82.8 64.1 82.3 65.3 81.7 66.5C81.2 67.6 80.6 68.7 80.0 69.7C79.3 70.8 78.6 71.8 77.8 72.8C77.0 73.8 76.2 74.7 75.4 75.6C74.6 76.4 73.8 77.2 72.9 78.0C72.0 78.8 71.0 79.6 70.0 80.4C69.0 81.1 67.9 81.8 66.9 82.4C65.8 83.0 64.7 83.6 63.5 84.2C62.3 84.7 61.0 85.2 59.6 85.7C58.3 86.1 56.9 86.5 55.4 86.8C53.9 87.0 52.2 87.3 50.6 87.3C49.0 87.4 47.3 87.4 45.8 87.2C44.2 87.1 42.7 86.8 41.3 86.5C40.0 86.2 38.7 85.8 37.4 85.3C36.2 84.9 35.1 84.4 33.9 83.8C32.7 83.2 31.5 82.5 30.5 81.8C29.4 81.1 28.5 80.4 27.6 79.7C26.6 78.9 25.7 78.1 24.8 77.3C23.9 76.4 23.1 75.5 22.3 74.6C21.5 73.7 20.7 72.8 20.0 71.8C19.3 70.8 18.6 69.8 18.0 68.7C17.4 67.6 16.6 65.8 16.3 65.2Z';
/** The mark lying on a top, or standing on a face. s is its size; x, y is where its box starts. */
export function Mark({ t, s, fill = WHITE }: { t: string; s: number; fill?: string }) {
  return <path transform={`${t} scale(${(s / 100).toFixed(3)})`} d={MARK} fill={fill} />;
}

/** The mark cut out of a thick plate and laid on a top, its middle at x, y. White on top; the cut sides run from cyan in the light to dark cyan, or are white too, told apart by the black line. */
export function RaisedMark({ x, y, z, s, h = 12, white }: { x: number; y: number; z: number; s: number; h?: number; white?: boolean }) {
  const put = (k: number) => `${up(x - s / 2, y + s / 2, z + k)} scale(${(s / 100).toFixed(3)})`;
  if (white) {
    const steps = Array.from({ length: h + 1 }, (_, k) => put(k));
    return (
      <>
        {steps.map((t) => <path key={`o${t}`} transform={t} d={MARK} fill={INK} stroke={INK} strokeWidth="4.4" strokeLinejoin="round" />)}
        {steps.map((t) => <path key={`f${t}`} transform={t} d={MARK} fill={WHITE} />)}
        <path transform={put(h)} d={MARK} fill={WHITE} stroke={INK} strokeWidth="2.1" strokeLinejoin="round" />
      </>
    );
  }
  return (
    <>
      <linearGradient id="jln-mark-side" gradientUnits="userSpaceOnUse" x1="14" y1="14" x2="82" y2="82">
        <stop offset="0" stopColor="var(--mk-side-1)" />
        <stop offset=".5" stopColor="var(--mk-side-2)" />
        <stop offset="1" stopColor="var(--mk-side-3)" />
      </linearGradient>
      <path transform={put(0)} d={MARK} fill={INK} stroke={INK} strokeWidth="4.6" strokeLinejoin="round" />
      {Array.from({ length: h }, (_, k) => (
        <g key={k} transform={put(k)}>
          <path d={MARK} fill="url(#jln-mark-side)" />
          <path d={MARK} fill={INK} fillOpacity={(0.5 * (1 - k / h)).toFixed(2)} />
        </g>
      ))}
      <path transform={put(h)} d={MARK} fill={WHITE} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
    </>
  );
}

const img = (n: string) => `/jade/landing/${n}`;
const metal = (n: string): Tone => [`var(--ck-${n}-1)`, `var(--ck-${n}-2)`, `var(--ck-${n}-3)`];
/** Coins with their own faces. k is how wide the picture is, in coin widths; a peso or a rupiah carries its sign. */
const COIN = {
  usdc: { rim: metal('usdc'), face: 'var(--ck-usdc-2)', href: img('coin-usdc.webp'), k: 1.18 },
  usdt: { rim: metal('usdt'), face: WHITE, href: img('coin-usdt.webp'), k: 0.86 },
  usdg: { rim: metal('usdg'), face: 'var(--ck-usdg-3)', href: img('img-logo-usdg.webp'), k: 0.9 },
  usdb: { rim: metal('usdb'), face: 'var(--ck-usdb-2)', href: img('coin-usdb.svg'), k: 0.9 },
  usde: { rim: metal('usde'), face: 'var(--ck-usde-2)', href: img('coin-suiusde.svg'), k: 0.9 },
  php: { rim: TONE.gold, face: TONE.teal[1], sign: '₱' },
  idr: { rim: TONE.gold, face: TONE.teal[1], sign: 'Rp' },
  usd: { rim: TONE.gold, face: TONE.gold[1], sign: '$' },
} as const;
export type CoinKind = keyof typeof COIN;

/** One coin, or a stack of them: milled edge, raised rim, and the real mark on top. */
export function Coin({ x, y, z = 0, r = 16, h = 7, n = 1, kind }: { x: number; y: number; z?: number; r?: number; h?: number; n?: number; kind: CoinKind }) {
  const c = COIN[kind];
  const rx = r * 1.2247;
  const ry = r * 0.7071;
  const top = z + n * h;
  const s = 'k' in c ? 2 * r * 0.84 * c.k : 0;
  return (
    <>
      {Array.from({ length: n }, (_, i) => {
        const [a, b] = at(x, y, z + (i + 1) * h);
        return (
          <g key={i}>
            <Drum x={x} y={y} z={z + i * h} r={r} h={h} tone={c.rim} />
            {[24, 42, 60, 78, 96, 114, 132, 150].map((d) => {
              const [u, v] = [a + rx * Math.cos((d * Math.PI) / 180), b + ry * Math.sin((d * Math.PI) / 180)];
              return <path key={d} d={`M${f(u)} ${f(v + 1.4)}v${f(h - 2)}`} stroke={INK} strokeOpacity=".38" strokeWidth="1.1" />;
            })}
          </g>
        );
      })}
      <g transform={on.top(x, y, top)}>
        <circle r={r * 0.84} fill={c.face} stroke={INK} strokeOpacity=".5" strokeWidth="1" />
      </g>
      {'href' in c ? (
        <image href={c.href} width={f(s)} height={f(s)} transform={up(x - s / 2, y + s / 2, top)} />
      ) : (
        <text transform={up(x, y, top)} x="0" y={f(r * 0.4)} textAnchor="middle" fontSize={f(r * (c.sign.length > 1 ? 0.92 : 1.2))} fontWeight={900} fontFamily="inherit" fill={kind === 'usd' ? INK : 'var(--iso-moon-1)'}>
          {c.sign}
        </text>
      )}
    </>
  );
}

/** The long, ribbed side of a shipping container, l by h, drawn flat. */
function Ribs({ l, h, plate, label }: { l: number; h: number; plate?: boolean; label?: string }) {
  const n = Math.floor((l - 12) / 5.4);
  const step = (l - 12) / n;
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <g key={i}>
          <rect x={f(6 + i * step)} y="5" width={f(step * 0.42)} height={f(h - 10)} fill={INK} fillOpacity=".2" />
          <rect x={f(6 + (i + 0.5) * step)} y="5" width={f(step * 0.22)} height={f(h - 10)} fill={WHITE} fillOpacity=".34" />
        </g>
      ))}
      <path d={`M0 5H${l}M0 ${h - 5}H${l}M5 5V${h - 5}M${l - 5} 5V${h - 5}`} stroke={INK} strokeWidth="1.1" fill="none" />
      {plate ? (
        <>
          <rect x={f(l / 2 - 11)} y={f(h / 2 - 9)} width="22" height="18" rx="3" fill={WHITE} stroke={INK} strokeWidth="1.1" />
          <path transform={`translate(${f(l / 2 - 8)} ${f(h / 2 - 8)}) scale(.16)`} d={MARK} fill={TONE.teal[1]} />
        </>
      ) : null}
      {label ? (
        <>
          <rect x="10" y={f(h / 2 - 13)} width={l - 20} height="26" rx="3.5" fill={WHITE} stroke={INK} strokeWidth="1.3" />
          <text x={l / 2} y={f(h / 2 + 7)} textAnchor="middle" fontSize="19.5" fontWeight={800} fontFamily="inherit" letterSpacing=".2" fill={INK}>{label}</text>
        </>
      ) : null}
      <Castings l={l} h={h} />
    </>
  );
}
/** The steel corners a crane locks on to. */
const Castings = ({ l, h }: { l: number; h: number }) => (
  <>
    {[[0, 0], [l - 5, 0], [0, h - 5], [l - 5, h - 5]].map(([u, v]) => (
      <rect key={`${u} ${v}`} x={u} y={v} width="5" height="5" fill={INK} />
    ))}
  </>
);
/** The end with the two doors: locking rods, handles and hinges. */
function Doors({ l, h }: { l: number; h: number }) {
  const m = l / 2;
  return (
    <>
      <path d={`M0 5H${l}M0 ${h - 5}H${l}M${m} 5V${h - 5}`} stroke={INK} strokeWidth="1.2" fill="none" />
      {[m - l * 0.3, m - l * 0.12, m + l * 0.12, m + l * 0.3].map((u) => (
        <g key={u}>
          <path d={`M${f(u)} 3V${f(h - 3)}`} stroke={INK} strokeWidth="2.6" />
          <path d={`M${f(u)} 4V${f(h - 4)}`} stroke={WHITE} strokeWidth="1.1" />
        </g>
      ))}
      <path d={`M${f(m - l * 0.31)} ${f(h * 0.58)}h${f(l * 0.17)}M${f(m + l * 0.14)} ${f(h * 0.58)}h${f(l * 0.17)}`} stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
      <Castings l={l} h={h} />
    </>
  );
}

/** A shipping container: ribbed sides, a ribbed roof, doors on the short end. It lies along x, or along y. */
export function Crate({ x, y, z = 0, l = 88, d = 38, h = 40, along = 'x', tone: t, plate, label }: { x: number; y: number; z?: number; l?: number; d?: number; h?: number; along?: 'x' | 'y'; tone: Tone; plate?: boolean; label?: string }) {
  const [w, dd] = along === 'x' ? [l, d] : [d, l];
  const n = Math.floor(l / 11);
  return (
    <>
      <Box x={x} y={y} z={z} w={w} d={dd} h={h} tone={t} />
      <g transform={on.top(x, y, z + h)}>
        {Array.from({ length: n - 1 }, (_, i) => {
          const v = f(((i + 1) * l) / n);
          return <path key={i} d={along === 'x' ? `M${v} 4V${dd - 4}` : `M4 ${v}H${w - 4}`} stroke={INK} strokeOpacity=".3" strokeWidth="1.3" />;
        })}
        <rect x="3" y="3" width={w - 6} height={dd - 6} fill="none" stroke={INK} strokeOpacity=".5" strokeWidth="1" />
      </g>
      <g transform={on.left(x, y + dd, z + h)}>{along === 'x' ? <Ribs l={l} h={h} plate={plate} label={label} /> : <Doors l={d} h={h} />}</g>
      <g transform={on.right(x + w, y + dd, z + h)}>{along === 'x' ? <Doors l={d} h={h} /> : <Ribs l={l} h={h} plate={plate} />}</g>
    </>
  );
}

/** How a standing coin is turned: to us, or lying against a face that looks left or right. The second pair is where its back is, per unit of thickness. */
const TURN = {
  us: { m: '1 0 0 1', back: [0.72, -0.5] },
  left: { m: '.866 .5 0 1', back: [0.866, -0.5] },
  right: { m: '.866 -.5 0 1', back: [-0.866, -0.5] },
} as const;

/** One coin on its edge, its middle at 0, 0. */
export function Disc({ way, r = 32, t = 9, kind }: { way: keyof typeof TURN; r?: number; t?: number; kind: CoinKind }) {
  const c = COIN[kind];
  const { m, back } = TURN[way];
  const put = (k: number) => `matrix(${m} ${f(back[0] * k)} ${f(back[1] * k)})`;
  const s = 'k' in c ? 2 * r * 0.84 * c.k : 0;
  const steps = Array.from({ length: t + 1 }, (_, k) => t - k);
  return (
    <>
      {steps.map((k) => <circle key={`o${k}`} transform={put(k)} r={r} fill={INK} stroke={INK} strokeWidth="3" />)}
      {steps.map((k) => <circle key={`f${k}`} transform={put(k)} r={r} fill={c.rim[k > t / 2 ? 2 : 1]} />)}
      <g transform={put(0)}>
        <circle r={r} fill={c.rim[0]} stroke={INK} strokeWidth="1.5" />
        <circle r={r * 0.84} fill={c.face} stroke={INK} strokeOpacity=".5" strokeWidth="1" />
        {'href' in c ? (
          <image href={c.href} x={f(-s / 2)} y={f(-s / 2)} width={f(s)} height={f(s)} />
        ) : (
          <text y={f(r * 0.4)} textAnchor="middle" fontSize={f(r * (c.sign.length > 1 ? 0.92 : 1.2))} fontWeight={900} fontFamily="inherit" fill={kind === 'usd' ? INK : 'var(--iso-moon-1)'}>
            {c.sign}
          </text>
        )}
      </g>
    </>
  );
}
