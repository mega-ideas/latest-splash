import { Flat, IsoDefs, MORE, Prism, RaisedMark, round, TONE } from './kit';

/** The middle of the map: every route goes through this block, on its own quay. Same stone as the chains in the hero. */
export default function HubBlock() {
  return (
    <svg className="jln-hub-block" viewBox="-112 -92 224 226" aria-hidden>
      <IsoDefs />
      <Prism plan={round(-4, -4, 136, 136, 34)} z={-14} h={8} tone={MORE.deep} />
      <Prism plan={round(0, 0, 128, 128, 30)} z={-6} h={16} tone={MORE.pale} />
      <Flat plan={round(9, 9, 110, 110, 24)} z={10} fill={TONE.water[1]} stroke />
      <g className="jln-lift-up">
        <Prism plan={round(17, 17, 94, 94, 19)} z={10} h={40} tone={TONE.teal} />
        <Flat plan={round(23, 23, 82, 82, 15)} z={50} fill={TONE.gold[1]} stroke />
        <Flat plan={round(27.5, 27.5, 73, 73, 12)} z={50} fill={TONE.teal[1]} stroke />
        <RaisedMark x={64} y={64} z={50} s={74} h={11} />
      </g>
    </svg>
  );
}
