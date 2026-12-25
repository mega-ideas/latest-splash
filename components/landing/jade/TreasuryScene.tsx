import { at, Box, Coin, Drum, Flat, INK, IsoDefs, line, MORE, on, Prism, RaisedMark, rect, round, TONE, up, WHITE, type Tone } from './kit';

const text = { fontWeight: 900, fontFamily: 'inherit' };
/** White on top, dark cyan down the sides. */
const QUAY: Tone = [WHITE, TONE.teal[1], TONE.teal[2]];

/** How far the vault's handle stands off its door, and where its five grips are. */
const SHAFT = 42;
const GRIPS = [0, 72, 144, 216, 288];
/** The handle seen flat: a ring, five spokes through it and a round grip on the end of each. */
const Wheel = ({ c, fill, grow }: { c: number; fill: string; grow: number }) => (
  <g fill={fill} stroke={fill}>
    <circle cx={c} cy={c} r="29" fill="none" strokeWidth={7.6 + grow * 2} />
    {GRIPS.map((a) => (
      <g key={a} transform={`rotate(${a} ${c} ${c})`}>
        <path d={`M${c} ${c}V${c - 38}`} strokeWidth={5.4 + grow * 2} />
        <circle cx={c} cy={c - 41} r={5.6 + grow} stroke="none" />
      </g>
    ))}
    <circle cx={c} cy={c} r={11 + grow} stroke="none" />
  </g>
);

/**
 * The vault on Splash. It is a real room: a floor and a wall behind a round
 * opening in thick steel, with the money standing inside. The door hangs open
 * on its left, so we see its inner side, with the bolts that lock it; the
 * handle that turns them is on the outer side, behind.
 */
function Vault({ id }: { id: string }) {
  const [X, Y, Z] = [104, 196, 40];
  const [W, D, H] = [130, 102, 128];
  const front = Y + D;
  const lid = Z + 8 + H;
  const [cx, cy, r] = [76, 64, 46];
  const mid = lid - cy;
  const THICK = 15;
  const ring = (n: number, rad: number, size: number, c: number, d: number, fill: string) =>
    Array.from({ length: n }, (_, i) => {
      const a = ((i + 0.5) * 2 * Math.PI) / n;
      return <circle key={i} cx={(c + rad * Math.cos(a)).toFixed(1)} cy={(d + rad * Math.sin(a)).toFixed(1)} r={size} fill={fill} stroke={INK} strokeWidth="1.1" />;
    });
  const hole = (y: number) => <circle transform={on.left(X, y, lid)} cx={cx} cy={cy} r={r} />;

  // Inside the room.
  const floor = Z + 6;
  const back = Y + 5;
  const wall = X + 5;
  const p = (a: [number, number][]) => a.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

  // The door, a quarter turn open.
  const hinge = X + cx - r - 13;
  const R = r + 5;
  const dy = front + 9 + R;
  const face = (x: number) => on.right(x, dy + R, mid + R);
  const disc = (from: number, to: number, rad: number, fill: (k: number) => string) => {
    const n = to - from;
    return (
      <>
        {Array.from({ length: n + 1 }, (_, k) => <circle key={`i${k}`} transform={face(from + k)} cx={R} cy={R} r={rad} fill={INK} stroke={INK} strokeWidth="3" />)}
        {Array.from({ length: n + 1 }, (_, k) => <circle key={`f${k}`} transform={face(from + k)} cx={R} cy={R} r={rad} fill={fill(k)} />)}
      </>
    );
  };

  return (
    <>
      <Flat plan={rect(X + 6, Y + 14, 158, 114)} z={Z} fill={INK} opacity={0.16} />
      <Box x={X - 5} y={Y - 5} z={Z} w={W + 10} d={D + 10} h={8} tone={QUAY} />
      <Box x={X} y={Y} z={Z + 8} w={W} d={D} h={H} tone={TONE.teal} />
      {/* A panel, its screws and a vent on the side */}
      <g transform={on.right(X + W, front, lid)}>
        <rect x="8" y="9" width={D - 16} height={H - 18} rx="5" fill="none" stroke={INK} strokeOpacity=".7" strokeWidth="1.5" />
        {[[15, 16], [D - 15, 16], [15, H - 16], [D - 15, H - 16]].map(([u, v]) => <circle key={`${u}${v}`} cx={u} cy={v} r="2.4" fill={TONE.gold[1]} stroke={INK} strokeWidth=".8" />)}
        {[0, 1, 2, 3, 4].map((k) => <rect key={k} x="32" y={40 + k * 10} width="38" height="5" rx="2.5" fill={INK} fillOpacity=".8" />)}
      </g>

      {/* The steel round the opening */}
      <g transform={on.left(X, front, lid)}>
        <rect x="6" y="6" width={W - 12} height={H - 12} rx="7" fill={TONE.teal[0]} {...line} strokeWidth="1.4" />
        <circle cx={cx} cy={cy} r={r + 8} fill={WHITE} {...line} />
        {ring(14, r + 4, 2.1, cx, cy, TONE.gold[1])}
        <circle cx={cx} cy={cy} r={r} fill={TONE.paper[1]} {...line} />
      </g>
      <clipPath id={`${id}-a`}>{hole(front)}</clipPath>
      <clipPath id={`${id}-b`}>{hole(front - THICK)}</clipPath>
      <g clipPath={`url(#${id}-a)`}>
        {/* The thickness of the wall, then the room behind it */}
        {[0.25, 0.5, 0.75].map((k) => (
          <circle key={k} transform={on.left(X, front - THICK * k, lid)} cx={cx} cy={cy} r={r} fill="none" stroke={INK} strokeOpacity=".28" strokeWidth="1.1" />
        ))}
        <g clipPath={`url(#${id}-b)`}>
          <polygon points={p([at(wall, front, floor), at(wall, back, floor), at(wall, back, lid + 60), at(wall, front, lid + 60)])} fill={MORE.ink[2]} />
          <polygon points={p([at(wall, back, floor), at(X + W, back, floor), at(X + W, back, lid + 60), at(wall, back, lid + 60)])} fill={MORE.ink[1]} {...line} />
          <polygon points={p([at(wall, back, floor), at(X + W + 40, back, floor), at(X + W + 40, front, floor), at(wall, front, floor)])} fill={MORE.ink[0]} {...line} />
          {[0.25, 0.5, 0.75].map((k) => (
            <path key={k} d={`M${at(wall, back + D * k, floor).map((v) => v.toFixed(1)).join(' ')}L${at(X + W + 40, back + D * k, floor).map((v) => v.toFixed(1)).join(' ')}`} stroke={INK} strokeOpacity=".5" strokeWidth="1.1" />
          ))}
          {/* Two shelves of coins on the wall */}
          {[82, 116].map((z, s) => (
            <g key={z}>
              <Box x={wall} y={back} z={z} w={23} d={front - back - THICK - 2} h={4} tone={QUAY} />
              {[14, 38, 62].map((y, k) => (
                <Coin key={y} x={wall + 12} y={back + y} z={z + 4} r={10} h={5} n={[[4, 2, 3], [2, 3, 1]][s][k]} kind="usd" />
              ))}
            </g>
          ))}
          {/* And the big stacks on the floor */}
          {(
            [
              [52, 22, 5, 'usd'],
              [84, 18, 7, 'usdc'],
              [48, 48, 4, 'usdt'],
              [80, 46, 5, 'usd'],
              [110, 42, 3, 'usdg'],
              [44, 74, 3, 'usd'],
              [74, 74, 2, 'usdc'],
              [104, 72, 2, 'usd'],
            ] as const
          ).map(([x, y, n, kind]) => (
            <Coin key={`${x}${y}`} x={X + x} y={back + y} z={floor} r={13} h={6.5} n={n} kind={kind} />
          ))}
        </g>
        <circle transform={on.left(X, front - THICK, lid)} cx={cx} cy={cy} r={r} fill="none" {...line} strokeWidth="1.3" />
      </g>
      <circle transform={on.left(X, front, lid)} cx={cx} cy={cy} r={r} fill="none" {...line} strokeWidth="1.8" />

      {/* The handle, on the outer side of the door: a heavy wheel on a steel shaft, with five round grips */}
      {Array.from({ length: SHAFT + 1 }, (_, k) => <circle key={k} transform={face(hinge - 11 - SHAFT + k)} cx={R} cy={R} r="8.5" fill={INK} stroke={INK} strokeWidth="2.6" />)}
      {Array.from({ length: SHAFT + 1 }, (_, k) => <circle key={k} transform={face(hinge - 11 - SHAFT + k)} cx={R} cy={R} r="8.5" fill={TONE.paper[k % 9 < 2 ? 2 : 1]} />)}
      {Array.from({ length: 2 }, (_, dark) =>
        Array.from({ length: 8 }, (_, k) => (
          <g key={`${dark}${k}`} transform={face(hinge - 19 - SHAFT + k)}>
            <Wheel c={R} fill={dark ? TONE.gold[2] : INK} grow={dark ? 0 : 1.5} />
          </g>
        )),
      )}
      <g transform={face(hinge - 11 - SHAFT)}>
        <Wheel c={R} fill={INK} grow={1.4} />
        <Wheel c={R} fill={TONE.gold[1]} grow={0} />
        {GRIPS.map((a) => <circle key={a} transform={`rotate(${a} ${R} ${R})`} cx={R} cy={R - 41} r="5.6" fill={TONE.gold[0]} />)}
        <circle cx={R} cy={R} r="11" fill={TONE.gold[0]} stroke={INK} strokeWidth="1.5" />
        <circle cx={R} cy={R} r="4.4" fill={INK} />
      </g>
      {/* The bolts slide out of its rim */}
      <g transform={face(hinge - 5)}>
        {Array.from({ length: 10 }, (_, k) => (
          <rect key={k} transform={`rotate(${k * 36 + 18} ${R} ${R})`} x={R - 4} y={R - R - 7.5} width="8" height="13" rx="2.4" fill={TONE.gold[1]} stroke={INK} strokeWidth="1.3" />
        ))}
      </g>
      {disc(hinge - 11, hinge, R, () => TONE.teal[2])}
      <circle transform={face(hinge)} cx={R} cy={R} r={R} fill={TONE.teal[1]} {...line} />
      {/* The plug that fills the opening, and the bars that drive the bolts */}
      {disc(hinge, hinge + 9, r - 5, () => TONE.paper[1])}
      <g transform={face(hinge + 9)}>
        <circle cx={R} cy={R} r={r - 5} fill={WHITE} {...line} />
        <circle cx={R} cy={R} r={r - 11} fill={TONE.teal[0]} {...line} strokeWidth="1.3" />
        {Array.from({ length: 10 }, (_, k) => (
          <g key={k} transform={`rotate(${k * 36 + 18} ${R} ${R})`}>
            <rect x={R - 3.2} y={R - r + 6.5} width="6.4" height="25" rx="2.6" fill={WHITE} stroke={INK} strokeWidth="1.2" />
          </g>
        ))}
        <circle cx={R} cy={R} r="16" fill={TONE.teal[1]} {...line} strokeWidth="1.4" />
        <circle cx={R} cy={R} r="10.5" fill={TONE.gold[1]} {...line} strokeWidth="1.2" />
        {ring(3, 5.4, 1.4, R, R, INK)}
      </g>
      {/* The hinges */}
      {[mid + 24, mid - 32].map((z) => (
        <Drum key={z} x={hinge - 3} y={front + 6} z={z} r={5.4} h={17} />
      ))}
      <RaisedMark x={X + W / 2} y={Y + D / 2} z={lid} s={86} h={11} />
    </>
  );
}

/** The island on Splash: a vault that sits with the wallet. */
function SplashIsland({ id }: { id: string }) {
  return (
    <>
      <Prism plan={round(50, 184, 254, 214, 40)} z={-26} h={16} tone={MORE.deep} />
      <Prism plan={round(56, 190, 242, 202, 36)} z={-10} h={50} tone={QUAY} />
      <text transform={on.left(56, 392, 40)} x="121" y="37" textAnchor="middle" fontSize="33" letterSpacing="3" {...text} fill={WHITE}>
        SPLASH
      </text>
      <Vault id={id} />
      <Coin x={268} y={258} z={40} r={19} h={9} n={5} kind="usdc" />
      <Coin x={268} y={310} z={40} r={19} h={9} n={3} kind="usdt" />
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
        [134, 50, 4],
        [92, 60, 3],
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
      {of === 'splash' ? <SplashIsland id="jln-tm-v" /> : <BulanIsland id="jln-tm-b" />}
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
      <SplashIsland id="jln-tr-v" />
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
