import type { ReactNode } from 'react';

import { at, Box, Coin, Drum, Flat, INK, IsoDefs, Key, line, Mark, MORE, on, Pad, Prism, RaisedMark, rect, round, TONE, WHITE, type Tone } from '@/components/landing/jade/kit';

/*
 * The drawings on the trust page and in the security note, one for each part
 * (Sky, 26 Dec 2026). The same kit, light and ink line as the landing. They
 * are decoration: the words beside them say the same.
 */
const f = (v: number) => v.toFixed(1);
const text = { fill: INK, fontWeight: 900, fontFamily: 'inherit' };
const go = (x: number, y: number, z = 0) => at(x, y, z).map(f).join(' ');
const Move = ({ x, y, z = 0, by = 1, children }: { x: number; y: number; z?: number; by?: number; children: ReactNode }) => <g transform={`translate(${go(x, y, z)}) scale(${by})`}>{children}</g>;
const Art = ({ box, children }: { box: string; children: ReactNode }) => (
  <svg viewBox={box} aria-hidden>
    <IsoDefs />
    {children}
  </svg>
);

/** The plate everything stands on. */
const Base = ({ x, y, w, d, r = 26, rim = TONE.gold }: { x: number; y: number; w: number; d: number; r?: number; rim?: Tone }) => (
  <>
    <Flat plan={round(x + 16, y + 20, w, d, r)} z={-34} fill={INK} opacity={0.2} />
    <Prism plan={round(x, y, w, d, r)} z={-34} h={20} tone={rim} dots={false} />
    <Prism plan={round(x, y, w, d, r)} z={-14} h={14} tone={TONE.paper} dots={false} />
  </>
);
const Shade = ({ x, y, w, d, r = 8 }: { x: number; y: number; w: number; d: number; r?: number }) => <Flat plan={round(x + 9, y + 12, w, d, r)} fill={INK} opacity={0.14} />;
/** Words on a face that looks left, x its middle and z where they stand. */
const Say = ({ x, y, z, size, fill = INK, children }: { x: number; y: number; z: number; size: number; fill?: string; children: string }) => (
  <text transform={on.left(x, y, z)} textAnchor="middle" fontSize={size} letterSpacing={size > 20 ? '-.6' : '.2'} {...text} fill={fill}>
    {children}
  </text>
);
/** A tick in a white circle, on a face. */
const Yes = ({ x, y, r = 9 }: { x: number; y: number; r?: number }) => (
  <>
    <circle cx={x} cy={y} r={r} fill={WHITE} {...line} />
    <path d={`M${f(x - r * 0.45)} ${y}l${f(r * 0.34)} ${f(r * 0.38)} ${f(r * 0.6)} ${f(-r * 0.76)}`} fill="none" stroke="var(--jl-mint-ink)" strokeWidth={f(r * 0.28)} strokeLinecap="round" strokeLinejoin="round" />
  </>
);

const KEY = 'M0-78a20 20 0 0 0-7.500 38.500V0l6 6 6-6V-7h9v-9h-9v-7h7v-9h-7v-7.500A20 20 0 0 0 0-78Zm0 11.500a8 8 0 1 1 0 16 8 8 0 0 1 0-16Z';
/** A key with some thickness, its tip at 0, 0. */
const KeyShape = () => (
  <>
    {[3, 2, 1, 0].map((k) => (
      <path key={k} transform={`translate(${f(k * 1.6)} ${f(-k * 0.9)})`} fillRule="evenodd" d={KEY} fill={k ? TONE.gold[2] : TONE.gold[1]} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
    ))}
    <path d="M-14.500-61A16 16 0 0 1-2-74" fill="none" stroke={WHITE} strokeOpacity=".75" strokeWidth="2.400" strokeLinecap="round" />
  </>
);
/** A key standing in its own block. */
const Holder = ({ x, y, name, w = 74, tone = TONE.peach }: { x: number; y: number; name: string; w?: number; tone?: Tone }) => (
  <>
    <Shade x={x} y={y} w={w} d={58} />
    <Prism plan={round(x, y, w, 58, 7)} h={26} tone={tone} />
    <Say x={x + w / 2} y={y + 58} z={7.500} size={14}>{name}</Say>
    <Move x={x + w / 2} y={y + 29} z={26}><KeyShape /></Move>
  </>
);

/** The same block with nothing in it. */
const NoKey = ({ x, y }: { x: number; y: number }) => (
  <>
    <Shade x={x} y={y} w={84} d={54} />
    <Prism plan={round(x, y, 84, 54, 7)} h={24} tone={MORE.moon} />
    <Say x={x + 42} y={y + 54} z={6.800} size={14.500}>NO KEY</Say>
    <ellipse cx={f(at(x + 42, y + 27, 24)[0])} cy={f(at(x + 42, y + 27, 24)[1])} rx="17" ry="9.500" fill={INK} fillOpacity=".78" />
  </>
);

/** Your wallet: a flat steel door that opens on its pad, our mark only on the roof. */
const Safe = ({ x, y, name }: { x: number; y: number; name?: string }) => {
  const [w, d, h] = [156, 112, 118];
  return (
    <>
      <Shade x={x} y={y} w={w + 6} d={d + 6} r={14} />
      <Prism plan={round(x + 6, y + 6, w - 12, d - 12, 12)} h={9} tone={MORE.ink} />
      <Prism plan={round(x, y, w, d, 14)} z={9} h={h} tone={TONE.teal} />
      <g transform={on.left(x, y + d, h + 9)}>
        <rect x="17" y="8" width="122" height="102" rx="16" fill={INK} />
        <rect x="23" y="14" width="110" height="90" rx="11" fill={MORE.moon[0]} {...line} />
        <rect x="23" y="14" width="110" height="90" rx="11" fill="url(#jl-iso-fall)" opacity=".55" />
        <rect x="31" y="22" width="56" height="74" rx="7" fill={MORE.moon[1]} stroke={INK} strokeOpacity=".45" strokeWidth="1.200" />
        <text x="59" y="66" textAnchor="middle" fontSize="38" {...text} fill={TONE.teal[2]}>$</text>
        <Pad x={95} y={24} />
        {[32, 76].map((v) => <rect key={v} x="14" y={v} width="7" height="16" rx="2.500" fill={MORE.moon[1]} {...line} strokeWidth="1.300" />)}
      </g>
      <g transform={on.right(x + w, y + d, h + 9)}>
        <rect x="18" y="16" width="76" height="86" rx="9" fill="none" stroke={INK} strokeOpacity=".5" strokeWidth="1.400" />
        <path d="M32 36h48M32 46h48M32 56h48" stroke={INK} strokeOpacity=".6" strokeWidth="3.600" strokeLinecap="round" />
      </g>
      <Prism plan={round(x + 8, y + 8, w - 16, d - 16, 11)} z={h + 9} h={5} tone={TONE.teal} dots={false} />
      {name ? (
        <>
          <Box x={x + 14} y={y + 40} z={h + 14} w={w - 28} d={10} h={34} tone={TONE.gold} />
          <Say x={x + w / 2} y={y + 50} z={h + 25} size={16}>{name}</Say>
        </>
      ) : null}
    </>
  );
};

/** Our desk: a screen with our mark, and nothing that opens anything. */
const Desk = ({ x, y }: { x: number; y: number }) => (
  <>
    <Shade x={x} y={y} w={142} d={78} />
    <Box x={x} y={y + 6} w={10} d={58} h={42} tone={MORE.ink} />
    <Box x={x + 126} y={y + 6} w={10} d={58} h={42} tone={MORE.ink} />
    <Prism plan={round(x - 6, y, 148, 72, 8)} z={42} h={9} tone={TONE.peach} dots={false} />
    <Box x={x + 48} y={y + 14} z={51} w={40} d={16} h={5} tone={MORE.ink} />
    <Box x={x + 62} y={y + 18} z={56} w={10} d={6} h={14} tone={MORE.ink} />
    <Prism plan={round(x + 16, y + 16, 104, 10, 4)} z={66} h={72} tone={MORE.ink} />
    <g transform={on.left(x + 16, y + 26, 138)}>
      <rect x="6" y="6" width="92" height="60" rx="5" fill={TONE.teal[1]} {...line} />
      <Mark t="translate(27 11)" s={50} />
    </g>
    <Box x={x + 34} y={y + 42} z={51} w={66} d={20} h={4} tone={TONE.paper} />
  </>
);

/** The trust page's first picture is two pictures with a gap between them: your wallet on your ground, us on ours. */
export const YoursArt = () => (
  <Art box="-259 -128 495 436">
    <Base x={-44} y={-26} w={300} d={286} />
    <Safe x={0} y={0} />
    <Holder x={4} y={166} name="OWNER" />
    <Holder x={106} y={166} name="OWNER" />
    <Coin x={216} y={66} r={20} h={9} n={6} kind="usdc" />
    <Coin x={216} y={118} r={20} h={9} n={3} kind="usdc" />
  </Art>
);
export const OursArt = () => (
  <Art box="-193 -122 395 354">
    <Base x={-60} y={-46} w={256} d={214} rim={TONE.peach} />
    <Desk x={8} y={0} />
    <NoKey x={-8} y={96} />
  </Art>
);

/** The wallet with its owners' keys. */
export const WalletArt = () => (
  <Art box="-209 -161 427 425">
    <Base x={-40} y={-40} w={262} d={246} />
    <Safe x={0} y={-14} />
    <RaisedMark x={78} y={42} z={132} s={84} h={8} />
    <Holder x={-18} y={122} name="OWNER" />
    <Holder x={76} y={122} name="OWNER" />
    <Coin x={190} y={150} r={19} h={8} n={4} kind="usdc" />
  </Art>
);

/** A bill, standing, with what it asks for. */
const Bill = ({ x, y, title, sum }: { x: number; y: number; title: string; sum: string }) => (
  <>
    <Shade x={x} y={y - 6} w={118} d={24} />
    <Box x={x - 6} y={y - 8} w={118} d={26} h={12} tone={TONE.teal} />
    <Box x={x} y={y} z={12} w={106} d={8} h={132} />
    <g transform={on.left(x, y + 8, 144)}>
      <rect width="106" height="27" fill={TONE.peach[1]} {...line} />
      <text x="53" y="19" textAnchor="middle" fontSize="15" {...text}>{title}</text>
      <path d="M14 44h58M14 56h40" stroke={INK} strokeOpacity=".3" strokeWidth="5" strokeLinecap="round" />
      <text x="53" y="94" textAnchor="middle" fontSize="28" letterSpacing="-1" {...text}>{sum}</text>
      <text x="53" y="112" textAnchor="middle" fontSize="14" {...text}>USDC</text>
    </g>
  </>
);
/** Someone writes the payment down: nothing has moved. */
export const PrepareArt = () => (
  <Art box="-134 -169 279 333">
    <Base x={-54} y={-54} w={176} d={160} />
    <Bill x={-20} y={-20} title="INVOICE" sum="5,000" />
    <Box x={0} y={46} w={78} d={34} h={6} tone={TONE.paper} />
    <path d={`M${go(12, 52, 7)}L${go(56, 70, 7)}`} stroke={INK} strokeWidth="8" strokeLinecap="round" />
    <path d={`M${go(12, 52, 7)}L${go(56, 70, 7)}`} stroke={TONE.gold[1]} strokeWidth="4.600" strokeLinecap="round" />
  </Art>
);
/** The owners' buttons. Each one stays down once it is pressed. */
export const ApproveArt = () => (
  <Art box="-134 -118 279 282">
    <Base x={-54} y={-54} w={176} d={160} />
    <Shade x={-30} y={-24} w={126} d={100} r={12} />
    <Prism plan={round(-30, -24, 126, 100, 12)} h={34} tone={TONE.teal} />
    <Box x={-18} y={-16} z={34} w={102} d={12} h={62} tone={MORE.ink} />
    <g transform={on.left(-18, -4, 96)}>
      <rect x="6" y="6" width="90" height="50" rx="5" fill={MORE.moon[0]} {...line} />
      <text x="51" y="25" textAnchor="middle" fontSize="13" {...text}>UP TO</text>
      <text x="51" y="46" textAnchor="middle" fontSize="22" letterSpacing="-.6" {...text}>5,000</text>
    </g>
    <Key id="jp-key-1" x={2} y={42} z={34} r={14} h={8} on className="jp-key" />
    <Key id="jp-key-2" x={62} y={42} z={34} r={14} h={8} on className="jp-key" />
  </Art>
);
/** The same sum at the supplier's door. */
export const PaidArt = () => (
  <Art box="-134 -147 279 311">
    <Base x={-54} y={-54} w={176} d={160} />
    <Shade x={-26} y={-32} w={120} d={76} />
    <Box x={-26} y={-32} w={120} d={70} h={96} tone={TONE.peach} />
    <Box x={-32} y={-38} z={96} w={132} d={82} h={11} />
    <g transform={on.left(-26, 38, 96)}>
      <rect x="10" y="12" width="100" height="24" rx="4" fill={TONE.teal[1]} {...line} />
      <text x="60" y="29.500" textAnchor="middle" fontSize="14.500" {...text} fill={WHITE}>SUPPLIER</text>
      <rect x="14" y="48" width="40" height="48" fill={TONE.gold[1]} {...line} />
      <rect x="64" y="50" width="44" height="28" rx="2" fill="var(--iso-water-1)" {...line} />
    </g>
    <Coin x={16} y={78} r={19} h={8} n={5} kind="usdc" />
    <Coin x={66} y={78} r={19} h={8} n={3} kind="usdc" />
  </Art>
);

/** Slips that owners approved, on our desk: the only thing we can act on. */
export const DeskArt = () => (
  <Art box="-165 -157 351 351">
    <Base x={-66} y={-66} w={224} d={196} rim={TONE.peach} />
    <Desk x={-22} y={-40} />
    <Shade x={-26} y={54} w={92} d={50} />
    <Box x={-26} y={54} w={92} d={50} h={10} tone={TONE.teal} />
    {[0, 1, 2].map((k) => <Box key={k} x={-20 + k * 3} y={60 - k * 2} z={10 + k * 4} w={78} d={38} h={4} />)}
    <g transform={on.top(-14, 56, 22)}>
      <path d="M10 12h40M10 22h26" stroke={INK} strokeOpacity=".34" strokeWidth="4" strokeLinecap="round" />
      <circle cx="62" cy="20" r="10" fill={TONE.gold[1]} {...line} />
      <path d="M57.500 20l3.200 3.600 6-7" fill="none" stroke={INK} strokeWidth="2.600" strokeLinecap="round" strokeLinejoin="round" />
    </g>
    <NoKey x={70} y={52} />
  </Art>
);

/** Two ways out of the wallet: past the owners, or past a rule. */
export const WaysArt = () => {
  const gate = (x: number, y: number, name: string, tone: Tone) => (
    <>
      <Box x={x} y={y} w={10} d={12} h={74} tone={tone} />
      <Box x={x + 82} y={y} w={10} d={12} h={74} tone={tone} />
      <Box x={x - 5} y={y - 2} z={74} w={102} d={16} h={27} tone={tone} />
      <Say x={x + 46} y={y + 14} z={81} size={16}>{name}</Say>
    </>
  );
  return (
    <Art box="-250 -171 492 450">
      <Base x={-64} y={-60} w={292} d={290} />
      <Flat plan={rect(-24, 78, 60, 142)} fill={TONE.peach[0]} stroke />
      <Flat plan={rect(120, 78, 60, 142)} fill={TONE.gold[0]} stroke />
      <Safe x={0} y={-34} />
      <RaisedMark x={78} y={22} z={132} s={84} h={8} />
      <Coin x={6} y={112} r={15} h={7} kind="usdc" />
      <Coin x={150} y={112} r={15} h={7} kind="usdc" />
      {gate(-40, 150, 'OWNERS', TONE.peach)}
      {gate(104, 150, 'RULE', TONE.gold)}
      <Coin x={6} y={196} r={15} h={7} kind="usdc" />
      <Coin x={150} y={196} r={15} h={7} kind="usdc" />
    </Art>
  );
};

/** What one approval allows: this much, until then. */
export const LimitArt = () => (
  <Art box="-162 -179 341 370">
    <Base x={-66} y={-60} w={222} d={186} />
    <Shade x={-34} y={-20} w={150} d={28} />
    <Box x={-34} y={-20} w={150} d={30} h={14} tone={TONE.teal} />
    <Box x={-26} y={-10} z={14} w={134} d={10} h={142} />
    <g transform={on.left(-26, 0, 156)}>
      <rect width="134" height="30" fill={TONE.peach[1]} {...line} />
      <text x="67" y="21" textAnchor="middle" fontSize="16" {...text}>APPROVED</text>
      <text x="67" y="56" textAnchor="middle" fontSize="15" {...text}>UP TO</text>
      <text x="67" y="88" textAnchor="middle" fontSize="33" letterSpacing="-1.200" {...text}>5,000</text>
      <path d="M12 102h110" stroke={INK} strokeOpacity=".4" strokeWidth="2" strokeDasharray="6 5" />
      <text x="67" y="127" textAnchor="middle" fontSize="17" {...text}>UNTIL 16:00</text>
    </g>
    <Drum x={60} y={78} r={34} h={14} tone={TONE.gold} />
    <g transform={on.top(60, 78, 14)}>
      <circle r="28" fill={WHITE} {...line} />
      {[0, 90, 180, 270].map((a) => <path key={a} transform={`rotate(${a})`} d="M0-26v6" stroke={INK} strokeWidth="3" strokeLinecap="round" />)}
      <path d="M0 0 15 9M0 0V-18" stroke={INK} strokeWidth="4" strokeLinecap="round" />
      <circle r="3.600" fill={INK} />
    </g>
  </Art>
);

/** Small payments pass under your limit; what adds up above it waits for another owner. */
export const SecondArt = () => (
  <Art box="-174 -138 386 338">
    <Base x={-76} y={-82} w={248} d={212} />
    <Coin x={-30} y={-34} r={24} h={10} n={3} kind="usdc" />
    <Coin x={38} y={-34} r={24} h={10} n={4} kind="usdc" />
    <Coin x={110} y={-34} r={24} h={10} n={15} kind="usdc" />
    <Box x={-64} y={30} w={9} d={9} h={112} tone={MORE.ink} />
    <Box x={148} y={30} w={9} d={9} h={112} tone={MORE.ink} />
    <Box x={-68} y={34} z={86} w={229} d={7} h={25} tone={TONE.peach} />
    <Say x={0} y={41} z={92} size={17.500}>YOUR LIMIT</Say>
    <Shade x={64} y={70} w={86} d={44} />
    <Prism plan={round(64, 70, 86, 44, 9)} h={22} tone={TONE.teal} />
    <Key id="jp-key-3" x={107} y={92} z={22} r={13} h={9} on className="jp-key" />
  </Art>
);

/** One owner pulls it, and our road shuts. Their wallet stays open to them. */
export const FreezeArt = () => (
  <Art box="-228 -134 455 379">
    <Base x={-76} y={-72} w={276} d={264} />
    <Flat plan={rect(74, -72, 78, 264)} fill={MORE.ink[1]} stroke />
    <path d={`M${go(113, -58)}L${go(113, 180)}`} stroke={WHITE} strokeWidth="4" strokeDasharray="18 14" />
    {/* The switch */}
    <Shade x={-46} y={-40} w={92} d={80} r={12} />
    <Prism plan={round(-46, -40, 92, 80, 12)} h={58} tone={TONE.teal} />
    <g transform={on.left(-46, 40, 58)}>
      <rect x="10" y="14" width="72" height="28" rx="6" fill={MORE.moon[0]} {...line} />
      <text x="46" y="34" textAnchor="middle" fontSize="15.500" {...text}>FREEZE</text>
    </g>
    <Flat plan={round(-14, -26, 28, 52, 9)} z={58} fill={INK} />
    <path d={`M${go(0, 10, 60)}L${go(0, 30, 122)}`} stroke={INK} strokeWidth="15" strokeLinecap="round" />
    <path d={`M${go(0, 10, 60)}L${go(0, 30, 122)}`} stroke={MORE.moon[1]} strokeWidth="9" strokeLinecap="round" />
    <circle cx={f(at(0, 31, 127)[0])} cy={f(at(0, 31, 127)[1])} r="17" fill={TONE.peach[1]} {...line} strokeWidth="2" />
    <path d={`M${f(at(0, 31, 127)[0] - 9)} ${f(at(0, 31, 127)[1] - 4)}a10 10 0 0 1 8-7`} fill="none" stroke={WHITE} strokeWidth="3" strokeLinecap="round" />
    {/* The bar across our road */}
    <Drum x={62} y={96} r={12} h={62} tone={TONE.gold} />
    {[0, 1, 2, 3, 4, 5].map((k) => <Box key={k} x={64 + k * 18} y={92} z={42} w={18} d={9} h={14} tone={k % 2 ? TONE.paper : TONE.peach} />)}
    <Drum x={176} y={96} r={7} h={40} tone={TONE.gold} />
  </Art>
);

/** What we look at before a business may pay: three files, each with its tick. */
export const CheckArt = () => (
  <Art box="-197 -221 415 435">
    <Base x={-86} y={-80} w={268} d={226} />
    {([['COMPANY', -46, -42, 172, TONE.teal, WHITE], ['OWNERS', -28, -6, 128, TONE.peach, INK], ['FUNDS', -10, 30, 84, TONE.gold, INK]] as const).map(([name, x, y, h, tone, ink]) => (
      <g key={name}>
        <Shade x={x} y={y - 4} w={134} d={22} />
        <Box x={x} y={y} w={140} d={16} h={h} tone={tone} />
        <Box x={x + 88} y={y + 3} z={h} w={42} d={10} h={11} tone={tone} />
        <g transform={on.left(x, y + 16, h)}>
          <text x="11" y="27" fontSize="16.500" letterSpacing="-.3" {...text} fill={ink}>{name}</text>
          <path d="M12 46h64M12 60h44" stroke={ink} strokeOpacity=".42" strokeWidth="5" strokeLinecap="round" />
          <Yes x={121} y={21} r={12} />
        </g>
      </g>
    ))}
    <Drum x={6} y={108} r={22} h={12} tone={MORE.ink} />
    <Drum x={6} y={108} z={12} r={9} h={26} tone={TONE.peach} />
    <Drum x={6} y={108} z={38} r={14} h={12} tone={TONE.peach} />
  </Art>
);

/** The receipt anyone can check, and the papers behind it, shut. */
export const ReceiptArt = () => {
  const [w, h] = [128, 186];
  const teeth = 'l-8 9-8-9'.repeat(8);
  return (
    <Art box="-216 -245 440 473">
      <Base x={-94} y={-72} w={290} d={232} />
      <Shade x={-60} y={-34} w={w + 14} d={26} />
      <Box x={-66} y={-36} w={w + 12} d={30} h={14} tone={TONE.teal} />
      <g transform={on.left(-60, -12, h + 14)}>
        <path d={`M7-4H${w + 7}V${h - 4}H7Z`} fill={TONE.paper[2]} {...line} />
        <path d={`M0 0H${w}V${h - 9}${teeth}Z`} fill={WHITE} {...line} strokeWidth="1.800" />
        <path d={`M0 0H${w}V32H0Z`} fill={TONE.peach[1]} {...line} />
        <text x={w / 2} y="22" textAnchor="middle" fontSize="16" {...text}>RECEIPT</text>
        <text x={w / 2} y="66" textAnchor="middle" fontSize="25" letterSpacing="-1" {...text}>5,000.00</text>
        {[86, 108, 130].map((y, k) => (
          <g key={y}>
            <path d={`M14 ${y}h${[52, 40, 60][k]}`} stroke={INK} strokeOpacity=".32" strokeWidth="6" strokeLinecap="round" />
            <Yes x={108} y={y} r={8.500} />
          </g>
        ))}
        <path d="M14 152h100" stroke={INK} strokeOpacity=".5" strokeWidth="2" strokeDasharray="6 5" />
      </g>
      {/* The papers, sealed */}
      <Shade x={52} y={40} w={118} d={84} />
      <Prism plan={round(52, 40, 118, 84, 6)} h={18} tone={TONE.gold} dots={false} />
      <g transform={on.top(52, 40, 18)}>
        <path d="M4 4 59 50 114 4" fill="none" {...line} strokeWidth="2" />
        <path d="M4 80 44 40M114 80 74 40" fill="none" stroke={INK} strokeOpacity=".4" strokeWidth="1.600" />
        <circle cx="59" cy="50" r="17" fill={TONE.peach[2]} {...line} strokeWidth="2" />
        <rect x="51" y="48" width="16" height="12" rx="2.500" fill={INK} />
        <path d="M54 48v-4a5 5 0 0 1 10 0v4" fill="none" stroke={INK} strokeWidth="2.800" />
      </g>
    </Art>
  );
};

/** A cabinet with two locks. One key opens nothing. */
export const TwoKeysArt = () => (
  <Art box="-216 -186 438 414">
    <Base x={-84} y={-78} w={272} d={248} />
    <Shade x={-30} y={-48} w={158} d={104} r={10} />
    <Prism plan={round(-30, -48, 158, 104, 10)} h={144} tone={TONE.teal} />
    <g transform={on.left(-30, 56, 144)}>
      <rect x="10" y="10" width="138" height="124" rx="9" fill={MORE.moon[0]} {...line} strokeWidth="1.800" />
      <rect x="10" y="10" width="138" height="124" rx="9" fill="url(#jl-iso-fall)" opacity=".5" />
      <rect x="24" y="22" width="110" height="30" rx="5" fill={INK} />
      <text x="79" y="43" textAnchor="middle" fontSize="14" {...text} fill={WHITE}>SEALED FILES</text>
      {[45, 113].map((x) => (
        <g key={x}>
          <circle cx={x} cy="88" r="20" fill={MORE.moon[1]} {...line} />
          <circle cx={x} cy="83" r="6.500" fill={INK} />
          <path d={`M${x} 84v16`} stroke={INK} strokeWidth="6" strokeLinecap="round" />
        </g>
      ))}
    </g>
    <Holder x={-54} y={96} name="PERSON 1" w={94} />
    <Holder x={64} y={96} name="PERSON 2" w={94} tone={TONE.gold} />
  </Art>
);

const Cone = ({ x, y }: { x: number; y: number }) => (
  <>
    <Prism plan={round(x - 20, y - 20, 40, 40, 6)} h={6} tone={MORE.ink} dots={false} />
    {[[14, 0, TONE.peach], [11, 14, TONE.paper], [8, 28, TONE.peach], [5, 40, TONE.paper]].map(([r, z, tone]) => <Drum key={z as number} x={x} y={y} z={6 + (z as number)} r={r as number} h={14} tone={tone as Tone} />)}
  </>
);
/** Still being built: a sign, two cones, and blocks that wait for their place. */
export const SiteArt = () => (
  <Art box="-191 -169 407 381">
    <Base x={-84} y={-76} w={266} d={218} />
    <Box x={-40} y={-52} w={12} d={12} h={118} tone={MORE.ink} />
    <Box x={106} y={-52} w={12} d={12} h={118} tone={MORE.ink} />
    <Box x={-54} y={-44} z={50} w={186} d={10} h={62} tone={TONE.gold} />
    <g transform={on.left(-54, -34, 112)}>
      <text x="93" y="28" textAnchor="middle" fontSize="21" letterSpacing="-.4" {...text}>NOT FINISHED</text>
      {Array.from({ length: 9 }, (_, k) => <path key={k} d={`M${6 + k * 20} 58l12-18h8l-12 18Z`} fill={INK} />)}
    </g>
    <Box x={70} y={20} w={76} d={44} h={26} tone={TONE.peach} />
    <Box x={82} y={26} z={26} w={50} d={34} h={22} tone={TONE.teal} />
    <Cone x={-46} y={44} />
    <Cone x={18} y={96} />
  </Art>
);

/** Every owner hears of it a day before it can happen. */
export const NoticeArt = () => (
  <Art box="-174 -185 370 385">
    <Base x={-76} y={-66} w={246} d={196} />
    <Shade x={-44} y={-30} w={174} d={22} />
    <Box x={-36} y={-24} w={11} d={11} h={150} tone={MORE.ink} />
    <Box x={110} y={-24} w={11} d={11} h={150} tone={MORE.ink} />
    <Box x={-48} y={-16} z={52} w={182} d={10} h={92} tone={TONE.paper} />
    <g transform={on.left(-48, -6, 144)}>
      <rect width="182" height="28" fill={TONE.peach[1]} {...line} />
      <text x="91" y="20" textAnchor="middle" fontSize="16" {...text}>NOTICE</text>
      <text x="91" y="62" textAnchor="middle" fontSize="30" letterSpacing="-1" {...text}>24 HOURS</text>
      <text x="91" y="81" textAnchor="middle" fontSize="13" {...text}>BEFORE IT CHANGES</text>
    </g>
    {[0, 1, 2].map((k) => (
      <g key={k}>
        <Shade x={-50 + k * 66} y={64} w={52} d={36} r={4} />
        <Box x={-50 + k * 66} y={64} w={52} d={36} h={7} tone={TONE.gold} />
        <path transform={on.top(-50 + k * 66, 64, 7)} d="M2 2 26 21 50 2" fill="none" {...line} strokeWidth="1.800" />
      </g>
    ))}
  </Art>
);

/** Enough keys, and one kept somewhere else. */
export const SpareArt = () => (
  <Art box="-198 -124 408 338">
    <Base x={-84} y={-74} w={262} d={224} />
    <Holder x={-50} y={-40} name="OWNER" />
    <Holder x={42} y={-40} name="OWNER" />
    <Holder x={-50} y={56} name="OWNER" />
    <Holder x={42} y={56} name="SPARE" tone={TONE.gold} />
  </Art>
);

/** A letterbox, with a letter on its way in. */
export const PostArt = () => (
  <Art box="-134 -179 273 334">
    <Base x={-60} y={-60} w={170} d={160} rim={TONE.gold} />
    <Shade x={-28} y={-28} w={106} d={78} r={12} />
    <Prism plan={round(-20, -22, 90, 66, 10)} h={14} tone={MORE.ink} />
    <Prism plan={round(-28, -28, 106, 78, 12)} z={14} h={116} tone={TONE.teal} />
    <Prism plan={round(-34, -34, 118, 90, 14)} z={130} h={14} tone={TONE.teal} dots={false} />
    <g transform={on.left(-28, 50, 130)}>
      <rect x="16" y="16" width="74" height="13" rx="5" fill={INK} />
      <rect x="18" y="62" width="70" height="38" rx="6" fill={MORE.moon[0]} {...line} />
      <text x="53" y="79" textAnchor="middle" fontSize="12.500" {...text}>TELL US</text>
      <path d="M34 90h38" stroke={INK} strokeOpacity=".4" strokeWidth="3.600" strokeLinecap="round" />
    </g>
    <Box x={-2} y={50} z={108} w={54} d={34} h={4} />
    <path transform={on.top(-2, 50, 112)} d="M2 32 27 13 52 32" fill="none" {...line} strokeWidth="1.800" />
  </Art>
);

/** What the privacy policy is about: your file, shut. */
export const FileArt = () => (
  <Art box="-141 -160 298 335">
    <Base x={-54} y={-54} w={190} d={168} rim={TONE.peach} />
    <Shade x={-18} y={-26} w={128} d={26} />
    <Box x={-24} y={-26} w={136} d={30} h={12} tone={TONE.teal} />
    <Box x={-16} y={-18} z={12} w={120} d={14} h={126} tone={TONE.gold} />
    <Box x={52} y={-15} z={138} w={44} d={8} h={12} tone={TONE.gold} />
    <g transform={on.left(-16, -4, 138)}>
      <rect x="10" y="12" width="100" height="30" rx="5" fill={MORE.moon[0]} {...line} />
      <text x="60" y="32.500" textAnchor="middle" fontSize="15" {...text}>YOUR FILE</text>
      <path d="M44 78v-9a16 16 0 0 1 32 0v9" fill="none" stroke={INK} strokeWidth="8" />
      <rect x="35" y="76" width="50" height="38" rx="7" fill={TONE.teal[1]} {...line} strokeWidth="2" />
      <circle cx="60" cy="91" r="5" fill={WHITE} />
      <path d="M60 92v10" stroke={WHITE} strokeWidth="5" strokeLinecap="round" />
    </g>
    <Shade x={8} y={48} w={78} d={40} r={5} />
    {[0, 1].map((k) => <Box key={k} x={8 + k * 4} y={48 - k * 3} z={k * 5} w={78} d={40} h={5} />)}
    <g transform={on.top(12, 45, 10)}>
      <path d="M10 12h46M10 22h30" stroke={INK} strokeOpacity=".34" strokeWidth="4.600" strokeLinecap="round" />
    </g>
  </Art>
);

/** What the terms are: two sides, one sheet, signed. */
export const TermsArt = () => (
  <Art box="-141 -180 298 355">
    <Base x={-54} y={-54} w={190} d={168} />
    <Shade x={-18} y={-26} w={128} d={24} />
    <Box x={-24} y={-26} w={136} d={28} h={12} tone={TONE.teal} />
    <Box x={-16} y={-18} z={12} w={120} d={9} h={146} />
    <g transform={on.left(-16, -9, 158)}>
      <rect width="120" height="29" fill={TONE.peach[1]} {...line} />
      <text x="60" y="20.500" textAnchor="middle" fontSize="16" {...text}>TERMS</text>
      <path d="M14 46h88M14 59h74M14 72h84M14 85h52" stroke={INK} strokeOpacity=".3" strokeWidth="5.400" strokeLinecap="round" />
      <path d="M14 128h40M66 128h40" stroke={INK} strokeWidth="2.200" strokeLinecap="round" />
      <path d="M17 122c5-14 9-14 8-4s6 3 9-3 5 5 12 1M69 121c8-12 12-9 9-1s7 1 9-5 4 9 13 2" fill="none" stroke={TONE.teal[1]} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </g>
    <path d={`M${go(4, 66, 7)}L${go(84, 66, 7)}`} stroke={INK} strokeWidth="15" strokeLinecap="round" />
    <path d={`M${go(4, 66, 7)}L${go(70, 66, 7)}`} stroke={TONE.gold[1]} strokeWidth="11" strokeLinecap="round" />
    <path d={`M${go(70, 66, 7)}L${go(84, 66, 7)}`} stroke={MORE.moon[0]} strokeWidth="9" strokeLinecap="round" />
    <path d={`M${go(8, 64, 9)}L${go(64, 64, 9)}`} stroke={WHITE} strokeOpacity=".7" strokeWidth="2.400" strokeLinecap="round" />
  </Art>
);

/** USDT goes in on one side, and USDC comes out on the other. */
export const SwapArt = () => (
  <Art box="-216 -147 426 349">
    <Base x={-140} y={-62} w={330} d={176} />
    <Flat plan={round(-122, 4, 294, 52, 10)} fill={MORE.ink[1]} stroke />
    <path d={`M${go(-110, 30)}L${go(160, 30)}`} stroke={WHITE} strokeOpacity=".8" strokeWidth="3" strokeDasharray="12 10" />
    <Coin x={-92} y={30} r={22} h={10} n={4} kind="usdt" />
    <Shade x={-26} y={-26} w={104} d={112} r={12} />
    <Prism plan={round(-26, -26, 104, 112, 12)} h={104} tone={TONE.teal} />
    <g transform={on.left(-26, 86, 104)}>
      <rect x="10" y="14" width="84" height="26" rx="5" fill={MORE.moon[0]} {...line} />
      <text x="52" y="32" textAnchor="middle" fontSize="14" {...text}>SWAP</text>
    </g>
    <g transform={on.right(78, 86, 104)}>
      <path d="M28 104V56a28 28 0 0 1 56 0v48Z" fill={INK} />
    </g>
    <RaisedMark x={26} y={30} z={104} s={66} h={7} />
    <Coin x={124} y={30} r={22} h={10} n={4} kind="usdc" />
  </Art>
);
