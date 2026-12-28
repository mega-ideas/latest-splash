import { Box, Flat, INK, IsoDefs, line, MORE, on, Prism, RaisedMark, rect, round, TONE, WHITE } from './kit';

/** A builder's own system plugged into Splash: a screen of code on one side, the block it talks to on the other. Drawn in code. */
export default function BuilderScene() {
  return (
    <svg className="jln-tr" viewBox="-250 -118 500 402" aria-hidden>
      <IsoDefs />
      <Prism plan={round(-10, -10, 290, 250, 40)} z={-22} h={12} tone={MORE.deep} />
      <Prism plan={round(0, 0, 270, 230, 34)} z={-10} h={30} tone={[WHITE, TONE.teal[1], TONE.teal[2]]} />
      {/* The cable */}
      <Flat plan={rect(116, 104, 60, 22)} z={20} fill={TONE.water[1]} stroke />
      <path className="jln-flow" d="M21 122l42 24" stroke={WHITE} strokeWidth="3" strokeDasharray="9 9" strokeLinecap="round" fill="none" opacity="0" />
      {/* The screen, standing */}
      <Flat plan={rect(40, 66, 96, 128)} z={20} fill={INK} opacity={0.13} />
      <Box x={36} y={52} z={20} w={72} d={128} h={12} tone={TONE.teal} />
      <Box x={62} y={44} z={32} w={16} d={144} h={104} tone={TONE.teal} />
      <g transform={on.right(78, 188, 136)}>
        <rect x="8" y="8" width="128" height="88" rx="7" fill={MORE.ink[2]} {...line} />
        {[
          [18, 20, 34, TONE.peach[1]],
          [58, 20, 44, WHITE],
          [18, 34, 12, WHITE],
          [28, 48, 30, TONE.gold[1]],
          [64, 48, 48, WHITE],
          [28, 62, 42, TONE.gold[1]],
          [76, 62, 26, WHITE],
          [18, 76, 12, WHITE],
          [36, 76, 24, TONE.peach[1]],
        ].map(([x, y, w, c], k) => (
          <rect key={k} x={x} y={y} width={w} height="6.5" rx="3.2" fill={String(c)} />
        ))}
      </g>
      {/* Splash */}
      <Flat plan={rect(176, 74, 96, 96)} z={20} fill={INK} opacity={0.13} />
      <Prism plan={round(162, 60, 94, 94, 20)} z={20} h={40} tone={TONE.teal} />
      <Flat plan={round(168, 66, 82, 82, 16)} z={60} fill={TONE.gold[1]} stroke />
      <Flat plan={round(172.5, 70.5, 73, 73, 13)} z={60} fill={TONE.teal[1]} stroke />
      <RaisedMark x={209} y={107} z={60} s={74} h={11} />
    </svg>
  );
}
