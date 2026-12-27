import type { ReactNode } from 'react';

import { at, Box, Coin, Disc, Drum, Flat, INK, IsoDefs, line, MORE, on, Prism, RaisedMark, rect, round, TONE, up, WHITE, type Tone } from './kit';
import { Bank } from './LiftFloors';

const f = (v: number) => v.toFixed(1);
const text = { fill: INK, fontWeight: 900, fontFamily: 'inherit' };
type P2 = [number, number];
const walk = (p: P2[], z: number) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${at(x, y, z).map(f).join(' ')}`).join('');
/** Something drawn at 0, 0, put on the island at its own size. */
const Put = ({ x, y, z, by, children }: { x: number; y: number; z: number; by: number; children: ReactNode }) => <g transform={`translate(${at(x, y, z).map(f).join(' ')}) scale(${by})`}>{children}</g>;

/** A cable on the ground, with money running through it, and the plug at our end. */
const Cable = ({ way, plug }: { way: P2[]; plug: [number, number, number, number] }) => (
  <>
    {[[INK, 17, 0], [MORE.ink[1], 13, 0], [MORE.ink[0], 4, 2.600]].map(([c, w, up], k) => <path key={k} d={walk(way, 20 + Number(up))} fill="none" stroke={String(c)} strokeWidth={Number(w)} strokeLinejoin="round" strokeLinecap="round" />)}
    <path className="jln-flow" d={walk(way, 21)} fill="none" stroke={TONE.gold[1]} strokeWidth="4.500" strokeDasharray="3 15" strokeLinecap="round" strokeLinejoin="round" />
    <Prism plan={round(...plug, 6)} z={18} h={19} tone={TONE.gold} dots={false} />
  </>
);

/** A leather wallet with a card, notes and coins in it. */
const Purse = () => (
  <>
    <Flat plan={round(8, 14, 176, 92, 16)} fill={INK} opacity={0.17} />
    <Prism plan={round(0, 0, 168, 28, 11)} h={104} tone={MORE.deep} />
    <Box x={14} y={29} z={34} w={78} d={4} h={88} tone={TONE.peach} />
    <g transform={on.left(14, 33, 122)}>
      <rect y="10" width="78" height="10" fill={INK} />
      <rect x="9" y="27" width="15" height="11" rx="2.500" fill={TONE.gold[0]} {...line} strokeWidth="1.100" />
    </g>
    <Box x={78} y={36} z={34} w={78} d={4} h={74} tone={MORE.grass} />
    <g transform={on.left(78, 40, 108)}><rect x="5" y="5" width="68" height="40" rx="2.500" fill="none" stroke={INK} strokeOpacity=".55" strokeWidth="1.200" /></g>
    <Box x={8} y={42} w={152} d={9} h={70} tone={MORE.deep} />
    {([[42, 84], [88, 96]] as const).map(([x, z]) => <Put key={x} x={x} y={48} z={z} by={0.74}><Disc way="left" r={33} t={9} kind={x > 50 ? 'usdt' : 'usdc'} /></Put>)}
    <Prism plan={round(-3, 50, 174, 44, 16)} h={78} tone={TONE.teal} />
    <g transform={on.left(-3, 94, 78)}>
      <rect x="10" y="8" width="154" height="62" rx="9" fill="none" stroke={TONE.gold[0]} strokeOpacity=".85" strokeWidth="2" strokeDasharray="7 5.500" />
      <text x="24" y="48" fontSize="25" letterSpacing="-.8" {...text} fill={WHITE}>WALLETS</text>
    </g>
  </>
);

/** One ledger lying flat: its back to us, the pages at the side, and a ribbon. */
const Ledger = ({ x, y, z, tone, word, w = 146, d = 104 }: { x: number; y: number; z: number; tone: Tone; word?: string; w?: number; d?: number }) => (
  <>
    <Prism plan={round(x, y, w, d, 5)} z={z} h={4} tone={tone} dots={false} />
    <Box x={x + 4} y={y + 3} z={z + 4} w={w - 9} d={d - 6} h={18} tone={TONE.paper} />
    <g transform={on.right(x + w - 5, y + d - 3, z + 22)}><path d={`M3 5H${d - 9}M3 9.500H${d - 9}M3 14H${d - 9}`} stroke={INK} strokeOpacity=".3" strokeWidth="1" /></g>
    <Box x={x} y={y + d - 7} z={z + 2} w={w} d={7} h={22} tone={tone} />
    <g transform={on.left(x, y + d, z + 24)}>
      <path d={`M11 0V22M${w - 11} 0V22`} stroke={TONE.gold[1]} strokeWidth="3.500" />
      {word ? <text x={w / 2} y="17.500" textAnchor="middle" fontSize="17.500" letterSpacing="1" {...text} fill={WHITE}>{word}</text> : null}
    </g>
    <Prism plan={round(x, y, w, d, 5)} z={z + 22} h={4} tone={tone} dots={false} />
  </>
);
/** Three ledgers, and the sums done on top of them. */
const Books = () => (
  <>
    <Flat plan={rect(8, 12, 154, 108)} fill={INK} opacity={0.17} />
    <Ledger x={0} y={0} z={0} tone={MORE.sea} />
    <Ledger x={5} y={-4} z={26} tone={MORE.ink} word="BOOKS" />
    <Ledger x={-3} y={2} z={52} tone={TONE.peach} w={138} d={100} />
    {/* A calculator */}
    <Prism plan={round(66, 14, 56, 76, 6)} z={78} h={7} tone={MORE.ink} dots={false} />
    <g transform={up(70, 86, 85)}>
      <rect x="2" y="2" width="68" height="13" rx="2.500" fill={TONE.gold[0]} {...line} strokeWidth="1" />
      {[0, 1, 2].map((r) => [0, 1, 2, 3, 4].map((c) => <rect key={`${r}${c}`} x={2 + c * 14} y={19 + r * 9.500} width="11" height="7" rx="1.800" fill={c === 4 ? TONE.peach[1] : WHITE} />))}
    </g>
    {/* A receipt that waits to be entered */}
    <Flat plan={rect(12, 18, 42, 66)} z={78.500} fill={WHITE} stroke />
    <path d={[30, 42, 54, 66].map((y) => walk([[20, y], [y === 66 ? 34 : 46, y]], 78.500)).join('')} stroke={INK} strokeOpacity=".45" strokeWidth="2.200" strokeLinecap="round" fill="none" />
  </>
);

/** Partners plug into the same place (Sky, 26 Dec 2026): a bank, a wallet and the books, each on its own cable, and one hub. Drawn in code. */
export default function PartnerScene() {
  return (
    <svg className="jln-tr" viewBox="-352 -112 704 560" aria-hidden>
      <IsoDefs />
      <Prism plan={round(-26, -26, 432, 432, 46)} z={-26} h={14} tone={MORE.deep} />
      <Prism plan={round(-14, -14, 408, 408, 40)} z={-12} h={30} tone={TONE.paper} />
      <Flat plan={round(4, 4, 372, 372, 28)} z={18} fill={TONE.paper[1]} />
      {[1, 2, 3].map((k) => <path key={k} d={`${walk([[4 + k * 93, 4], [4 + k * 93, 376]], 18)}${walk([[4, 4 + k * 93], [376, 4 + k * 93]], 18)}`} stroke={INK} strokeOpacity=".09" strokeWidth="1.400" />)}
      <Cable way={[[126, 92], [236, 92]]} plug={[160, 78, 30, 28]} />
      <Put x={222} y={26} z={18} by={0.98}><Books /></Put>
      <Cable way={[[84, 130], [84, 232]]} plug={[70, 162, 28, 30]} />
      <Cable way={[[130, 130], [196, 196], [226, 226]]} plug={[146, 146, 30, 30]} />
      {/* The hub */}
      <Flat plan={round(30, 34, 134, 130, 26)} z={18} fill={INK} opacity={0.15} />
      <Prism plan={round(18, 18, 128, 128, 26)} z={18} h={16} tone={MORE.ink} />
      <Prism plan={round(24, 24, 116, 116, 23)} z={34} h={34} tone={TONE.teal} />
      <Flat plan={round(31, 31, 102, 102, 18)} z={68} fill={TONE.gold[1]} stroke />
      <Flat plan={round(35, 35, 94, 94, 15)} z={68} fill={TONE.teal[1]} stroke />
      <RaisedMark x={82} y={82} z={68} s={92} h={13} />
      {[104, 112, 120].map((x) => <circle key={x} transform={on.left(24, 140, 68)} cx={x - 20} cy="25" r="2.600" fill={TONE.gold[0]} />)}
      <Put x={14} y={226} z={18} by={1.04}><Bank x={0} y={0} name="BANKS" kind="usd" roof={MORE.sea} /></Put>
      <g className="jln-dock"><Put x={214} y={232} z={18} by={0.98}><Purse /></Put></g>
      <Coin x={346} y={190} z={18} r={15} h={7} n={3} kind="usdc" />
      <Drum x={352} y={228} z={18} r={11} h={5} tone={TONE.gold} />
    </svg>
  );
}
