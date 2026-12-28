import { at, Coin, Drum, Flat, INK, IsoDefs, line, Mark, MORE, on, Pad, Prism, RaisedMark, rect, round, TONE, up, WHITE, type Tone } from './kit';

const text = { fontWeight: 900, fontFamily: 'inherit' };
/** White on top, dark cyan down the sides. */
const QUAY: Tone = [WHITE, TONE.teal[1], TONE.teal[2]];

/**
 * The vault on our island, as they are made now (Sky, 26 Dec 2026): one flat
 * slab of steel that closes flush, light in the gap round it, a pad to open it
 * and a bar to pull. No wheel and no handles.
 */
function Vault() {
  const [X, Y, Z] = [104, 196, 40];
  const [W, D, H] = [130, 102, 128];
  const front = Y + D;
  const lid = Z + 8 + H;
  /** Flat on the front, n out from it. */
  const face = (n: number) => on.left(X, front + n, lid);
  const slab = { x: 14, y: 13, width: 102, height: 104, rx: 13 };
  const deep = Array.from({ length: 13 }, (_, k) => k);
  return (
    <>
      <Flat plan={rect(X + 6, Y + 14, 158, 114)} z={Z} fill={INK} opacity={0.16} />
      <Prism plan={round(X - 6, Y - 6, W + 12, D + 12, 14)} z={Z} h={8} tone={MORE.ink} dots={false} />
      <Prism plan={round(X, Y, W, D, 12)} z={Z + 8} h={H} tone={TONE.teal} />
      {/* The side: cooling slots, and a line of light along the top */}
      <g transform={on.right(X + W, front, lid)}>
        <rect x="18" y="30" width={D - 36} height={H - 52} rx="9" fill="none" stroke={INK} strokeOpacity=".55" strokeWidth="1.500" />
        {[0, 1, 2, 3, 4].map((k) => <rect key={k} x="30" y={46 + k * 11} width={D - 60} height="5" rx="2.500" fill={INK} fillOpacity=".8" />)}
        <path d={`M20 14H${D - 20}`} stroke={TONE.gold[1]} strokeWidth="4" strokeLinecap="round" />
      </g>
      {/* The opening: dark, with light in the gap */}
      <g transform={face(0)}>
        <rect x="7" y="6" width="116" height="118" rx="18" fill={INK} />
        <rect x="9.500" y="8.500" width="111" height="113" rx="16" fill="none" stroke={TONE.gold[0]} strokeWidth="2.600" />
      </g>
      {/* The slab, twelve slices thick */}
      {deep.map((n) => <rect key={`i${n}`} transform={face(n)} {...slab} fill={INK} stroke={INK} strokeWidth="3" />)}
      {deep.map((n) => <rect key={`s${n}`} transform={face(n)} {...slab} fill="var(--steel-3)" />)}
      <g transform={face(12)}>
        <rect {...slab} fill="var(--steel-1)" {...line} />
        <rect {...slab} fill="url(#jl-iso-fall)" opacity=".55" />
        <path d="M18 26a9 9 0 0 1 9-9h78" fill="none" stroke={WHITE} strokeWidth="2.600" strokeLinecap="round" />
        {/* One pressed panel with our mark, and the bar beside it */}
        <rect x="23" y="23" width="52" height="84" rx="8" fill="var(--steel-2)" stroke={INK} strokeOpacity=".5" strokeWidth="1.300" />
        <path d="M27 31a5 5 0 0 1 5-5h34" fill="none" stroke={INK} strokeOpacity=".28" strokeWidth="1.800" strokeLinecap="round" />
        <Mark t="translate(28 44)" s={42} fill={TONE.teal[1]} />
        <Pad x={81} y={23} />
        <rect x="81" y="91" width="30" height="16" rx="5" fill={INK} />
        <circle cx="88.500" cy="99" r="2.900" fill={TONE.gold[1]} />
        <path d="M95 99h11" stroke={WHITE} strokeOpacity=".85" strokeWidth="2.200" strokeLinecap="round" />
      </g>
      {/* Hinges you hardly see */}
      {[30, 88].map((v) => <rect key={v} transform={face(6)} x="9.500" y={v} width="5" height="17" rx="2.500" fill="var(--steel-2)" {...line} strokeWidth="1.200" />)}
      <Prism plan={round(X + 7, Y + 7, W - 14, D - 14, 10)} z={lid} h={5} tone={TONE.teal} dots={false} />
      <RaisedMark x={X + W / 2} y={Y + D / 2} z={lid + 5} s={84} h={11} />
    </>
  );
}

/** The island on Splashz: a vault that sits with the wallet. */
function SplashIsland() {
  return (
    <>
      <Prism plan={round(50, 184, 254, 214, 40)} z={-26} h={16} tone={MORE.deep} />
      <Prism plan={round(56, 190, 242, 202, 36)} z={-10} h={50} tone={QUAY} />
      <text transform={on.left(56, 392, 40)} x="121" y="37" textAnchor="middle" fontSize="33" letterSpacing="3" {...text} fill={WHITE}>
        SPLASHZ
      </text>
      <Vault />
      <Coin x={268} y={258} z={40} r={19} h={9} n={5} kind="usdc" />
      <Coin x={268} y={310} z={40} r={19} h={9} n={3} kind="usdt" />
      <Coin x={110} y={366} z={40} r={19} h={9} n={2} kind="usd" />
      <Coin x={168} y={368} z={40} r={19} h={9} n={1} kind="usdc" />
      <Coin x={222} y={350} z={40} r={19} h={9} n={2} kind="usdc" />
      <Coin x={268} y={358} z={40} r={19} h={9} n={1} kind="usdg" />
    </>
  );
}

/** Bulan is the moon. */
function BulanIsland({ id }: { id: string }) {
  const crater = (x: number, y: number, r: number) => {
    const [a, b] = at(x, y, 48);
    return <ellipse key={`${x}${y}`} cx={a.toFixed(1)} cy={b.toFixed(1)} rx={r * 1.2247} ry={r * 0.7071} fill={MORE.moon[1]} stroke={INK} strokeOpacity=".35" strokeWidth="1.2" />;
  };
  return (
    <g className="jln-tr-moon">
      <Drum x={186} y={-20} z={-24} r={134} h={18} tone={MORE.deep} />
      <Drum x={186} y={-20} z={-6} r={126} h={54} tone={MORE.moon} />
      <path id={`${id}-arc`} d="M45 122A154 89 0 0 0 311 122" fill="none" />
      <text fontSize="33" letterSpacing="3" {...text} fill={INK} textAnchor="middle">
        <textPath href={`#${id}-arc`} startOffset="50%">
          BULAN
        </textPath>
      </text>
      {crater(120, -40, 13)}
      {crater(258, 24, 17)}
      {crater(212, 62, 9)}
      {crater(176, -112, 11)}
      {/* The moon's own mark, on a dark seal */}
      <Drum x={186} y={-20} z={48} r={58} h={10} tone={MORE.ink} />
      <image href="/jade/landing/bulan.svg" width="86" height="86" transform={up(143, 23, 58)} />
      {[
        [100, 22, 6],
        [122, 54, 4],
        [152, 76, 3],
        [262, -66, 5],
        [282, -28, 3],
      ].map(([x, y, n]) => (
        <Coin key={x} x={x} y={y} z={48} r={16} h={9} n={n} kind="usd" />
      ))}
    </g>
  );
}

/** One island on its own, for the pop-up. */
export function Island({ of }: { of: 'splash' | 'bulan' }) {
  return (
    <svg className="jln-island" viewBox={of === 'splash' ? '-312 -96 424 476' : '4 -124 348 334'} aria-hidden>
      <IsoDefs />
      {of === 'splash' ? <SplashIsland /> : <BulanIsland id="jln-tm-b" />}
    </svg>
  );
}

/**
 * Treasury on two islands: a vault that sits with the wallet on Splash, and
 * Bulan, the moon, for the bigger money. A causeway joins them. Drawn in code;
 * the words beside it say the same.
 */
export default function TreasuryScene() {
  return (
    <svg className="jln-tr" viewBox="-300 -112 664 504" aria-hidden>
      <IsoDefs />
      {/* The causeway goes under both islands */}
      <Prism plan={rect(240, 60, 40, 160)} z={20} h={18} tone={QUAY} />
      {[102, 128, 154, 180].map((y) => (
        <Drum key={y} x={260} y={y} z={38} r={8} h={5} />
      ))}
      <SplashIsland />
      <g transform="translate(18 -4)">
        <BulanIsland id="jln-tr-b" />
      </g>
      <circle cx="-240" cy="-60" r="2.6" fill={WHITE} fillOpacity=".7" />
      <circle cx="-180" cy="20" r="1.8" fill={WHITE} fillOpacity=".6" />
      <circle cx="330" cy="250" r="2.4" fill={WHITE} fillOpacity=".7" />
      <circle cx="280" cy="330" r="1.8" fill={WHITE} fillOpacity=".5" />
      <circle cx="-270" cy="110" r="2" fill={WHITE} fillOpacity=".5" />
    </svg>
  );
}
