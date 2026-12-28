import type { ReactNode } from 'react';

import { at, Box, Coin, Drum, Flat, INK, line, MORE, on, Prism, RaisedMark, rect, round, TONE, WHITE, type Tone } from './kit';
import Swing from './Swing';

const text = { fill: INK, fontWeight: 800, fontFamily: 'inherit' };
const dot = (r: number, deg: number) => [(r * Math.cos((deg * Math.PI) / 180)).toFixed(1), (r * Math.sin((deg * Math.PI) / 180)).toFixed(1)] as const;

/** The middle of the quay: where the pool stands, and how far out the belt round it runs. */
const [MX, MY, RING] = [310, 266, 100];
const ring = `M${MX - RING} ${MY}a${RING} ${RING} 0 1 1 ${2 * RING} 0a${RING} ${RING} 0 1 1 ${-2 * RING} 0`;
/** Where the two halves of the long belt meet and turn in. */
const [JX, JY] = [107, 266];

/**
 * Every road in the quay is a moving belt (Sky, 27 Dec 2026: no water, a road
 * that carries): in from the chains and from invoices, round the pool, into the
 * treasury, and the one way out, which bends to the plate under the crane. Each
 * path is drawn the way it runs, lying on the ground, so its slats are always
 * square to it, in the bends too. w is how wide it is.
 */
export function Belts({ z, spouts, plate }: { z: number; spouts: number[]; plate: { x: number; y: number } }) {
  const bend = plate.x - 34;
  const belts: { w: number; d: string }[] = [
    { w: 15, d: spouts.map((y) => `M66 ${y}H94`).join('') },
    { w: 32, d: `M${JX} 42V${JY}M${JX} 492V${JY}M${JX} ${JY}H${MX - RING}M218 452V300M${MX + RING - 6} ${MY}H${bend}A34 34 0 0 0 ${plate.x} ${MY - 34}V${plate.y + 8}` },
    { w: 24, d: `M240 200H204A20 20 0 0 1 184 180V92` },
    { w: 26, d: ring },
  ];
  const lay = (wider: number, stroke: string) => belts.map(({ w, d }) => <path key={w} d={d} stroke={stroke} strokeWidth={w + wider} />);
  return (
    <g transform={on.top(0, 0, z)} fill="none" strokeLinejoin="round">
      {lay(7, INK)}
      {lay(4, 'var(--steel-1)')}
      {lay(-1, INK)}
      {lay(-3, 'var(--belt-1)')}
      {/* The one round the pool runs over the ends of the others, so no slats cross */}
      {belts.map(({ w, d }) => (
        <g key={w}>
          {d === ring ? <path d={d} stroke="var(--belt-1)" strokeWidth={w - 3} /> : null}
          <path className="jln-belt" d={d} stroke="var(--belt-2)" strokeWidth={w - 3} strokeDasharray="3 11" />
        </g>
      ))}
      {/* Where two belts become one: a turning plate */}
      <circle cx={JX} cy={JY} r="23" fill="var(--steel-1)" stroke={INK} strokeWidth="1.800" />
      <circle cx={JX} cy={JY} r="18.500" fill="var(--belt-1)" stroke={INK} strokeWidth="1.500" />
      <circle className="jln-spin" cx={JX} cy={JY} r="11.500" stroke="var(--belt-2)" strokeWidth="11" strokeDasharray="4 8.040" style={{ transformOrigin: `${JX}px ${JY}px` }} />
      <circle cx={JX} cy={JY} r="4.500" fill={TONE.gold[1]} stroke={INK} strokeWidth="1.500" />
      {/* Where the money is stacked, under the crane */}
      <circle cx={plate.x + 3} cy={plate.y + 3} r="29" fill={INK} fillOpacity=".16" />
      <circle cx={plate.x} cy={plate.y} r="28" fill="var(--steel-1)" stroke={INK} strokeWidth="1.800" />
      <circle cx={plate.x} cy={plate.y} r="22.500" fill="var(--steel-2)" stroke={TONE.gold[1]} strokeWidth="3" />
    </g>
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
export function Say({ x, y, z, up, who, then, of, whose = of }: { x: number; y: number; z: number; up: boolean; who: string; then: string; of: 0 | 1; whose?: 0 | 1 }) {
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
      <g clipPath={`url(#jln-face-${of})`}>{FACE[whose]}</g>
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

/** The business's own wallet, in the middle of everything, with a belt running round it: a stone step, a milled gold and jade plinth, and the mark on top. */
export function Hub({ x, y, z }: { x: number; y: number; z: number }) {
  return (
    <>
      <radialGradient id="jln-hub-top" cx=".36" cy=".3" r=".8">
        <stop offset="0" stopColor="var(--hub-1)" />
        <stop offset=".5" stopColor="var(--hub-2)" />
        <stop offset="1" stopColor="var(--hub-3)" />
      </radialGradient>
      <g transform={on.top(x + 7, y + 3, z)}>
        <circle r="84" fill={INK} fillOpacity=".3" />
      </g>
      <Drum x={x} y={y} z={z} r={83} h={7} tone={TONE.paper} />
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
/** The sign of a bank, in a square of 100: a gable, three columns and a step. */
const BANK = 'M50 6L94 31V41H6V31ZM15 47H29V75H15ZM43 47H57V75H43ZM71 47H85V75H71ZM6 81H94V94H6Z';
/**
 * The treasury: a small bank (Sky, 27 Dec 2026), white stone with columns down
 * its side, lit windows behind them, and the sign of a bank on its roof, cut
 * like our own mark. The light turns green, the door swings, a coin goes in, the
 * door shuts and the light is red again (the clock is .jln-save's, in
 * styles/jade-landing-next.css). The lights say it all: there is no lock to
 * watch. `children` is the coin: it shows on the quay and through the doorway,
 * never through the wall.
 */
export function Vault({ x, y, z, children }: { x: number; y: number; z: number; children?: ReactNode }) {
  const [w, d, h, porch] = [84, 70, 56, 17];
  const [front, side, top] = [y + d, x + w, z + h];
  // The doorway on the front wall, from its left end; it goes down to the ground.
  const [du, dw, dv] = [12, 44, 8];
  const hole = `M${du} ${h}V${dv}h${dw}V${h}Z`;
  const [a, b] = [at(x - 70, front, z), at(side + 70, front, z)];
  const stone = { fill: TONE.paper[0], ...line, strokeWidth: 1.1 };
  const wide = w + porch + 8;
  return (
    <>
      <clipPath id="jln-vault-hole">
        <path transform={on.left(x, front, top)} d={hole} />
      </clipPath>
      <clipPath id="jln-vault-way">
        <path transform={on.left(x, front, top)} d={hole} />
        <path d={`M${a.join(' ')}L${b.join(' ')}v300L${a[0]} ${a[1] + 300}Z`} />
      </clipPath>
      <Flat plan={rect(x + 6, y + 6, w + porch + 14, d + 5)} z={z} fill={INK} opacity={0.14} />
      <Box x={x} y={y} z={z} w={w} d={d} h={h} tone={TONE.teal} />

      {/* Inside: a lit room with what is saved so far */}
      <g clipPath="url(#jln-vault-hole)">
        <path transform={on.left(x, front, top)} d={hole} fill={MORE.ink[2]} />
        <path transform={on.left(x, front - 42, top)} d={`M-30 0H${w + 20}V${h}H-30Z`} fill={TONE.gold[1]} />
        <path transform={on.right(x + 2, front, top)} d={`M0 0H42V${h}H0Z`} fill={TONE.gold[2]} {...line} strokeWidth="1.1" />
        <Flat plan={rect(x + 2, front - 42, w, 42)} z={z} fill={TONE.gold[0]} stroke />
        <Coin x={x + 19} y={front - 32} z={z} r={9} h={4} n={5} kind="usdg" />
        <Coin x={x + 42} y={front - 32} z={z} r={9} h={4} n={7} kind="usdc" />
        <Coin x={x + 64} y={front - 32} z={z} r={9} h={4} n={4} kind="usdt" />
      </g>

      {/* The front: a stone pillar at each end and a course along the ground, a gold frame round the doorway, and the light */}
      <g transform={on.left(x, front, top)}>
        {[0, w - 7].map((u) => (
          <g key={u}>
            <rect x={u} y="0" width="7" height={h} {...stone} />
            <path d={`M${u + 2.500} 7V${h - 9}M${u + 4.700} 7V${h - 9}`} stroke={INK} strokeOpacity=".28" strokeWidth=".9" />
          </g>
        ))}
        <path d={`M0 ${h - 6}H${du - 2}V${h}H0ZM${du + dw + 2} ${h - 6}H${w}V${h}H${du + dw + 2}Z`} {...stone} />
        <path d={`M${du - 1.6} ${h}V${dv - 1.6}h${dw + 3.2}V${h}`} fill="none" stroke={INK} strokeWidth="5" />
        <path d={`M${du - 1.6} ${h}V${dv - 1.6}h${dw + 3.2}V${h}`} fill="none" stroke={TONE.gold[0]} strokeWidth="2.6" />
        <rect x="60" y="11" width="14" height="29" rx="7" fill={INK} stroke="var(--steel-2)" strokeWidth="1.200" />
        {[19, 32].map((v) => <circle key={v} cx="67" cy={v} r="4.700" fill={MORE.ink[0]} />)}
        <g className="jln-shut"><circle cx="67" cy="19" r="8.500" fill="var(--stop)" fillOpacity=".32" /><circle cx="67" cy="19" r="4.700" fill="var(--stop)" /></g>
        <g className="jln-ajar"><circle cx="67" cy="32" r="8.500" fill="var(--go)" fillOpacity=".34" /><circle cx="67" cy="32" r="4.700" fill="var(--go)" /></g>
      </g>

      {/* The side: lit windows, and in front of them a row of columns on a step */}
      <g transform={on.right(side, front, top)}>
        {[6, 23.300, 40.700, 58].map((u) => (
          <g key={u}>
            <rect x={u} y="9" width="7.500" height={h - 16} rx="3.750" fill={TONE.gold[1]} {...line} strokeWidth="1.1" />
            <path d={`M${u} 27H${u + 7.500}`} stroke={INK} strokeWidth="1" />
          </g>
        ))}
      </g>
      <Box x={side} y={y} z={z} w={porch} d={d} h={5} />
      {[9, 26.300, 43.700, 61].map((v) => (
        <g key={v}>
          <Box x={side + 2.500} y={y + v - 6} z={z + 5} w={12} d={12} h={3} />
          <Drum x={side + 8.500} y={y + v} z={z + 8} r={4.400} h={h - 12} tone={TONE.paper} />
          <Box x={side + 2.500} y={y + v - 6} z={top - 4} w={12} d={12} h={4} />
        </g>
      ))}

      <g clipPath="url(#jln-vault-way)">{children}</g>

      {[5, 33].map((k) => <Drum key={k} x={x + du - 2} y={front + 3.5} z={z + k} r={2.5} h={9} tone={STEEL_ROD} />)}
      <g transform={`translate(${at(x + du, front, top - dv).map((v) => v.toFixed(1)).join(' ')})`}>
        <Swing w={dw} h={h - dv} n={SLAB} />
      </g>

      {/* The name in the stone, a gold cornice, a step, and the sign */}
      <Box x={x - 4} y={y - 4} z={top} w={wide} d={d + 8} h={24} />
      <g transform={on.left(x - 4, front + 4, top + 24)}>
        <text x={wide / 2} y="20" textAnchor="middle" fontSize="17" letterSpacing=".2" {...text} fontWeight={900}>TREASURY</text>
      </g>
      <Box x={x - 8} y={y - 8} z={top + 24} w={wide + 8} d={d + 16} h={5} tone={TONE.gold} />
      <Box x={x + 5} y={y + 1} z={top + 29} w={wide - 18} d={d - 2} h={6} />
      <Prism plan={round(x + wide / 2 - 35, y + d / 2 - 31, 62, 62, 14)} z={top + 35} h={11} tone={TONE.teal} />
      <RaisedMark x={x + wide / 2 - 4} y={y + d / 2} z={top + 46} s={44} h={6} d={BANK} />
    </>
  );
}
