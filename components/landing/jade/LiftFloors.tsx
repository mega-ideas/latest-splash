import { memo, type ReactNode } from 'react';

import { at, Box, brand, Coin, Disc, Drum, Flat, INK, line, Mark, MORE, on, OnTop, Prism, RaisedMark, rect, round, TONE, up, WHITE, type CoinKind, type Tone } from './kit';
import { LIFT, SPOT } from './LiftForklift';
import { Roman } from './LiftPillars';
import { Keeper } from './People';

const L = (n: string) => `/jade/landing/${n}`;
const f = (v: number) => v.toFixed(1);
const text = { fill: INK, fontWeight: 800, fontFamily: 'inherit' };

/** Every floor is this big. The lift stops at the front left side, DOOR along from the corner. */
export const [W, D, DOOR] = [430, 300, 180];
/** From one floor to the next, and how high that leaves the pillars. */
export const PITCH = 548;
const SLAB = 22;
const STOREY = PITCH - SLAB;

type P2 = [number, number];
type Way = P2[];
const walk = (p: Way, z: number) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${at(x, y, z).map(f).join(' ')}`).join('');
const poly = (p: [number, number][]) => p.map(([a, b]) => `${f(a)},${f(b)}`).join(' ');

/** A belt from the lift to where the money goes. It may split in two: the sides are drawn first, so the pieces join on top. */
function Belt({ ways }: { ways: Way[] }) {
  const [half, h] = [19, 10];
  const legs = ways.flatMap((way) => way.slice(1).map((b, i) => {
    const a = way[i];
    const [x0, x1] = [Math.min(a[0], b[0]) - half, Math.max(a[0], b[0]) + half];
    const [y0, y1] = [Math.min(a[1], b[1]) - half, Math.min(D + 2, Math.max(a[1], b[1]) + half)];
    return { x0, x1, y0, y1 };
  }));
  const top = (l: (typeof legs)[number], k: number) => rect(l.x0 + k, l.y0 + k, l.x1 - l.x0 - 2 * k, l.y1 - l.y0 - 2 * k);
  return (
    <>
      {legs.map((l, i) => (
        <g key={i}>
          <polygon points={poly([at(l.x0, l.y1, h), at(l.x1, l.y1, h), at(l.x1, l.y1), at(l.x0, l.y1)])} fill={MORE.deep[1]} {...line} />
          <polygon points={poly([at(l.x1, l.y1, h), at(l.x1, l.y0, h), at(l.x1, l.y0), at(l.x1, l.y1)])} fill={MORE.deep[2]} {...line} />
        </g>
      ))}
      {legs.map((l, i) => <Flat key={i} plan={top(l, 0)} z={h} fill={MORE.deep[0]} stroke />)}
      {legs.map((l, i) => <Flat key={i} plan={top(l, 0.9)} z={h} fill={MORE.deep[0]} />)}
    </>
  );
}
/** Coins on the belt, one after the other. `hop` is where they end. */
function Riders({ way, kinds, back, hop = '', secs = 4.8, late = 0 }: { way: Way; kinds: CoinKind[]; back?: boolean; hop?: string; secs?: number; late?: number }) {
  const all: Way = [[DOOR, D + 34], ...way.slice(1)];
  const d = walk(back ? [...all].reverse() : all, 10) + hop;
  return kinds.map((kind, k) => {
    const begin = `${f(-(secs * (k + late)) / kinds.length)}s`;
    return (
      <g key={k} opacity="0">
        <Coin x={0} y={0} r={17} h={8} kind={kind} />
        <animateMotion dur={`${secs}s`} begin={begin} repeatCount="indefinite" path={d} />
        <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;.08;.93;1" dur={`${secs}s`} begin={begin} repeatCount="indefinite" />
      </g>
    );
  });
}

/** A pair of Roman pillars, one at each side of the building. They hold the floor above. */
const Pair = () => (
  <>
    {([[W - 26, 26], [26, D - 26]] as const).map(([x, y]) => (
      <g key={x}>
        <Flat plan={round(x - 26, y - 22, 66, 62, 12)} fill={INK} opacity={0.14} />
        <Roman x={x} y={y} h={STOREY} />
      </g>
    ))}
  </>
);
/** The way out of the lift: a gold frame at the edge of the floor. */
function Gate() {
  return (
    <>
      <Box x={DOOR - 38} y={D - 9} w={9} d={9} h={104} tone={TONE.gold} />
      <Box x={DOOR + 29} y={D - 9} w={9} d={9} h={104} tone={TONE.gold} />
      <Box x={DOOR - 42} y={D - 11} z={104} w={84} d={13} h={13} tone={TONE.gold} />
    </>
  );
}

/** A floor: the slab with a teal edge, two walls at the back so it reads as a room, and what holds up the floor above. */
function Floor({ wall, children }: { wall?: Tone; children: ReactNode }) {
  return (
    <>
      <Prism plan={round(0, 0, W, D, 12)} z={-SLAB} h={9} tone={TONE.teal} />
      <Prism plan={round(-4, -4, W + 8, D + 8, 14)} z={-SLAB + 9} h={SLAB - 9} tone={TONE.paper} />
      <Flat plan={round(9, 9, W - 18, D - 18, 8)} fill="var(--iso-pale-1)" stroke />
      {wall ? (
        <>
          <Box x={-9} y={-9} z={-6} w={9} d={D - 34} h={124} tone={wall} />
          <Box x={-9} y={-9} z={-6} w={W - 34} d={9} h={124} tone={wall} />
          <Box x={-11} y={-11} z={118} w={13} d={D - 30} h={7} />
          <Box x={-11} y={-11} z={118} w={W - 30} d={13} h={7} />
        </>
      ) : (
        <>
          <Box x={-4} y={-4} w={9} d={D + 2} h={16} />
          <Box x={-4} y={-4} w={W + 6} d={9} h={16} />
        </>
      )}
      {wall ? <Pair /> : null}
      {children}
    </>
  );
}

const CHAINS: { tone: Tone; href: string }[] = [
  { tone: brand('sui'), href: L('logo-sui.webp') },
  { tone: brand('sol'), href: L('img-logo-solana.webp') },
  { tone: brand('tron'), href: L('coin-tron.webp') },
  { tone: brand('eth'), href: L('coin-eth.webp') },
  { tone: brand('arb'), href: L('logo-arbitrum.webp') },
  { tone: brand('base'), href: L('logo-base.webp') },
  { tone: ['var(--iso-white)', 'var(--ck-usdg-2)', 'var(--ck-usdg-3)'], href: L('img-logo-usdg.webp') },
];
/** Where the money goes on each floor, from the lift. The roof's runs the other way. */
const [SHOP, ONE, TWO] = [276, 116, 290];
const toBank = (x: number): Way => [[DOOR, D + 2], [DOOR, 212], [x, 212], [x, 168]];
const WAYS: Record<'roof' | 'business' | 'wallet' | 'banks', Way[]> = {
  roof: [[[DOOR, D + 2], [DOOR, 232], [398, 232]]],
  business: [[[DOOR, D + 2], [DOOR, 222], [SHOP, 222], [SHOP, 176]]],
  wallet: [[[DOOR, D + 2], [DOOR, 226], [350, 226]]],
  banks: [toBank(ONE), toBank(TWO)],
};
/** The roof: seven networks, four at the back and three in front of them, and the belt that brings their coins to the lift. */
export const Roof = memo(function Roof() {
  return (
    <Floor>
      {CHAINS.map(({ tone, href }, k) => {
        const [x, y] = k < 4 ? [36 + k * 94, 18] : [130 + (k - 4) * 94, 116];
        return (
          <g key={href}>
            <Flat plan={rect(x + 28, y + 76, 22, k ? 24 : 122)} fill="var(--iso-water-2)" stroke />
            <Flat plan={round(x + 8, y + 8, 80, 80, 18)} fill={INK} opacity={0.13} />
            <Prism plan={round(x, y, 78, 78, 17)} h={27} tone={tone} dots={false} />
            <OnTop href={href} x={x} y={y} z={27} s={78} k={0.74} />
          </g>
        );
      })}
      <Belt ways={WAYS.roof} />
    </Floor>
  );
});

/** Clipped leaves: a ball, lit from the left. */
const Leaves = ({ x, y, z, r }: { x: number; y: number; z: number; r: number }) => {
  const [a, b] = at(x, y, z);
  return (
    <g transform={`translate(${f(a)} ${f(b)})`}>
      <circle r={r} fill={TONE.teal[1]} />
      <circle cx={f(-r * 0.2)} cy={f(-r * 0.24)} r={f(r * 0.76)} fill={TONE.teal[0]} />
      <circle cx={f(-r * 0.34)} cy={f(-r * 0.42)} r={f(r * 0.36)} fill={MORE.grass[0]} />
      <circle r={r} fill="none" {...line} />
    </g>
  );
};
/** A plant in a pot. */
const Bush = ({ x, y }: { x: number; y: number }) => (
  <>
    <Drum x={x} y={y} r={9} h={13} tone={TONE.gold} />
    <Leaves x={x} y={y} z={24} r={14} />
  </>
);
/** Two panes and a sill. */
const Window = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => (
  <>
    <rect x={x} y={y} width={w} height={h} rx="2.500" fill={WHITE} {...line} />
    <rect x={x + 4} y={y + 4} width={w - 8} height={h - 8} rx="1" fill="var(--iso-water-1)" {...line} strokeWidth="1.1" />
    <path d={`M${x + 7} ${y + h - 9}l${f(h * 0.42)} ${f(-h * 0.5)}`} stroke={WHITE} strokeWidth="4" strokeOpacity=".8" strokeLinecap="round" />
    <path d={`M${x + w / 2} ${y + 4}v${h - 8}`} stroke={INK} strokeWidth="1.6" />
    <rect x={x - 3} y={y + h - 1} width={w + 6} height="5" rx="1.500" fill={WHITE} {...line} strokeWidth="1.2" />
  </>
);

/** Another Splash business: a shop of two storeys with its name on it, the bill it sent, and the money at its door. */
export const Business = memo(function Business({ paid }: { paid: string }) {
  const [x, y, w, d, h] = [190, 24, 172, 122, 176];
  return (
    <Floor wall={TONE.peach}>
      {/* The bill */}
      <Flat plan={rect(32, 104, 112, 40)} fill={INK} opacity={0.12} />
      <Box x={22} y={96} w={112} d={38} h={14} tone={MORE.moon} />
      <Box x={28} y={112} z={14} w={100} d={8} h={122} />
      <g transform={on.left(28, 120, 136)}>
        <rect width="100" height="28" fill={TONE.teal[1]} stroke={INK} strokeWidth="1.5" />
        <text x="50" y="20" fontSize="16" textAnchor="middle" {...text} fill={WHITE}>INVOICE</text>
        <text x="50" y="59" fontSize="30" letterSpacing="-1.200" textAnchor="middle" {...text} fontWeight={900}>{paid}</text>
        <text x="50" y="76" fontSize="14" textAnchor="middle" {...text}>USDC</text>
        <rect x="12" y="86" width="76" height="26" rx="13" fill={TONE.gold[1]} stroke={INK} strokeWidth="1.5" />
        <circle cx="26" cy="99" r="8" fill={INK} />
        <path d="M22.300 99.300l2.800 2.900 4.800-6" fill="none" stroke={WHITE} strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round" />
        <text x="58" y="104.500" fontSize="15.500" textAnchor="middle" {...text} fontWeight={900}>PAID</text>
      </g>
      {/* The shop */}
      <Flat plan={rect(x + 12, y + 18, w + 8, d + 14)} fill={INK} opacity={0.13} />
      <Box x={x} y={y} w={w} d={d} h={h} tone={TONE.paper} />
      <g transform={on.left(x, y + d, h)}>
        {[14, 66, 118].map((u) => <Window key={u} x={u} y={13} w={40} h={40} />)}
        <rect x="6" y="66" width="160" height="28" rx="4" fill={TONE.teal[1]} {...line} />
        <text x="86" y="85.500" fontSize="14.500" letterSpacing="0" textAnchor="middle" {...text} fill={WHITE}>SPLASHZ BUSINESS</text>
        <rect y="168" width={w} height="8" fill={TONE.teal[2]} {...line} />
        <rect x="62" y="108" width="48" height="68" fill={TONE.gold[1]} {...line} />
        <path d="M86 108v68" stroke={INK} strokeWidth="1.500" />
        {[67, 90].map((u) => <rect key={u} x={u} y="126" width="15" height="28" rx="1.500" fill="var(--iso-water-1)" {...line} strokeWidth="1.1" />)}
        {[82, 90].map((u) => <circle key={u} cx={u} cy="160" r="1.900" fill={INK} />)}
        {[10, 120].map((u) => <rect key={u} x={u} y="120" width="42" height="40" rx="2" fill={WHITE} {...line} />)}
        {[14, 124].map((u) => <rect key={u} x={u} y="124" width="34" height="32" rx="1" fill="var(--iso-water-1)" {...line} strokeWidth="1.1" />)}
      </g>
      <g transform={on.right(x + w, y + d, h)}>
        {[14, 68].map((u) => <Window key={u} x={u} y={13} w={40} h={40} />)}
        <Window x={14} y={104} w={94} h={50} />
        <rect y="168" width={d} height="8" fill={TONE.teal[2]} {...line} />
      </g>
      {/* Its striped awning */}
      {Array.from({ length: 10 }, (_, i) => {
        const [a, b] = [x + (i * w) / 10, x + ((i + 1) * w) / 10];
        const fill = i % 2 ? WHITE : TONE.gold[1];
        return (
          <g key={i}>
            <polygon points={poly([at(a, y + d, 80), at(b, y + d, 80), at(b, y + d + 20, 69), at(a, y + d + 20, 69)])} fill={fill} {...line} strokeWidth="1.2" />
            <path transform={on.left(a, y + d + 20, 69)} d={`M0 0h${f(b - a)}v5a${f((b - a) / 2)} 6 0 0 1 ${f(a - b)} 0Z`} fill={fill} {...line} strokeWidth="1.2" />
          </g>
        );
      })}
      <polygon points={poly([at(x + w, y + d, 80), at(x + w, y + d + 20, 69), at(x + w, y + d, 69)])} fill={TONE.gold[2]} {...line} strokeWidth="1.2" />
      {/* Its roof, with our mark */}
      <Box x={x - 6} y={y - 6} z={h} w={w + 12} d={d + 12} h={11} />
      <Flat plan={rect(x + 4, y + 4, w - 8, d - 8)} z={h + 11} fill={TONE.teal[1]} stroke />
      <RaisedMark x={x + w / 2} y={y + d / 2} z={h + 11} s={104} h={12} />
      <Belt ways={WAYS.business} />
    </Floor>
  );
});

/** The wallet is drawn 15% smaller, from the middle of its front edge (Sky, 26 Dec 2026). */
const [FX, FY] = at(218, 164);
const LESS = 0.85;
/** Any wallet: open, a card and coins showing, its name on the leather. */
export const Wallet = memo(function Wallet() {
  return (
    <Floor wall={MORE.sea}>
      <g transform={`translate(${f(FX)} ${f(FY)}) scale(${LESS}) translate(${f(-FX)} ${f(-FY)})`}>
      <Flat plan={round(98, 52, 268, 122, 18)} fill={INK} opacity={0.14} />
      <Prism plan={round(92, 34, 252, 34, 14)} h={152} tone={MORE.deep} />
      <g transform={on.left(92, 68, 152)}><rect x="16" y="9" width="220" height="60" rx="8" fill="none" stroke="var(--iso-gold-1)" strokeOpacity=".6" strokeWidth="2.200" strokeDasharray="9 7" /></g>
      {/* A card, a note, and the coins between the two sides */}
      <Box x={108} y={74} z={50} w={104} d={4} h={134} tone={TONE.peach} />
      <g transform={on.left(108, 78, 184)}>
        <rect y="13" width="104" height="13" fill={INK} />
        <rect x="11" y="35" width="20" height="15" rx="3" fill={TONE.gold[0]} {...line} strokeWidth="1.2" />
      </g>
      <Box x={196} y={80} z={50} w={128} d={4} h={112} tone={MORE.grass} />
      <g transform={on.left(196, 84, 162)}>
        <rect x="6" y="6" width="116" height="60" rx="3" fill="none" stroke={INK} strokeOpacity=".6" strokeWidth="1.300" />
        <circle cx="64" cy="31" r="17" fill={TONE.paper[1]} {...line} strokeWidth="1.2" />
        <text x="64" y="38" fontSize="21" textAnchor="middle" {...text} fontWeight={900}>$</text>
      </g>
      <Box x={104} y={84} w={230} d={14} h={104} tone={MORE.deep} />
      {([[140, 122], [204, 138]] as const).map(([x, z]) => (
        <g key={x} transform={`translate(${at(x, 92, z).map(f).join(' ')})`}><Disc way="left" r={33} t={9} kind="usdc" /></g>
      ))}
      <Prism plan={round(88, 96, 260, 68, 22)} h={114} tone={TONE.teal} />
      <g transform={on.left(88, 164, 114)}>
        <rect x="14" y="9" width="232" height="95" rx="13" fill="none" stroke="var(--iso-gold-1)" strokeOpacity=".8" strokeWidth="2.400" strokeDasharray="9 7" />
        <circle cx="51" cy="57" r="28" fill={WHITE} {...line} />
        {/* Our own mark: any wallet can be paid from here (Sky, 27 Dec 2026) */}
        <Mark t="translate(29.500 35.500)" s={43} fill={TONE.teal[1]} />
        <text x="87" y="52" fontSize="22" letterSpacing="-.3" {...text} fontWeight={900} fill={WHITE}>ANY</text>
        <text x="87" y="77" fontSize="22" letterSpacing="-.3" {...text} fontWeight={900} fill={WHITE}>WALLET</text>
      </g>
      {/* The strap that closes it */}
      <Box x={288} y={96} z={114} w={42} d={72} h={8} tone={TONE.gold} />
      <Prism plan={round(288, 160, 42, 11, 3)} z={48} h={74} tone={TONE.gold} />
      <g transform={on.left(288, 171, 122)}>
        <rect x="5" y="5" width="32" height="64" rx="5" fill="none" stroke={INK} strokeOpacity=".4" strokeWidth="1.300" strokeDasharray="4 3" />
        <circle cx="21" cy="50" r="9.500" fill={WHITE} {...line} />
        <circle cx="21" cy="50" r="4" fill={TONE.gold[2]} {...line} strokeWidth="1.1" />
      </g>
      </g>
      <Belt ways={WAYS.wallet} />
    </Floor>
  );
});

/** A bank: steps, round columns, its city over the door and its own money on the roof. */
export function Bank({ x, y, name, kind, roof }: { x: number; y: number; name: string; kind: CoinKind; roof: Tone }) {
  const [w, d] = [142, 106];
  const col = (cx: number, cy: number) => (
    <g key={`${cx}${cy}`}>
      <Box x={cx - 8} y={cy - 8} z={18} w={16} d={16} h={5} />
      <Drum x={cx} y={cy} z={23} r={6} h={60} tone={TONE.paper} />
      <Box x={cx - 8} y={cy - 8} z={83} w={16} d={16} h={5} />
    </g>
  );
  const eave = 112;
  const [mid, rise] = [x + w / 2, 40];
  return (
    <>
      <Flat plan={rect(x + 8, y + 14, w + 8, d + 10)} fill={INK} opacity={0.13} />
      {[0, 1, 2].map((k) => <Box key={k} x={x + k * 5} y={y + k * 2} z={k * 6} w={w - k * 10} d={d - k * 7} h={6} />)}
      <Box x={x + 20} y={y + 10} z={18} w={w - 40} d={d - 42} h={70} tone={TONE.teal} />
      <g transform={on.left(x + 20, y + d - 32, 88)}>
        <rect x="33" y="12" width="36" height="58" rx="2" fill={TONE.gold[1]} {...line} />
        <path d="M51 12v58" stroke={INK} strokeWidth="1.400" />
      </g>
      {[0, 1].map((k) => col(x + w - 21, y + 18 + k * 27))}
      {[0, 1, 2, 3].map((k) => col(x + 21 + (k * (w - 42)) / 3, y + d - 24))}
      <Box x={x + 7} y={y + 4} z={88} w={w - 14} d={d - 16} h={24} />
      <g transform={on.left(x + 7, y + d - 12, eave)}><text x={(w - 14) / 2} y={name.length > 8 ? 17 : 18} fontSize={name.length > 8 ? 15.500 : 18.500} letterSpacing={name.length > 8 ? -0.2 : 0.3} textAnchor="middle" {...text} fontWeight={900}>{name}</text></g>
      {/* The roof: two slopes and the gable */}
      <polygon points={poly([at(x + 2, y + d - 8, eave), at(mid, y + d - 8, eave + rise), at(mid, y, eave + rise), at(x + 2, y, eave)])} fill={roof[0]} {...line} />
      <polygon points={poly([at(x + w - 2, y + d - 8, eave), at(mid, y + d - 8, eave + rise), at(mid, y, eave + rise), at(x + w - 2, y, eave)])} fill={roof[2]} {...line} />
      <polygon points={poly([at(x + 2, y + d - 8, eave), at(mid, y + d - 8, eave + rise), at(x + w - 2, y + d - 8, eave)])} fill={roof[1]} {...line} />
      <polygon points={poly([at(x + 22, y + d - 8, eave + 5), at(mid, y + d - 8, eave + rise - 7), at(x + w - 22, y + d - 8, eave + 5)])} fill={TONE.paper[0]} {...line} strokeWidth="1.2" />
      <g transform={`translate(${at(mid, y + d - 26, eave + rise + 27).map(f).join(' ')})`}><Disc way="left" r={30} t={10} kind={kind} /></g>
    </>
  );
}
/** Banks: ringgit and rupiah first, and four plots where the next ones go. */
export const Banks = memo(function Banks() {
  return (
    <Floor wall={TONE.gold}>
      <Bank x={ONE - 71} y={26} kind="myr" name="KUALA LUMPUR" roof={MORE.sea} />
      <Bank x={TWO - 71} y={26} kind="idr" name="JAKARTA" roof={TONE.peach} />
      <Belt ways={WAYS.banks} />
      {['PH', 'VN', 'TH', 'SG'].map((c, k) => (
        <g key={c}>
          <Flat plan={rect(232 + k * 45, 247, 38, 36)} fill={TONE.gold[0]} />
          <polygon points={poly(rect(232 + k * 45, 247, 38, 36).map(([x, y]) => at(x, y)))} fill="none" stroke={INK} strokeWidth="1.800" strokeDasharray="5 4" />
          <text transform={on.top(251 + k * 45, 271, 0)} textAnchor="middle" fontSize="18" {...text}>{c}</text>
        </g>
      ))}
    </Floor>
  );
});

const Tree = ({ x, y }: { x: number; y: number }) => (
  <>
    <Flat plan={round(x - 16, y - 12, 44, 40, 18)} fill={INK} opacity={0.16} />
    <Box x={x - 4} y={y - 4} w={8} d={8} h={34} tone={MORE.moon} />
    <Leaves x={x} y={y} z={52} r={29} />
  </>
);
const Lamp = ({ x, y }: { x: number; y: number }) => (
  <>
    <Drum x={x} y={y} r={6} h={6} tone={MORE.ink} />
    <Drum x={x} y={y} z={6} r={2.4} h={88} tone={MORE.ink} />
    <Drum x={x} y={y} z={94} r={8} h={13} tone={TONE.gold} />
    <Drum x={x} y={y} z={107} r={10} h={4} tone={MORE.ink} />
  </>
);

/** What sending the same payment costs in one way: how much, in dollars, and how it is written on its box. */
export type Bill = { cost: number; big: string; name: string; tone: Tone; us?: boolean };
/** The ground's own plan: small enough to stand in the picture whole. What is on it is 20% smaller than it was (Sky, 26 Dec 2026). */
const PLOT: P2[] = [[-10, -60], [640, -60], [640, 416], [70, 416], [-10, 336]];
/** What has to be in the picture on this floor: the whole plot, from the top of the tallest tower to its foot. */
export const ISLAND = { x: -304, y: -150, w: 920, h: 764 };
/** The ground floor: real ground, with a road beside it. What the payment costs stands in the hall, one tower for each way. */
export const Ground = memo(function Ground({ bills }: { bills: Bill[] }) {
  const [x0, s, y0, h] = [134, 66, SPOT.y - 33, SPOT.h];
  const step = (SPOT.x - 33 - x0) / (bills.length - 1);
  const road = 536;
  return (
    <>
      <Prism plan={PLOT} z={-72} h={30} tone={MORE.moon} />
      <Prism plan={PLOT} z={-44} h={30} tone={TONE.gold} />
      <Prism plan={PLOT} z={-15} h={15} tone={MORE.grass} />
      <Flat plan={rect(road, -60, 78, 476)} fill={MORE.ink[1]} stroke />
      <path d={walk([[road + 39, -44], [road + 39, 404]], 0)} stroke={WHITE} strokeWidth="4" strokeDasharray="20 16" fill="none" />
      <Flat plan={rect(road - 26, -60, 26, 476)} fill={TONE.paper[1]} stroke />
      {/* The hall's floor runs on as pavement to the road */}
      <Flat plan={[[-4, -10], [road - 26, -10], [road - 26, 402], [66, 402], [-4, 332]]} fill={TONE.paper[0]} stroke />
      {[1, 2, 3, 4].map((k) => <path key={k} d={walk([[k * 102, -10], [k * 102, 402]], 0)} stroke={INK} strokeOpacity=".1" strokeWidth="1.500" />)}
      {[1, 2, 3].map((k) => <path key={k} d={walk([[-4, -10 + k * 102], [road - 26, -10 + k * 102]], 0)} stroke={INK} strokeOpacity=".1" strokeWidth="1.500" />)}
      {/* The way from the lift to our own tower, painted on the floor: it runs on under the tower */}
      <path d={walk([[LIFT.x + 40, LIFT.y], [SPOT.x, LIFT.y], [SPOT.x, SPOT.y]], 0)} stroke={INK} strokeWidth="33" strokeLinejoin="round" fill="none" />
      <path d={walk([[LIFT.x + 40, LIFT.y], [SPOT.x, LIFT.y], [SPOT.x, SPOT.y]], 0)} stroke={TONE.peach[1]} strokeWidth="30" strokeLinejoin="round" fill="none" />
      <path d={walk([[LIFT.x + 46, LIFT.y], [SPOT.x, LIFT.y], [SPOT.x, SPOT.y + 120]], 0)} className="jlv-lane" />
      <Tree x={150} y={-34} />
      <Tree x={262} y={-34} />
      <Tree x={470} y={-34} />
      <Pair />
      <Lamp x={494} y={20} />
      {bills.map((b, k) => {
        const [x, c] = [x0 + k * step, s / 2];
        const n = b.cost === 0 ? 0 : Math.max(1, Math.round(b.cost / 40));
        return (
          <g key={b.name} data-pile={k === 0 || undefined}>
            <Flat plan={rect(x + 7, y0 + 9, s, s)} fill={INK} opacity={0.13} />
            <Box x={x} y={y0} w={s} d={s} h={h} tone={b.tone} />
            <text transform={on.left(x + c, y0 + s, h)} y="21" textAnchor="middle" fontSize="20" letterSpacing="-.7" {...text} fontWeight={900}>{b.big}</text>
            {Array.from({ length: n }, (_, i) => (
              <g key={i} className="jlv-coin" style={{ animationDelay: `${k * 90 + i * 36}ms` }}>
                <Coin x={x + c} y={y0 + c} z={h + i * 15} r={26} h={b.us ? 6 : 15} kind={b.us ? 'usdc' : 'usd'} />
              </g>
            ))}
            {b.name.split(' ').map((word, i, all) => <text key={word} transform={up(x + c + 5 + (i - (all.length - 1) / 2) * 15, y0 + s + 10, 0)} textAnchor="end" fontSize="14.500" letterSpacing=".2" {...text}>{word}</text>)}
          </g>
        );
      })}
    </>
  );
});

/** Where a coin drops into the wallet. */
const [slotX, slotY] = at(272, 90, 156).map((v, k) => [FX, FY][k] + LESS * (v - [FX, FY][k]));
/** Everything that moves, in a picture of its own, so the building under it is drawn once. */
export function Moves({ step, still }: { step: number; still: boolean }) {
  const riders = [
    <Riders key="roof" way={WAYS.roof[0]} back kinds={['usdt', 'idr', 'usdc', 'usdt', 'usdc']} />,
    <Riders key="business" way={WAYS.business[0]} kinds={['usdc', 'usdc', 'usdc', 'usdc']} />,
    <Riders key="wallet" way={WAYS.wallet[0]} kinds={['usdc', 'usdc', 'usdc', 'usdc']} hop={`Q${f(slotX - 46)} ${f(slotY - 84)} ${f(slotX)} ${f(slotY)}`} />,
    <g key="banks">
      <Riders way={WAYS.banks[0]} kinds={['myr', 'myr']} />
      <Riders way={WAYS.banks[1]} kinds={['idr', 'idr']} late={0.5} />
    </g>,
  ];
  return Object.entries(WAYS).map(([name, ways], k) => (
    <g key={name} className="jlv-floor" data-now={step === k || undefined} transform={`translate(0 ${k * PITCH})`}>
      {ways.map((w, i) => <path key={i} d={walk(name === 'roof' ? [...w].reverse() : w, 10)} className="jlv-belt" />)}
      {step === k && !still ? riders[k] : null}
    </g>
  ));
}
/** What stands in front of the coins: the way out of the lift on every floor but the ground, and who is waiting at the shop. */
export const Fronts = memo(function Fronts() {
  return [0, 1, 2, 3].map((k) => (
    <g key={k} transform={`translate(0 ${k * PITCH})`}>
      {k === 1 ? (
        <>
          <Bush x={216} y={180} />
          <Bush x={352} y={180} />
          <Keeper x={334} y={246} />
        </>
      ) : null}
      <Gate />
    </g>
  ));
});
