import { at, Coin, Disc, Drum, Flat, INK, IsoDefs, line, Mark, MORE, on, Pad, Prism, RaisedMark, rect, round, TONE, up, WHITE } from './kit';

const f = (v: number) => v.toFixed(1);
const text = { fill: INK, fontWeight: 900, fontFamily: 'inherit' };
const go = (x: number, y: number, z: number) => at(x, y, z).map(f).join(' ');

/** An owner's key, standing in its block. */
const Owner = ({ x, y }: { x: number; y: number }) => (
  <>
    <Flat plan={rect(x + 7, y + 8, 70, 62)} fill={INK} opacity={0.14} />
    <Prism plan={round(x, y, 70, 60, 7)} h={26} tone={TONE.peach} />
    <text transform={on.left(x + 35, y + 60, 26)} y="18.500" textAnchor="middle" fontSize="14.500" letterSpacing=".2" {...text}>OWNER</text>
    <g transform={`translate(${at(x + 35, y + 30, 26).map(f).join(' ')})`}>
      {[3, 2, 1, 0].map((k) => (
        <g key={k} transform={`translate(${f(k * 1.6)} ${f(-k * 0.9)})`} fill={k ? TONE.gold[2] : TONE.gold[1]} stroke={INK} strokeWidth="2" strokeLinejoin="round">
          <path fillRule="evenodd" d="M0-78a20 20 0 0 0-7.500 38.500V0l6 6 6-6V-7h9v-9h-9v-7h7v-9h-7v-7.500A20 20 0 0 0 0-78Zm0 11.500a8 8 0 1 1 0 16 8 8 0 0 1 0-16Z" />
        </g>
      ))}
      <path d="M-14.500-61A16 16 0 0 1-2-74" fill="none" stroke={WHITE} strokeOpacity=".75" strokeWidth="2.400" strokeLinecap="round" />
    </g>
  </>
);

/**
 * Why Splash can't hold your money: a vault with a key for each owner, and none
 * for Splash. The door is flat and opens on its pad, as they are made now
 * (Sky, 26 Dec 2026).
 */
export const KeysArt = () => (
  <svg viewBox="-218 -154 434 374" aria-hidden>
    <IsoDefs />
    <Prism plan={round(-46, -26, 262, 226, 24)} z={-14} h={14} tone={MORE.pale} dots={false} />
    <Flat plan={round(12, -2, 158, 118, 14)} fill={INK} opacity={0.15} />
    <Prism plan={round(6, -10, 144, 102, 12)} h={9} tone={MORE.ink} />
    <Prism plan={round(0, -16, 156, 114, 14)} z={9} h={120} tone={TONE.teal} />
    <g transform={on.left(0, 98, 129)}>
      <rect x="17" y="8" width="122" height="104" rx="16" fill={INK} />
      <rect x="19.500" y="10.500" width="117" height="99" rx="14" fill="none" stroke={TONE.gold[0]} strokeWidth="2.200" />
      <rect x="23" y="14" width="110" height="92" rx="11" fill={MORE.moon[0]} {...line} />
      <rect x="23" y="14" width="110" height="92" rx="11" fill="url(#jl-iso-fall)" opacity=".55" />
      <path d="M27 24a7 7 0 0 1 7-7h88" fill="none" stroke={WHITE} strokeWidth="2.200" strokeLinecap="round" />
      <rect x="31" y="22" width="56" height="76" rx="7" fill={MORE.moon[1]} stroke={INK} strokeOpacity=".45" strokeWidth="1.200" />
      <path d="M36 31h46M36 89h46" stroke={INK} strokeOpacity=".22" strokeWidth="1.600" />
      <Mark t="translate(35 36)" s={48} fill={TONE.teal[1]} />
      <Pad x={95} y={22} />
      <rect x="95" y="90" width="30" height="5" rx="2.500" fill={TONE.gold[1]} stroke={INK} strokeWidth="1" />
      {[32, 76].map((y) => <rect key={y} x="14" y={y} width="7" height="16" rx="2.500" fill={MORE.moon[1]} {...line} strokeWidth="1.300" />)}
    </g>
    <g transform={on.right(156, 98, 129)}>
      <rect x="20" y="14" width="74" height="92" rx="9" fill="none" stroke={INK} strokeOpacity=".5" strokeWidth="1.400" />
      <path d="M34 34h46M34 43h46M34 52h46" stroke={INK} strokeOpacity=".6" strokeWidth="3.600" strokeLinecap="round" />
    </g>
    <Prism plan={round(8, -8, 140, 98, 11)} z={129} h={5} tone={TONE.teal} dots={false} />
    <RaisedMark x={78} y={41} z={134} s={84} h={8} />
    <Owner x={-34} y={132} />
    <Owner x={52} y={132} />
    <g transform={on.top(173, 162, 0)}>
      <rect x="-35" y="-30" width="70" height="60" rx="6" fill="none" stroke={INK} strokeWidth="2.200" strokeDasharray="7 6" />
      <text y="-3" textAnchor="middle" fontSize="13" letterSpacing="-.2" {...text}>SPLASHZ</text>
      <text y="14" textAnchor="middle" fontSize="13.500" {...text}>NO KEY</text>
    </g>
  </svg>
);

/** The two coins on the ticket. */
export const TicketCoin = ({ kind }: { kind: 'usdt' | 'usdc' }) => (
  <svg viewBox="-40 -42 88 82" aria-hidden>
    <Disc way="us" r={34} t={9} kind={kind} />
  </svg>
);

/** A circle lying flat at 0, 0, as wide as the kit draws one. */
const ring = (r: number, z: number) => ({ cx: 0, cy: f(-z), rx: f(r * 1.2247), ry: f(r * 0.7071) });
/** Half of that circle, on our side. */
const front = (r: number, z: number) => `M${f(-r * 1.2247)} ${f(-z)}A${f(r * 1.2247)} ${f(r * 0.7071)} 0 0 0 ${f(r * 1.2247)} ${f(-z)}`;

/** Coffee in a kopitiam cup, with our mark in the cream. */
const Kopi = () => {
  const [top, foot, low, high] = [32 * 1.2247, 20 * 1.2247, 12, 62];
  const cup = `M${f(-top)} ${-high}C${f(-top + 1)} ${-high + 27} ${f(-foot - 9)} ${-low - 7} ${f(-foot)} ${-low}A${f(foot)} ${f(foot * 0.577)} 0 0 0 ${f(foot)} ${-low}C${f(foot + 9)} ${-low - 7} ${f(top - 1)} ${-high + 27} ${f(top)} ${-high}Z`;
  const ear = `M${f(top - 5)} ${-high + 13}C${f(top + 25)} ${-high + 3} ${f(top + 21)} ${-high + 40} ${f(foot + 9)} ${-high + 37}`;
  return (
    <>
      <ellipse cx="8" cy="9" rx="72" ry="41" fill={INK} fillOpacity=".2" />
      <Drum x={0} y={0} r={33} h={5} tone={TONE.paper} />
      <Drum x={0} y={0} z={5} r={55} h={4} tone={TONE.paper} />
      <ellipse {...ring(47, 9)} fill="none" stroke={TONE.peach[1]} strokeWidth="3.600" />
      <ellipse {...ring(33, 9)} fill={TONE.paper[1]} stroke={INK} strokeOpacity=".3" strokeWidth="1.200" />
      {/* The spoon */}
      <path d={`M${go(-30, 32, 12)}L${go(34, 33, 12)}`} stroke={INK} strokeWidth="6.500" strokeLinecap="round" />
      <path d={`M${go(-30, 32, 12)}L${go(34, 33, 12)}`} stroke={TONE.gold[1]} strokeWidth="3.600" strokeLinecap="round" />
      <ellipse cx={f(at(38, 33, 12)[0])} cy={f(at(38, 33, 12)[1])} rx="10" ry="6" transform={`rotate(24 ${at(38, 33, 12).map(f).join(' ')})`} fill={TONE.gold[0]} {...line} />
      {[13, 8.6].map((w, k) => <path key={w} d={ear} fill="none" stroke={k ? WHITE : INK} strokeWidth={w} strokeLinecap="round" />)}
      <clipPath id="jld-cup"><path d={cup} /></clipPath>
      <path d={cup} fill={WHITE} />
      <g clipPath="url(#jld-cup)">
        <path d={front(29.5, 47)} fill="none" stroke={TONE.teal[0]} strokeWidth="12" />
        <path d={front(29.5, 47)} fill="none" stroke={TONE.peach[0]} strokeWidth="3" strokeDasharray="6.500 5" />
        <path d={front(25.5, 34)} fill="none" stroke={TONE.teal[0]} strokeWidth="2.400" />
      </g>
      <path d={cup} fill="url(#jl-iso-round)" {...line} strokeWidth="1.800" />
      <ellipse {...ring(32, high)} fill={WHITE} {...line} strokeWidth="1.800" />
      <clipPath id="jld-lip"><ellipse {...ring(28.4, high)} /></clipPath>
      <ellipse {...ring(28.4, high)} fill={TONE.paper[2]} />
      <g clipPath="url(#jld-lip)">
        <ellipse {...ring(28, high - 6)} fill="var(--kopi)" stroke={INK} strokeWidth="1.400" />
        <ellipse {...ring(24.4, high - 6)} fill="none" stroke="var(--crema)" strokeWidth="2.600" />
        <Mark t={up(-14.5, 14.5, high - 6)} s={29} fill="var(--crema)" />
      </g>
      <ellipse {...ring(28.4, high)} fill="none" {...line} strokeWidth="1.400" />
      {[-12, 8].map((x, k) => <path key={x} className="jld-steam" style={{ animationDelay: `${-k * 1.7}s` }} d={`M${x} ${-high - 12}c-9-9 8-15 0-26s7-15 1-25`} />)}
    </>
  );
};

/** A notebook, and a pen lying across it. */
const Book = () => {
  const [w, d, z] = [156, 116, 20];
  /** Along the pen, from its point. */
  const [px, py, pz] = [70, 100, z + 7];
  const pen = (t: number, k = 0) => { const [a, b] = at(px, py - t, pz); return `${f(a - k * 0.5)} ${f(b - k * 0.866)}`; };
  const part = (a: number, b: number, wide: number, stroke: string, k = 0, opacity?: number) => <path d={`M${pen(a, k)}L${pen(b, k)}`} stroke={stroke} strokeWidth={wide} strokeOpacity={opacity} />;
  return (
    <>
      <Flat plan={round(-6, 10, w + 6, d + 6, 9)} fill={INK} opacity={0.2} />
      <Prism plan={round(0, 0, w, d, 8)} h={4} tone={TONE.peach} dots={false} />
      <Prism plan={round(3, 2, w - 7, d - 6, 5)} z={4} h={12} tone={TONE.paper} dots={false} />
      {[7.5, 10.5, 13.2].map((k) => <path key={k} d={`M${go(8, d - 4, k)}L${go(w - 8, d - 4, k)}M${go(w - 4, d - 9, k)}L${go(w - 4, 7, k)}`} stroke={INK} strokeOpacity=".3" strokeWidth="1" />)}
      <path d={`M${go(28, d - 4, 9)}L${go(28, d + 13, 0)}L${go(33, d + 9, 0)}L${go(38, d + 13, 0)}L${go(38, d - 4, 9)}Z`} fill={TONE.gold[1]} {...line} strokeWidth="1.300" />
      <Prism plan={round(0, 0, w, d, 8)} z={16} h={4} tone={TONE.peach} dots={false} />
      {/* The band that keeps it shut, and its label */}
      <Flat plan={rect(w - 24, 0, 7, d)} z={z} fill={TONE.teal[1]} stroke />
      <Flat plan={round(14, 14, 42, 74, 5)} z={z} fill={TONE.paper[0]} stroke />
      {[24, 34, 44].map((x, k) => <path key={x} d={`M${go(x, 78, z)}L${go(x, k === 2 ? 44 : 26, z)}`} stroke={INK} strokeOpacity=".34" strokeWidth="2.600" strokeLinecap="round" />)}
      <g fill="none" strokeLinecap="butt">
        <path d={`M${pen(6, -8)}L${pen(118, -8)}`} stroke={INK} strokeOpacity=".22" strokeWidth="13" strokeLinecap="round" />
        <path d={`M${pen(0)}L${pen(17, 5.4)}L${pen(17, -5.4)}Z`} fill={MORE.moon[0]} stroke={INK} strokeWidth="1.600" strokeLinejoin="round" />
        {part(2, 12, 1.3, INK)}
        {part(15.6, 124, 16.6, INK)}
        {part(17, 37, 12.4, MORE.ink[0])}
        {[22, 27, 32].map((t) => <g key={t}>{part(t, t + 1.4, 12.4, WHITE, 0, 0.35)}</g>)}
        {part(37, 41, 15.4, TONE.gold[1])}
        {part(42.4, 82, 13.6, TONE.teal[0])}
        {part(82, 86, 15.4, TONE.gold[1])}
        {part(87.4, 122.6, 13.6, TONE.teal[1])}
        {part(43, 81, 3, WHITE, 3.4, 0.6)}
        {part(88, 122, 2.6, WHITE, 3.8, 0.4)}
        {part(43, 122, 3.4, INK, -5, 0.28)}
        {part(90, 121, 6.4, INK, 5.4)}
        {part(91.4, 119.6, 3.6, TONE.gold[0], 5.4)}
        <ellipse cx={f(at(px, py - 124, pz)[0])} cy={f(at(px, py - 124, pz)[1])} rx="5" ry="8.200" transform={`rotate(-30 ${pen(124)})`} fill={TONE.gold[1]} stroke={INK} strokeWidth="1.600" />
      </g>
    </>
  );
};

/** What lies on the desk beside the notes: coffee, and a notebook with a pen. */
export const DeskThings = () => (
  <svg viewBox="-78 -120 640 214" aria-hidden>
    <IsoDefs />
    <g transform="translate(424 -76)"><Book /></g>
    <Kopi />
    {/* USDC, and beside it to the right a dollar, a ringgit and USDT (Sky, 26 Dec 2026) */}
    {([['usdc', 5], ['usd', 3], ['myr', 6], ['usdt', 4]] as const).map(([kind, n], k) => (
      <g key={kind} transform={`translate(${116 + k * 54} ${50 + (k % 2) * 13})`}>
        <Flat plan={round(-18, -14, 44, 44, 21)} fill={INK} opacity={0.18} />
        <Coin x={0} y={0} r={19} h={6.500} n={n} kind={kind} />
      </g>
    ))}
  </svg>
);
