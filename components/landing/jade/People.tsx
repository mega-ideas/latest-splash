import type { ReactNode } from 'react';

import { at, INK, line, MARK, MORE, TONE, WHITE } from './kit';

/*
 * The people on the landing (Sky, 26 Dec 2026), one family: grown-up
 * proportions, six heads tall, with the same light from the left and the same
 * ink line as the solids round them. Each is drawn with its feet at 0, 0 and is
 * 106 high, then set to the size of the drawing it stands in.
 */
const f = (v: number) => v.toFixed(1);
const [SKIN, SKIN_DARK, HAIR] = ['var(--skin-1)', 'var(--skin-2)', INK];
const thin = { ...line, strokeWidth: 1.3 };
const fine = { ...line, strokeWidth: 1 };
/** Beside the blocks a person is this big. */
const SIZE = 0.8;

/** An arm or a leg: one round line inside another. */
export const Limb = ({ d, w = 7, fill }: { d: string; w?: number; fill: string }) => (
  <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} stroke={INK} strokeWidth={w + 2.6} />
    <path d={d} stroke={fill} strokeWidth={w} />
  </g>
);

/** A head turned three quarters to the right (or the left), its chin at 0, 0. It is drawn five times this size. */
function Head({ to, hat }: { to: 1 | -1; hat?: ReactNode }) {
  return (
    <g transform={`scale(${(to * 0.186).toFixed(3)} .186) translate(-6 -52)`} strokeLinejoin="round" strokeLinecap="round">
      <path d="M-35-8C-37-42-14-54 4-53 28-52 37-36 36.500-14 36.500-7 39.500-2 39 4 38 14 37 22 33 32 29 44 20 52 10 52-3 52-15 44-23 32-30 21-34 8-35-8Z" fill={SKIN} stroke={INK} strokeWidth="7" />
      {/* The side of the face away from the light, and under the jaw */}
      <path d="M10 49C-3 49-14 42-21 31-27 21-31 8-32-6L-20-12C-18 14-6 38 18 46 16 48 13 49 10 49Z" fill={SKIN_DARK} fillOpacity=".5" />
      {hat ? null : (
        <>
          <path d="M-37 3C-49-30-36-64 0-66 32-68 47-47 38-21 33-33 25-37 13-34-1-31-13-35-19-28-21-18-22-9-26-4-31-8-35-4-37 3Z" fill={HAIR} stroke={INK} strokeWidth="6" />
          <path d="M-28-34C-22-50-8-58 9-57" fill="none" stroke={MORE.ink[0]} strokeWidth="6" />
        </>
      )}
      <ellipse cx="-27" cy="5" rx="8.500" ry="11.500" fill={SKIN} stroke={INK} strokeWidth="6" />
      <path d="M-29 0c5-1 7 4 4 9" fill="none" stroke={SKIN_DARK} strokeWidth="4" />
      {/* Brows, eyes, nose and mouth */}
      <path d="M-1-15q8-5.500 15-2M25-18q6-3 10 1" fill="none" stroke={HAIR} strokeWidth="5.500" />
      {[7, 29].map((x, k) => (
        <g key={x}>
          <ellipse cx={x} cy={k ? -3.5 : -2.5} rx="4" ry="5.600" fill={INK} />
          <circle cx={x + 1.4} cy={k ? -5.8 : -4.8} r="1.500" fill={WHITE} />
        </g>
      ))}
      <path d="M21-3C24 5 29 10 27 14 25 16.500 21 16.500 18.500 15.500" fill="none" stroke={SKIN_DARK} strokeWidth="4.500" />
      <path d="M7 27C13 35 23 35 29 26 22 28.500 14 29 7 27Z" fill={WHITE} stroke={INK} strokeWidth="4" />
      <ellipse cx="-4" cy="16" rx="7" ry="4.500" fill={TONE.peach[2]} fillOpacity=".55" />
      {hat}
    </g>
  );
}

/** The site helmet, in the head's own size: a shell with a ridge, its brim over the eyes, and the strap. */
const Helmet = ({ tone = TONE.gold }: { tone?: readonly string[] }) => (
  <>
    <path d="M-37-18C-37-6-33 2-29 6L-21-2C-20-10-20-16-19-22Z" fill={HAIR} />
    <path d="M-25 14C-20 34-6 50 12 52" fill="none" stroke={INK} strokeWidth="5" />
    <path d="M-45-20C-47-58-18-78 6-78 33-78 50-58 48-30 58-27 62-23 60-18 34-29-12-30-40-14-44-15-45-17-45-20Z" fill={tone[1]} stroke={INK} strokeWidth="7" />
    <path d="M-37-26C-36-52-19-69 1-71-14-62-21-47-21-31Z" fill={tone[0]} />
    <path d="M8-77C25-70 32-52 31-33M-3-77C8-68 14-52 14-34" fill="none" stroke={INK} strokeOpacity=".45" strokeWidth="5" />
  </>
);

/** A neck and the open collar of a shirt round it. */
const Collar = ({ fill, dark }: { fill: string; dark: string }) => (
  <>
    <path d="M-4.200-92h8.400v11.500q-4.200 4-8.400 0Z" fill={SKIN_DARK} {...thin} />
    <path d="M-6.600-83.500-1-78.500 0-72-7.500-77.500Z" fill={fill} {...fine} />
    <path d="M6.600-83.500 1-78.500 0-72 7.500-77.500Z" fill={dark} {...fine} />
  </>
);

/** Long trousers and shoes, a crease down each leg. `to` is where the person looks. */
function Legs({ to, tone, shoe }: { to: 1 | -1; tone: readonly string[]; shoe: string }) {
  const boot = (x: number, y: number) => (
    <g transform={`translate(${f(x)} ${f(y)}) scale(${to} 1)`}>
      <path d="M-4.600-6.500H3.400L5-3.600C8-3 11.600-1.800 11.800.8L11.600 3.200H-5Z" fill={shoe} {...thin} />
      <path d="M-5.300 1.500H11.800V3.800H-5.300Z" fill={WHITE} {...fine} />
      <path d="M2.200-5 4.800-2.600M4.600-5.600 7-3" stroke={INK} strokeOpacity=".5" strokeWidth=".9" />
    </g>
  );
  const leg = (x: number, y: number, fill: string) => <path d={`M${f(x - 5.6)}-46 ${f(x - 4.6)} ${y - 5}H${f(x + 4)}L${f(x + 5.6)}-46Z`} fill={fill} {...thin} />;
  const [far, near] = [to * 5.4, to * -5.4];
  return (
    <>
      <ellipse cx="3" cy="2" rx="25" ry="11" fill={INK} fillOpacity=".18" />
      {boot(far, -5)}
      {leg(far, -5, tone[2])}
      {boot(near, 0)}
      {leg(near, 0, tone[1])}
      <path d={`M${f(near - 0.6)}-40 ${f(near - 0.4)}-7`} stroke={tone[0]} strokeWidth="1.400" strokeLinecap="round" />
    </>
  );
}

const TORSO = 'M-13.500-74.500C-13-78-9.500-79.500-5-81H5C9.500-79.500 13.500-78 14-74.500L12.500-60 12.800-43C6-40-6-40-12.300-43L-12-60Z';
/** The side of it that turns away from the light. */
const TORSO_DARK = 'M5-81C9.500-79.500 13.500-78 14-74.500L12.500-60 12.800-43C10.500-41.900 8-41.300 5.400-41L6.400-62Z';
const Torso = ({ tone }: { tone: readonly string[] }) => (
  <>
    <path d={TORSO} fill={tone[0]} {...thin} />
    <path d={TORSO_DARK} fill={tone[2]} fillOpacity=".75" />
  </>
);

/** A hand closed round something, its four fingers on our side. 0, 0 is its middle. */
const Grip = ({ x, y, turn = 0 }: { x: number; y: number; turn?: number }) => (
  <g transform={`translate(${f(x)} ${f(y)}) rotate(${turn})`}>
    <rect x="-4.600" y="-4.200" width="9.200" height="8.400" rx="3.400" fill={SKIN} {...thin} strokeWidth="1.200" />
    <path d="M-2.200-3.600v4.200M.200-3.800v4.600M2.500-3.600v4.200" stroke={SKIN_DARK} strokeWidth="1" strokeLinecap="round" />
  </g>
);
/** An open hand, held up. 0, 0 is the wrist. */
const Palm = ({ x, y, turn = 0 }: { x: number; y: number; turn?: number }) => (
  <g transform={`translate(${f(x)} ${f(y)}) rotate(${turn})`} fill="none" strokeLinecap="round">
    {([[INK, 4.6], [SKIN, 2.4]] as const).map(([c, w]) => (
      <path key={w} d="M-2.700-7-4.300-13.200M-.800-8-1.400-15.200M1.200-8 1.600-14.600M3-7 4.400-12.200M3.200-3.600 6.800-7.200" stroke={c} strokeWidth={w} />
    ))}
    <path d="M-3.600-7.500C-1-9 2-9 3.900-7.500L3.600-2C2.600 1-2.200 1-3.200-2Z" fill={SKIN} stroke={INK} strokeWidth="1.200" />
    <path d="M-2.700-7-4.300-13.200M-.800-8-1.400-15.200M1.200-8 1.600-14.600M3-7 4.400-12.200M3.200-3.600 6.800-7.200" stroke={SKIN} strokeWidth="2.400" />
  </g>
);

const Stand = ({ x, y, z = 0, s = 1, className, children }: { x: number; y: number; z?: number; s?: number; className?: string; children: ReactNode }) => (
  <g className={className} transform={`translate(${at(x, y, z).map(f).join(' ')}) scale(${(s * SIZE).toFixed(3)})`}>{children}</g>
);

/** Who drives, sitting in the middle and looking ahead, down the street. The seat is at 0, 0; the hands are drawn with the handlebar. */
export const Driver = () => (
  <g transform="scale(.86)">
    {/* Both legs go forward from the seat, and down */}
    <Limb d="M8-2 27 1 29 19" w={9.6} fill={MORE.ink[2]} />
    <g transform="translate(0 44)">
      <Torso tone={[WHITE, WHITE, 'var(--iso-pale-3)']} />
      {/* A bright vest over the shirt, with its two bands */}
      <path d="M-13.500-74.500C-13-78-9.500-79.500-6-80.600L-1.500-62-1-41.200C-5-41-9-41.700-12.300-43L-12-60Z" fill={TONE.peach[1]} {...thin} />
      <path d="M14-74.500C13.500-78 9.500-79.500 6-80.600L2.500-62 3-41.200C6.600-41.500 10-42 12.800-43L12.500-60Z" fill={TONE.peach[2]} {...thin} />
      <path d="M-12.300-56-1.200-53.500V-49.500L-12.200-52ZM12.700-56 2.700-53.500V-49.500L12.700-52Z" fill={TONE.gold[0]} {...fine} />
      <Collar fill={WHITE} dark="var(--iso-pale-2)" />
      <g transform="translate(1 -86)"><Head to={1} hat={<Helmet tone={TONE.gold} />} /></g>
    </g>
    <Limb d="M-5-1 17 6 20 24" w={9.8} fill={MORE.ink[1]} />
  </g>
);
/** One arm of whoever drives, from the shoulder over the elbow to a hand that holds the bar. In the drawing's own units. */
export const Arm = ({ from, bend, to, turn }: { from: [number, number]; bend: [number, number]; to: [number, number]; turn: number }) => (
  <>
    <Limb d={`M${from.map(f).join(' ')}L${bend.map(f).join(' ')}L${to.map(f).join(' ')}`} w={5.4} fill={SKIN} />
    <Limb d={`M${from.map(f).join(' ')}L${bend.map(f).join(' ')}L${bend.map((v, k) => f(v + (to[k] - v) * 0.2)).join(' ')}`} w={7.8} fill={WHITE} />
    <Grip x={to[0]} y={to[1]} turn={turn} />
  </>
);

/** The owner of the shop, in an apron, showing that the money is in. */
export function Keeper({ x, y, z }: { x: number; y: number; z?: number }) {
  return (
    <Stand x={x} y={y} z={z} s={1.12}>
      <Legs to={-1} tone={MORE.ink} shoe={TONE.peach[2]} />
      {/* The arm that waves: a rolled sleeve, then the forearm */}
      <Limb d="M11-73 21-65 24.500-79" w={5.8} fill={SKIN} />
      <Limb d="M11-73 20.500-65.500" w={8.6} fill={TONE.paper[1]} />
      <Palm x={25.2} y={-82} turn={10} />
      <Torso tone={TONE.paper} />
      <Collar fill={WHITE} dark={TONE.paper[1]} />
      {/* The apron: a bib, a long front, a pocket with a pen, and the strings at the waist */}
      <path d="M-9-79.500-7.200-68M7.600-79.800 5.600-68" stroke={TONE.teal[2]} strokeWidth="2.600" />
      <path d="M-8.800-69H7L10.500-53 12.200-24C5-20.500-7-20.500-14.200-25L-12.800-53Z" fill={TONE.teal[1]} {...thin} />
      <path d="M7-69 10.500-53 12.200-24C9.600-22.700 6.800-21.900 4-21.700L3-69Z" fill={TONE.teal[2]} fillOpacity=".8" />
      <path d="M-12.600-53.500C-6-51 4-51 10.600-53.500" fill="none" stroke={TONE.gold[1]} strokeWidth="2.400" />
      <path d="M-9.800-44.500C-5-43 2-43 6.600-44.300V-32.500C2-31-5-31-10-32.700Z" fill={TONE.teal[0]} {...fine} />
      <path d="M-5.500-43.500V-50" stroke={TONE.gold[1]} strokeWidth="2.200" strokeLinecap="round" />
      <path transform="translate(-6.200 -68) scale(.115)" d={MARK} fill={WHITE} />
      <g transform="translate(-1 -86)"><Head to={-1} /></g>
      {/* The other arm, and the phone that says yes */}
      <Limb d="M-11.500-73-18.500-60-27-65" w={5.8} fill={SKIN} />
      <Limb d="M-11.500-73-18-61" w={8.6} fill={WHITE} />
      <g transform="translate(-32 -72) rotate(-9)">
        <rect x="-7.500" y="-13" width="17" height="27" rx="3.400" fill={MORE.ink[2]} {...thin} />
        <rect x="-8.700" y="-13.600" width="16.500" height="26.600" rx="3.200" fill={MORE.ink[1]} {...thin} />
        <rect x="-6.700" y="-11" width="12.500" height="21.400" rx="1.600" fill={WHITE} />
        <circle cx="-.500" cy="-3.500" r="4.600" fill={TONE.gold[1]} {...fine} />
        <path d="M-2.800-3.400-1.100-1.600 2-5.200" fill="none" stroke={INK} strokeWidth="1.600" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M-4 4.500H3M-2.500 7.500H1.500" stroke={INK} strokeOpacity=".5" strokeWidth="1.500" strokeLinecap="round" />
      </g>
      <Grip x={-28.4} y={-63.6} turn={74} />
    </Stand>
  );
}

/**
 * Who checks and says yes, on the quay beside the approval box, facing the
 * ship. Each owner's yes is a tick on the list; the pen keeps going down it.
 */
export function Checker({ x, y, z, have }: { x: number; y: number; z: number; have: number }) {
  return (
    <Stand x={x} y={y} z={z} s={0.98} className="jln-man">
      <Legs to={1} tone={MORE.ink} shoe={TONE.gold[2]} />
      <Limb d="M11.500-73 21-62 31-60" w={7.8} fill={TONE.teal[2]} />
      <Torso tone={TONE.teal} />
      {/* The bright bands of the jacket, its zip and its collar */}
      <path d="M-12-61C-6-58.500 6-58.500 12.500-61V-55.500C6-53-6-53-12-55.500Z" fill={TONE.gold[1]} {...fine} />
      <path d="M-6-80.500-4.500-59M7.500-80 7-59" stroke={TONE.gold[1]} strokeWidth="3.400" />
      <path d="M.8-73V-41.500" stroke={INK} strokeOpacity=".5" strokeWidth="1.200" />
      <Collar fill={TONE.teal[0]} dark={TONE.teal[2]} />
      <g transform="translate(1 -86)"><Head to={1} hat={<Helmet />} /></g>
      {/* The list */}
      <g transform="translate(33 -57)">
        <path d="M-18.500 4.500 2-12.200 22.500-2 2 15.500Z" fill={TONE.gold[2]} {...thin} />
        <path d="M-18.500 1.500 2-15.200 22.500-5 2 12.500Z" fill={WHITE} {...thin} />
        <path d="M6.500-13 14.800-8.900 12-6.500 3.800-10.600Z" fill={TONE.gold[1]} {...fine} />
        {[0, 1].map((k) => (
          <g key={k} transform={`translate(${f(-7 * k)} ${f(5.8 * k)})`}>
            <path d="M2.400-6 12-1.200" stroke={INK} strokeOpacity=".34" strokeWidth="2.300" strokeLinecap="round" />
            <path className="jln-pop" data-shown={have > k || undefined} d="M-6-6.600-3.900-3.600.800-8.400" fill="none" stroke="var(--jl-mint-ink)" strokeWidth="2.900" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        ))}
      </g>
      <Limb d="M-11.500-73-13.500-59" w={8.4} fill={TONE.teal[1]} />
      <g className="jln-pen">
        <path d="M27-57 17-71" stroke={INK} strokeWidth="4.800" strokeLinecap="round" />
        <path d="M27-57 17-71" stroke={TONE.peach[1]} strokeWidth="2.400" strokeLinecap="round" />
        <Limb d="M-13.500-59 1-51 15.500-59" w={8.200} fill={TONE.teal[1]} />
        <Grip x={19.5} y={-61.5} turn={-28} />
      </g>
    </Stand>
  );
}
