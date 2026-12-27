import type { ReactNode } from 'react';

import { at, Box, Canals, Coin, Drum, Flat, INK, line, MORE, on, RaisedMark, rect, round, TONE, WHITE, type Tone } from './kit';
import Swing from './Swing';

const text = { fill: INK, fontWeight: 800, fontFamily: 'inherit' };
const dot = (r: number, deg: number) => [(r * Math.cos((deg * Math.PI) / 180)).toFixed(1), (r * Math.sin((deg * Math.PI) / 180)).toFixed(1)] as const;

/** Every channel in the quay: in from the chains and from invoices, through the pool, into the treasury, and the one way out. */
export function Waterways({ z, spouts }: { z: number; spouts: number[] }) {
  return (
    <Canals
      z={z}
      shapes={[rect(90, 40, 34, 456), rect(120, 249, 100, 34), rect(351, 60, 34, 118), rect(196, 90, 24, 124), round(196, 152, 228, 228, 62), rect(410, 249, 210, 34), ...spouts.map((y) => rect(66, y - 8, 28, 16))]}
      walls={[[[90, 40], [124, 40]], [[124, 249], [198, 249]], [[258, 152], [362, 152]], [[424, 249], [620, 249]], [[90, 66], [90, 129]]]}
      flow={[[[107, 56], [107, 266], [222, 266]], [[107, 480], [107, 266], [222, 266]], [[368, 74], [368, 158], [348, 192]], [[208, 206], [208, 98]], [[396, 266], [616, 266]]]}
    />
  );
}

/** The two owners, as they look in the message: Wei Jie with glasses, Nurul in a scarf. 44 wide, round the middle. */
const FACE = [
  <>
    <circle r="21" fill={TONE.gold[0]} />
    <path d="M-15 21C-15 11.500-8 9 0 9S15 11.500 15 21Z" fill={TONE.teal[1]} />
    <path d="M-4.500 5H4.500V11C2.500 14-2.500 14-4.500 11Z" fill="var(--skin-2)" />
    <path d="M-8.500-6C-8.500-12 8.500-12 8.500-6V-.500C8.500 5 4 8 0 8S-8.500 5-8.500-.500Z" fill="var(--skin-1)" />
    <path d="M-9.500-2.500C-11.500-12-6.500-16 1-15.500 8-15 11-10 9.500-2.500 8.500-5 7.500-7 6-8 1-6.500-4-7-6.500-8.500-8-7-8.800-5-9.500-2.500Z" fill={INK} />
    <path d="M-6.500-2.500H-1.500V1.500H-6.500ZM1.500-2.500H6.500V1.500H1.500ZM-1.500-1H1.500" fill="none" stroke={INK} strokeWidth="1.100" strokeLinejoin="round" />
    <path d="M-2.500 4.500C-1 5.800 1 5.800 2.500 4.500" fill="none" stroke={INK} strokeWidth="1.200" strokeLinecap="round" />
  </>,
  <>
    <circle r="21" fill={TONE.mint[0]} />
    <path d="M-16.500 21C-16 11.500-10.500 9-9.500 4-11-5-9.500-15.500 0-15.500S11 -5 9.500 4C10.500 9 16 11.500 16.500 21Z" fill={TONE.peach[1]} />
    <path d="M-6.800-4C-6.800-10 6.800-10 6.800-4V.500C6.800 5 3.500 7.500 0 7.500S-6.800 5-6.800 .500Z" fill="var(--skin-1)" />
    <path d="M-9 6.500C-5 11.500 4 12.500 9.500 8" fill="none" stroke={TONE.peach[2]} strokeWidth="1.600" strokeLinecap="round" />
    <path d="M-3.300-1.500V-.200M3.300-1.500V-.200" stroke={INK} strokeWidth="1.800" strokeLinecap="round" />
    <path d="M-2.300 3.300C-1 4.600 1 4.600 2.300 3.300" fill="none" stroke={INK} strokeWidth="1.200" strokeLinecap="round" />
  </>,
];

/**
 * A chat message that comes out of an owner's key: someone is typing, then who
 * said yes, and how many of the two have. Its tail stands at x, y, z. A card
 * like the page's own buttons, with the same hard shadow (Sky, 27 Dec 2026).
 */
export function Say({ x, y, z, up, who, then, of }: { x: number; y: number; z: number; up: boolean; who: string; then: string; of: 0 | 1 }) {
  const [a, b] = at(x, y, z);
  const card = (w: number, h: number) => {
    const d = `M2 -${h + 15}H${w - 32}a16 16 0 0 1 16 16V-31a16 16 0 0 1 -16 16H21C15 -15 9 -9 0 0 1.500 -7 1 -13 -3 -15.500A16 16 0 0 1 -14 -31V-${h - 1}a16 16 0 0 1 16 -16Z`;
    return (
      <>
        <path d={d} transform="translate(3.500 4.500)" fill={INK} />
        <path d={d} fill={WHITE} stroke={INK} strokeWidth="2.200" strokeLinejoin="round" />
      </>
    );
  };
  const face = (
    <g transform="translate(16 -47)">
      <clipPath id={`jln-face-${of}`}><circle r="21" /></clipPath>
      <g clipPath={`url(#jln-face-${of})`}>{FACE[of]}</g>
      <circle r="21" fill="none" stroke={INK} strokeWidth="1.800" />
    </g>
  );
  return (
    <g transform={`translate(${a.toFixed(1)} ${(b - 8).toFixed(1)})`}>
      <g className="jln-say-size">
        <g className="jln-say" data-up={up || undefined}>
          <g className="jln-say-typing">
            {card(118, 64)}
            {face}
            {[54, 69, 84].map((u, k) => <circle key={u} cx={u} cy="-47" r="4.800" fill={TONE.teal[1]} style={{ animationDelay: `${k * 0.13}s` }} />)}
          </g>
          <g className="jln-say-said">
            {card(236, 64)}
            {face}
            <text x="46" y="-52" fontSize="18" letterSpacing="-.4" {...text}>{who}</text>
            <text x="46" y="-32.500" fontSize="13.500" fontFamily="inherit" fontWeight="600" fill="var(--jl-sub)">{then}</text>
            {/* Approved, and by how many */}
            <g transform="translate(123 -69)">
              <rect width="87" height="22" rx="11" fill={TONE.mint[1]} stroke={INK} strokeWidth="1.500" />
              <path d="M11 11.200l3 3.100 5.300-6.300" fill="none" stroke={INK} strokeWidth="2.300" strokeLinecap="round" strokeLinejoin="round" />
              <text x="25" y="15.200" fontSize="11.800" letterSpacing="-.1" {...text}>Approved</text>
            </g>
            {[0, 1].map((k) => <rect key={k} x={164.500 + k * 24.500} y="-39" width="21" height="6.500" rx="3.250" fill={k <= of ? TONE.teal[0] : WHITE} stroke={INK} strokeWidth="1.400" />)}
          </g>
        </g>
      </g>
    </g>
  );
}

/** The business's own wallet, in the middle of everything: rings on the water, a stone step, a milled gold and jade plinth, and the mark on top. */
export function Hub({ x, y, z }: { x: number; y: number; z: number }) {
  return (
    <>
      <radialGradient id="jln-hub-top" cx=".36" cy=".3" r=".8">
        <stop offset="0" stopColor="var(--hub-1)" />
        <stop offset=".5" stopColor="var(--hub-2)" />
        <stop offset="1" stopColor="var(--hub-3)" />
      </radialGradient>
      <g transform={on.top(x, y, z - 6)} fill="none" stroke={WHITE}>
        <circle r="105" strokeOpacity=".28" strokeWidth="1.6" />
        <circle r="96" strokeOpacity=".5" strokeWidth="2" />
      </g>
      <g transform={on.top(x + 9, y + 3, z - 6)}>
        <circle r="88" fill={INK} fillOpacity=".24" />
      </g>
      <Drum x={x} y={y} z={z - 6} r={86} h={13} tone={TONE.paper} />
      <Drum x={x} y={y} z={z + 7} r={77} h={6} tone={TONE.gold} />
      <Drum x={x} y={y} z={z + 13} r={74} h={24} tone={['var(--hub-2)', TONE.teal[1], TONE.teal[2]]} />
      {Array.from({ length: 25 }, (_, k) => 14 + k * 6.35).map((d) => {
        const [u, v] = [74 * 1.2247 * Math.cos((d * Math.PI) / 180), 74 * 0.7071 * Math.sin((d * Math.PI) / 180)];
        const [a, b] = [(x - y) * 0.866 + u, (x + y) / 2 - z - 37 + v];
        return <path key={d} d={`M${a.toFixed(1)} ${(b + 4).toFixed(1)}v16`} stroke={INK} strokeOpacity=".34" strokeWidth="1.6" strokeLinecap="round" />;
      })}
      <g transform={on.top(x, y, z + 37)}>
        <circle r="70" fill="url(#jln-hub-top)" />
        <circle r="70" fill="url(#jl-iso-dots)" opacity=".7" />
        <circle r="66.5" fill="none" stroke={INK} strokeWidth="5" />
        <circle r="66.5" fill="none" stroke={TONE.gold[1]} strokeWidth="3" />
        {Array.from({ length: 36 }, (_, k) => {
          const [u, v] = dot(60.5, k * 10);
          return <circle key={k} cx={u} cy={v} r="1.5" fill={TONE.gold[0]} fillOpacity=".8" />;
        })}
        <circle r="55" fill="none" stroke={WHITE} strokeOpacity=".22" strokeWidth="1.2" />
      </g>
      <RaisedMark x={x} y={y} z={z + 37} s={98} h={13} />
    </>
  );
}

/** Money in has its own gate, on the same line as the way out: everything that arrives goes under it before it reaches the pool. */
export function GateIn({ z, children }: { z: number; children?: ReactNode }) {
  const [x, w, h] = [146, 28, 48];
  return (
    <>
      <Flat plan={rect(x + 12, 224, w + 6, 104)} z={z} fill={INK} opacity={0.13} />
      <Box x={x} y={213} z={z} w={w} d={28} h={h} />
      <g className="jln-beam">
        <polygon points={beam(x + 12, z, h)} fill={TONE.mint[1]} fillOpacity=".36" />
      </g>
      {children}
      <Box x={x} y={291} z={z} w={w} d={28} h={h} />
      {[319, 241].map((y) => (
        <g key={y} transform={on.right(x + w, y, z + h)}>
          <rect x="6" y="8" width="16" height="32" rx="4" fill={INK} />
          {[12, 21, 30].map((v, k) => (
            <path key={v} className="jln-chev" style={{ animationDelay: `${k * 0.18}s` }} d={`M9.5 ${v}l4.5 4.6 4.5-4.6`} fill="none" stroke={TONE.mint[1]} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          ))}
        </g>
      ))}
      <g transform={on.left(x, 319, z + h)}>
        <rect x="7" y="10" width="14" height="38" rx="2.5" fill={TONE.teal[1]} {...line} strokeWidth="1.2" />
        <circle cx="17.5" cy="31" r="1.5" fill={TONE.gold[1]} />
      </g>
      <Box x={x - 5} y={207} z={z + h} w={w + 10} d={118} h={27} tone={TONE.teal} />
      <Box x={x - 9} y={203} z={z + h + 27} w={w + 18} d={126} h={6} tone={TONE.mint} />
      <g transform={on.right(x + w + 5, 325, z + h + 27)}>
        <text x="59" y="20" textAnchor="middle" fontSize="18" {...text} fill={WHITE}>
          MONEY IN
        </text>
      </g>
    </>
  );
}
const beam = (x: number, z: number, h: number) =>
  [[241, 0], [291, 0], [291, h], [241, h]].map(([y, k]) => `${((x - y) * 0.866).toFixed(1)},${((x + y) / 2 - z - k).toFixed(1)}`).join(' ');

/**
 * The lock on a sliding door: a round plate over the seam, half on each side, so
 * it comes apart when the door does. A gold ring, a dark face and a padlock; all
 * of it turns green when the door may open.
 */
export function Lock({ x, y, r, free }: { x: number; y: number; r: number; free: boolean }) {
  const face = (key: string, rim: string, light: string) => (
    <g key={key} className="jln-lamp" data-on={(key === 'free') === free || undefined}>
      <circle r="14" fill={rim} {...line} strokeWidth="1.500" />
      <circle r="10.600" fill={MORE.ink[2]} stroke={INK} strokeWidth="1" />
      <path d={key === 'free' ? 'M-3.700-1V-4.600a3.700 3.700 0 0 1 7.200-1.200' : 'M-3.700-1V-4a3.700 3.700 0 0 1 7.400 0V-1'} fill="none" stroke={light} strokeWidth="2.100" strokeLinecap="round" />
      <rect x="-5.800" y="-1.700" width="11.600" height="8.700" rx="2" fill={light} />
      <path d="M0 1.700v2.200" stroke={MORE.ink[2]} strokeWidth="2.200" strokeLinecap="round" />
    </g>
  );
  return (
    <g transform={`translate(${x} ${y}) scale(${(r / 14).toFixed(3)})`}>
      {face('shut', TONE.gold[1], TONE.gold[0])}
      {face('free', TONE.mint[2], TONE.mint[0])}
    </g>
  );
}

/** How thick the strong room's door is. */
const SLAB = 6;
const STEEL_ROD: Tone = ['var(--steel-1)', 'var(--steel-2)', 'var(--steel-3)'];
/**
 * The treasury: a small strong room. The light turns green, the door swings, a
 * coin goes in, the door shuts and the light is red again (the clock is
 * .jln-save's, in styles/jade-landing-next.css). The lights say it all: there is
 * no lock to watch (Sky, 26 Dec 2026). A dollar lies on the roof. `children` is
 * the coin: it shows on the quay and through the doorway, never through the wall.
 */
export function Vault({ x, y, z, children }: { x: number; y: number; z: number; children?: ReactNode }) {
  const [w, d, h] = [80, 64, 50];
  const [front, side, top] = [y + d, x + w, z + h];
  // The doorway on the front wall, from its left end; it goes down to the ground.
  const [du, dw, dv] = [10, 44, 6];
  const hole = `M${du} ${h}V${dv}h${dw}V${h}Z`;
  const [a, b] = [at(x - 70, front, z), at(side + 70, front, z)];
  const stone = { fill: TONE.paper[1], ...line, strokeWidth: 1.1 };
  const shade = { fill: TONE.paper[2], ...line, strokeWidth: 1.1 };
  return (
    <>
      <clipPath id="jln-vault-hole">
        <path transform={on.left(x, front, top)} d={hole} />
      </clipPath>
      <clipPath id="jln-vault-way">
        <path transform={on.left(x, front, top)} d={hole} />
        <path d={`M${a.join(' ')}L${b.join(' ')}v300L${a[0]} ${a[1] + 300}Z`} />
      </clipPath>
      <Flat plan={rect(x + 6, y + 6, w + 14, d + 5)} z={z} fill={INK} opacity={0.14} />
      <Box x={x} y={y} z={z} w={w} d={d} h={h} tone={MORE.ink} />

      {/* Inside: a lit room with what is saved so far */}
      <g clipPath="url(#jln-vault-hole)">
        <path transform={on.left(x, front, top)} d={hole} fill={MORE.ink[2]} />
        <path transform={on.left(x, front - 42, top)} d={`M-30 0H${w + 20}V${h}H-30Z`} fill={TONE.gold[1]} />
        <path transform={on.right(x + 2, front, top)} d={`M0 0H42V${h}H0Z`} fill={TONE.gold[2]} {...line} strokeWidth="1.1" />
        <Flat plan={rect(x + 2, front - 42, w, 42)} z={z} fill={TONE.gold[0]} stroke />
        <Coin x={x + 17} y={front - 32} z={z} r={9} h={4} n={5} kind="usd" />
        <Coin x={x + 40} y={front - 34} z={z} r={9} h={4} n={7} kind="usdc" />
        <Coin x={x + 62} y={front - 32} z={z} r={9} h={4} n={4} kind="usdt" />
      </g>

      {/* The front: stone at the corners and along the ground, a steel frame round the doorway */}
      <g transform={on.left(x, front, top)}>
        <rect x="0" y="0" width="6" height={h} {...stone} />
        <rect x={w - 6} y="0" width="6" height={h} {...stone} />
        <path d={`M0 ${h - 7}H${du - 2}V${h}H0ZM${du + dw + 2} ${h - 7}H${w}V${h}H${du + dw + 2}Z`} {...stone} />
        <path d={`M${du - 1.6} ${h}V${dv - 1.6}h${dw + 3.2}V${h}`} fill="none" stroke={INK} strokeWidth="5" />
        <path d={`M${du - 1.6} ${h}V${dv - 1.6}h${dw + 3.2}V${h}`} fill="none" stroke={TONE.gold[0]} strokeWidth="2.6" />
        <rect x="58.500" y="8" width="14" height="29" rx="7" fill={INK} stroke="var(--steel-2)" strokeWidth="1.200" />
        {[16, 29].map((v) => <circle key={v} cx="65.500" cy={v} r="4.700" fill={MORE.ink[0]} />)}
        <g className="jln-shut"><circle cx="65.500" cy="16" r="8.500" fill="var(--stop)" fillOpacity=".32" /><circle cx="65.500" cy="16" r="4.700" fill="var(--stop)" /></g>
        <g className="jln-ajar"><circle cx="65.500" cy="29" r="8.500" fill="var(--go)" fillOpacity=".34" /><circle cx="65.500" cy="29" r="4.700" fill="var(--go)" /></g>
      </g>

      {/* The side: one plain wall between the stone */}
      <g transform={on.right(side, front, top)}>
        <rect width={d} height={h} fill={TONE.teal[1]} />
        <rect width={d} height={h} fill="url(#jl-iso-dots)" {...line} strokeWidth="1.1" />
        <rect x="0" y="0" width="6" height={h} {...shade} />
        <rect x={d - 6} y="0" width="6" height={h} {...shade} />
        <rect x="0" y={h - 7} width={d} height="7" {...shade} />
      </g>

      <g clipPath="url(#jln-vault-way)">{children}</g>

      {[5, 28].map((k) => <Drum key={k} x={x + du - 2} y={front + 3.5} z={z + k} r={2.5} h={9} tone={STEEL_ROD} />)}
      <g transform={`translate(${at(x + du, front, top - dv).map((v) => v.toFixed(1)).join(' ')})`}>
        <Swing w={dw} h={h - dv} n={SLAB} />
      </g>

      {/* The name on a gold beam, a stone slab, and a dollar */}
      <Box x={x - 5} y={y - 5} z={top} w={w + 10} d={d + 10} h={19} tone={TONE.gold} />
      <g transform={on.left(x - 5, front + 5, top + 19)}>
        <text x={(w + 10) / 2} y="15.6" textAnchor="middle" fontSize="15" letterSpacing=".1" {...text}>
          TREASURY
        </text>
      </g>
      <g transform={on.right(side + 5, front + 5, top + 19)}>
        {[14, 28, 42, 56].map((u) => <rect key={u} x={u} y="6.5" width="7" height="8" rx="1.4" fill={INK} fillOpacity=".55" />)}
      </g>
      <Box x={x - 6.5} y={y - 6.5} z={top + 19} w={w + 13} d={d + 13} h={5} tone={TONE.teal} />
      <Coin x={x + w / 2} y={y + d / 2} z={top + 24} r={26} h={8} kind="usd" />
    </>
  );
}
