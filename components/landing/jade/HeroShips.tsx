import type { CSSProperties, ReactNode } from 'react';

import Crate, { STEEL } from './Container';
import { at, Box, Drum, Flat, INK, line, MORE, move, on, Prism, rect, TONE, WHITE, type Tone } from './kit';

type Plan = [number, number][];
const xy = (x: number, y: number, z = 0) => at(x, y, z).map((v) => v.toFixed(1)).join(' ');

/** A plan a little smaller all round, about the middle of the ship. */
const inside = (plan: Plan, by: number): Plan => plan.map(([x, y]) => [x + (x < 733 ? by : x > 733 ? -by : 0), y < 200 ? y + by : y > 400 ? y - by * 2 : y]);

/** The water line, the side with the ship's name, and the deck. The bow points down and to the left. */
function Hull({ plan, side, name, ink = INK, nameAt, boot = MORE.ink, deck = TONE.paper }: { plan: Plan; side: Tone; name: string; ink?: string; nameAt: number; boot?: Tone; deck?: Tone }) {
  return (
    <>
      <Prism plan={plan} z={-22} h={11} tone={boot} />
      <Prism plan={plan} z={-11} h={29} tone={side} />
      <Prism plan={inside(plan, 7)} z={18} h={3} tone={deck} dots={false} />
      <g transform={on.right(776, nameAt, 10)}>
        <text x="0" y="18" fontSize="17" fontWeight={800} fontFamily="inherit" fill={ink}>{name}</text>
      </g>
    </>
  );
}

/** A row of windows along a side of a house. */
const Windows = ({ at: t, n, w = 11, gap = 4, y = 9, h = 13 }: { at: string; n: number; w?: number; gap?: number; y?: number; h?: number }) => (
  <g transform={t}>
    {Array.from({ length: n }, (_, k) => <rect key={k} x={5 + k * (w + gap)} y={y} width={w} height={h} rx="2" fill={TONE.teal[1]} {...line} strokeWidth="1.100" />)}
  </g>
);

/** The house at the back, an open deck behind the boxes at the bow. */
const Kinabalu = () => (
  <>
    <Hull plan={[[690, 140], [776, 140], [776, 366], [733, 424], [690, 366]]} side={TONE.peach} name="KINABALU" nameAt={341} />
    <Box x={702} y={152} z={21} w={62} d={36} h={48} />
    <Windows at={on.right(764, 188, 69)} n={2} />
    <Box x={698} y={148} z={69} w={70} d={44} h={7} tone={TONE.teal} />
    <Drum x={720} y={166} z={76} r={8} h={24} />
    <Flat plan={rect(702, 200, 62, 62)} z={21} fill={TONE.gold[0]} stroke />
    <Crate x={699} y={276} z={21} l={66} d={33} h={31} along="y" tone={STEEL.gold} ink={INK} />
    <Crate x={734} y={276} z={21} l={66} d={33} h={31} along="y" tone={STEEL.night} who="mekong" />
  </>
);

/** A river trader: a dark, blunt hull, two decks of rooms, an open hold, and a hatch that is shut. */
const Mekong = () => (
  <>
    <Hull plan={[[690, 134], [776, 134], [776, 384], [757, 418], [709, 418], [690, 384]]} side={STEEL.night} name="MEKONG" ink={WHITE} nameAt={344} boot={TONE.peach} />
    <Box x={700} y={144} z={21} w={66} d={40} h={34} />
    <Windows at={on.right(766, 184, 55)} n={2} w={13} />
    <Box x={706} y={148} z={55} w={54} d={32} h={24} />
    <Windows at={on.right(760, 180, 79)} n={3} w={6} gap={2.5} y={6} h={11} />
    <Box x={702} y={144} z={79} w={62} d={40} h={6} tone={TONE.gold} />
    <Drum x={722} y={160} z={85} r={7} h={20} tone={TONE.peach} />
    {/* The hold, open */}
    <Box x={703} y={196} z={21} w={60} d={68} h={7} />
    <Flat plan={rect(709, 202, 48, 56)} z={28} fill="var(--iso-ink-2)" stroke />
    {/* The hatch, shut, and two air pipes */}
    <Box x={702} y={280} z={21} w={62} d={66} h={13} tone={TONE.teal} />
    <path d={[293, 306, 319, 332].map((y) => `M${xy(704, y, 34)}L${xy(762, y, 34)}`).join('')} stroke={INK} strokeOpacity=".55" strokeWidth="1.500" />
    {[720, 746].map((x) => <Drum key={x} x={x} y={366} z={21} r={5} h={13} tone={TONE.peach} />)}
  </>
);

/** A supply boat: the house up at the bow, and a long open deck behind it. Its house stands nearer to us than its deck, so it is drawn last, over the coins. */
const Selat = () => (
  <>
    <Hull plan={[[690, 146], [776, 146], [776, 356], [760, 396], [733, 426], [706, 396], [690, 356]]} side={TONE.gold} name="SELAT" nameAt={330} boot={TONE.teal} />
    <Crate x={700} y={156} z={21} l={50} d={31} h={28} along="y" tone={STEEL.jade} />
    <Crate x={735} y={156} z={21} l={50} d={31} h={28} along="y" tone={STEEL.snow} who="selat" ink={TONE.teal[1]} />
  </>
);
const SelatHouse = () => (
  <>
    <Prism plan={[[698, 346], [768, 346], [768, 356], [754, 390], [733, 413], [712, 390], [698, 356]]} z={21} h={12} tone={TONE.peach} />
    <Box x={698} y={300} z={21} w={70} d={52} h={34} />
    <Windows at={on.right(768, 352, 55)} n={3} w={11} gap={4.5} />
    <Windows at={on.left(698, 352, 55)} n={4} w={11} gap={4.500} />
    <Box x={704} y={306} z={55} w={58} d={42} h={21} tone={TONE.teal} />
    <g transform={on.right(762, 348, 76)}><rect x="4" y="5" width="34" height="10" rx="2" fill={TONE.water[0]} {...line} strokeWidth="1.100" /></g>
    <g transform={on.left(704, 348, 76)}><rect x="4" y="5" width="50" height="10" rx="2" fill={WHITE} {...line} strokeWidth="1.100" /></g>
    <Box x={700} y={302} z={76} w={66} d={50} h={6} />
    <Drum x={722} y={320} z={82} r={3} h={26} tone={TONE.peach} />
    <Drum x={748} y={316} z={82} r={7} h={13} tone={TONE.peach} />
  </>
);

/**
 * Three ships, each of its own kind. hold is where the coins are set down: on
 * open deck, so that they never hide a part of the ship. Over is what stands between that
 * place and us: it is drawn after the coins (Sky, 27 Dec 2026).
 */
export const SHIPS: { key: string; hold: { x: number; y: number; z: number }; Art: () => ReactNode; Over?: () => ReactNode }[] = [
  { key: 'kinabalu', hold: { x: 733, y: 231, z: 21 }, Art: Kinabalu },
  { key: 'mekong', hold: { x: 733, y: 230, z: 28 }, Art: Mekong },
  { key: 'selat', hold: { x: 741, y: 246, z: 21 }, Art: Selat, Over: SelatHouse },
];

/** Where a ship comes from, out on the right, and how far it sails when it goes. */
const LANE = { '--from': move(0, -450), '--off': move(0, 530) } as CSSProperties;
/** Both ends of the lane fade, so nothing is ever drawn past the edge of the water: ends are how far along y, at the height of the water. */
const fade = (y: number) => { const s = 0.866 * (y + 22); return [(-0.5 * s).toFixed(1), (0.866 * s).toFixed(1)]; };
const [A, B] = [fade(-84), fade(590)];
const stop = (y: number) => ((y + 84) / 674).toFixed(3);

/**
 * The ship at the quay (Sky, 27 Dec 2026). With its coins on deck it sails off,
 * all of it, and the next one, of another kind, comes in from the right:
 * Kinabalu, Mekong, Selat, and Kinabalu again. It lies so that its hold is on
 * the line of the crane, which is y = berth.
 */
export function Ship({ run, sent, cargo, berth, landing = null }: { run: number; sent: boolean; cargo: ReactNode; berth?: number; landing?: ReactNode }) {
  const { Art, Over, hold } = SHIPS[run % SHIPS.length];
  return (
    <>
      <linearGradient id="jln-lane-fade" gradientUnits="userSpaceOnUse" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]}>
        <stop offset="0" stopColor="white" stopOpacity="0" />
        <stop offset={stop(12)} stopColor="white" />
        <stop offset={stop(480)} stopColor="white" />
        <stop offset="1" stopColor="white" stopOpacity="0" />
      </linearGradient>
      <mask id="jln-lane" maskUnits="userSpaceOnUse" x="-486" y="-200" width="1600" height="1000" style={{ maskType: 'alpha' }}>
        <rect x="-486" y="-200" width="1600" height="1000" fill="url(#jln-lane-fade)" />
      </mask>
      <g mask="url(#jln-lane)">
        <g key={run} className="jln-ship" data-in={run > 0 || undefined} data-off={sent || undefined} style={LANE}>
          <g transform={berth === undefined ? undefined : `translate(${xy(0, berth - hold.y)})`}>
          {/* Its shadow on the water, and the foam it makes when it moves */}
          <Flat plan={[[680, 132], [788, 132], [788, 372], [733, 440], [680, 372]]} z={-23} fill={INK} opacity={0.2} />
          <g className="jln-foam" fill="none" stroke={WHITE} strokeWidth="3" strokeLinecap="round">
            <path d={`M${xy(733, 446, -22)}L${xy(792, 372, -22)}L${xy(792, 236, -22)}`} strokeOpacity=".8" />
            <path d={`M${xy(733, 446, -22)}L${xy(676, 372, -22)}`} strokeOpacity=".8" />
            <path d={`M${xy(700, 124, -22)}L${xy(690, 44, -22)}M${xy(734, 120, -22)}L${xy(734, 26, -22)}M${xy(768, 124, -22)}L${xy(778, 44, -22)}`} strokeOpacity=".5" strokeDasharray="26 12" />
          </g>
          <Art />
          <g className="jln-cargo" data-shown={sent || undefined}>{cargo}</g>
          {landing}
          {Over ? <Over /> : null}
          </g>
        </g>
      </g>
    </>
  );
}
