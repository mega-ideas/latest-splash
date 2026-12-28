import { memo, type ReactNode } from 'react';

import { at, Box, Drum, Flat, INK, IsoDefs, line, MORE, RaisedMark, rect, TONE, WHITE } from './kit';
import { Banks, Business, Ground, PITCH, Roof, Wallet, type Bill } from './LiftFloors';
import { LIFT, Load } from './LiftForklift';

const f = (v: number) => v.toFixed(1);
/** The picture: all five floors, one under the other. */
export const VIEW = { x: -300, y: -330, w: 690, h: 330 + PITCH * 4 + 620 };
/** Where a small picture stands in the big one. */
export const place = (p: Part, down = 0) => ({ left: `${((p.x - VIEW.x) / VIEW.w) * 100}%`, top: `${((p.y + down - VIEW.y) / VIEW.h) * 100}%`, width: `${(p.w / VIEW.w) * 100}%`, height: `${(p.h / VIEW.h) * 100}%` });
/** The middle of what stands on a floor, measured from its back corner. */
export const EYE = 130;

/** The shaft stands in front of the floors: its middle, half its width, and how much lower its front edge is. */
const [CX, CY] = [LIFT.x, LIFT.y];
const [SX, SW, SH] = [(CX - CY) * 0.866, 57, 33];
/** Where the shaft meets a floor, where it starts, and how long it is. */
const FOOT = (CX + CY) / 2;
const HEAD = 316;
const TOP = FOOT - HEAD;
const LONG = PITCH * 4 + HEAD;

/** What stands behind the cabin: the far side of the shaft, and the two ropes. */
const ShaftBack = memo(function ShaftBack() {
  return (
    <>
      <rect x={f(SX - SW)} y={TOP} width={SW * 2} height={LONG} fill="var(--jl-teal-deep)" stroke={INK} strokeWidth="3" />
      <rect x={f(SX)} y={TOP} width={SW} height={LONG} fill={INK} fillOpacity=".24" />
      {Array.from({ length: Math.floor(LONG / 92) }, (_, k) => <path key={k} d={`M${f(SX - SW)} ${TOP + 74 + k * 92}l${SW} ${-SH} ${SW} ${SH}`} fill="none" stroke="var(--iso-water-3)" strokeOpacity=".8" strokeWidth="2.600" />)}
      {[-7, 7].map((k) => <path key={k} d={`M${f(SX + k)} ${TOP}v${LONG}`} stroke="var(--iso-moon-2)" strokeWidth="2.200" />)}
    </>
  );
});
/** And in front of it: the glass, a gold ring on every floor, and our mark on top. */
export const ShaftFront = memo(function ShaftFront() {
  return (
    <>
      <rect x={f(SX - SW)} y={TOP} width={SW} height={LONG} fill={WHITE} fillOpacity=".12" />
      <rect x={f(SX - SW + 9)} y={TOP} width="8" height={LONG} fill={WHITE} fillOpacity=".18" />
      <path d={`M${f(SX)} ${TOP + SH}v${LONG}`} stroke={WHITE} strokeOpacity=".55" strokeWidth="2.200" />
      {[SX - SW, SX + SW].map((x) => <path key={x} d={`M${f(x)} ${TOP}v${LONG}`} stroke={INK} strokeWidth="4" />)}
      {[0, 1, 2, 3, 4].map((k) => (
        <g key={k} transform={`translate(0 ${k * PITCH + FOOT})`}>
          <path d={`M${f(SX - SW)} 0l${SW} ${SH}v17l${-SW} ${-SH}Z`} fill={TONE.gold[1]} {...line} strokeWidth="2" />
          <path d={`M${f(SX)} ${SH}l${SW} ${-SH}v17l${-SW} ${SH}Z`} fill={TONE.gold[2]} {...line} strokeWidth="2" />
        </g>
      ))}
      <Box x={CX - 46} y={CY - 46} z={HEAD - 14} w={92} d={92} h={12} tone={TONE.gold} />
      <Box x={CX - 54} y={CY - 54} z={HEAD - 2} w={108} d={108} h={30} tone={TONE.teal} />
      <Box x={CX - 63} y={CY - 63} z={HEAD + 28} w={126} d={126} h={12} tone={TONE.gold} />
      <Flat plan={rect(CX - 54, CY - 54, 108, 108)} z={HEAD + 40} fill={TONE.teal[1]} stroke />
      <RaisedMark x={CX} y={CY} z={HEAD + 40} s={112} h={17} />
    </>
  );
});
/** Something that moves by itself, in a small picture of its own: where it is on the roof's floor, and how big. */
export type Part = { x: number; y: number; w: number; h: number };
export const CABIN: Part = { x: SX - 74, y: FOOT - 152, w: 148, h: 200 };
export const Small = ({ part: p, children }: { part: Part; children: ReactNode }) => <svg viewBox={`${p.x} ${p.y} ${p.w} ${p.h}`} aria-hidden>{children}</svg>;

/** The weight on the other end of the ropes: it goes up while the cabin goes down. */
export const Weight = memo(function Weight() {
  return (
    <Small part={CABIN}>
      <Box x={CX - 25} y={CY - 25} z={8} w={26} d={26} h={74} tone={MORE.sea} />
      {[24, 42, 60].map((z) => <path key={z} d={`M${at(CX - 25, CY + 1, z).map(f).join(' ')}L${at(CX + 1, CY + 1, z).map(f).join(' ')}L${at(CX + 1, CY - 25, z).map(f).join(' ')}`} fill="none" stroke={INK} strokeWidth="1.400" strokeLinejoin="round" />)}
      <Box x={CX - 17} y={CY - 17} z={82} w={10} d={10} h={7} tone={TONE.gold} />
    </Small>
  );
});
/** The cabin, with the payment in it. Its right side is open: that is where it is unloaded, facing the road. */
export const Cabin = memo(function Cabin() {
  const [x, y] = [CX - 30, CY - 30];
  const post = (a: number, b: number) => <Box key={`${a}${b}`} x={x + a} y={y + b} z={10} w={5} d={5} h={84} tone={TONE.gold} />;
  const pane = (pts: [number, number][], o: number, fill = 'var(--iso-water-1)') => <polygon points={pts.map((p) => p.map(f).join(',')).join(' ')} fill={fill} fillOpacity={o} />;
  return (
    <Small part={CABIN}>
      <Box x={x} y={y} w={60} d={60} h={10} tone={TONE.gold} />
      {pane([at(x + 2, y + 2, 94), at(x + 58, y + 2, 94), at(x + 58, y + 2, 10), at(x + 2, y + 2, 10)], 0.5, 'var(--iso-gold-1)')}
      {pane([at(x + 2, y + 2, 94), at(x + 2, y + 58, 94), at(x + 2, y + 58, 10), at(x + 2, y + 2, 10)], 0.72, 'var(--iso-gold-1)')}
      {post(2, 2)}
      {post(53, 2)}
      {post(2, 53)}
      <g data-load="in" transform={`translate(${at(CX, CY, 10).map(f).join(' ')})`}><Load /></g>
      {pane([at(x + 7, y + 58, 94), at(x + 53, y + 58, 94), at(x + 53, y + 58, 10), at(x + 7, y + 58, 10)], 0.2)}
      {post(53, 53)}
      <Box x={x + 1} y={y + 58} z={20} w={58} d={2} h={5} tone={TONE.gold} />
      <Box x={x - 2} y={y - 2} z={94} w={64} d={64} h={12} tone={TONE.gold} />
      <Drum x={CX} y={CY} z={106} r={17} h={7} tone={MORE.moon} />
      <Drum x={CX} y={CY} z={113} r={8} h={8} tone={TONE.gold} />
    </Small>
  );
});

export const Layer = ({ children }: { children: ReactNode }) => (
  <svg viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.h}`} aria-hidden>{children}</svg>
);
/**
 * The building, all of it: the roof, three rooms and the ground, with a pair of
 * pillars on every storey. The lowest floor is drawn first, so each floor lies
 * on the pillars under it. The page moves it up as you scroll: the lift goes down.
 */
export default function LiftScene({ step, paid, bills }: { step: number; paid: string; bills: Bill[] }) {
  const floors = [<Roof key="roof" />, <Business key="business" paid={paid} />, <Wallet key="wallet" />, <Banks key="banks" />, <Ground key="ground" bills={bills} />];
  return (
    <Layer>
      <IsoDefs />
      <ShaftBack />
      {floors
        .map((floor, k) => (
          <g key={floor.key} className="jlv-floor" data-now={step === k || undefined} transform={`translate(0 ${k * PITCH})`}>
            {floor}
          </g>
        ))
        .reverse()}
    </Layer>
  );
}
