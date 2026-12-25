import { Box, Drum, Flat, INK, IsoDefs, MORE, on, Prism, rect, round, TONE, up } from './kit';

const DOCKS = [
  { name: 'BANKS', x: 40, y: 250, tone: TONE.gold },
  { name: 'WALLETS', x: 250, y: 250, tone: TONE.peach },
  { name: 'BOOKS', x: 250, y: 40, tone: TONE.teal },
] as const;

/** Partners plug into the same place: three docks, one Splash. Drawn in code. */
export default function PartnerScene() {
  return (
    <svg className="jln-tr" viewBox="-330 -70 660 480" aria-hidden>
      <IsoDefs />
      <Prism plan={round(-20, -20, 400, 400, 44)} z={-20} h={12} tone={MORE.deep} />
      <Prism plan={round(-10, -10, 380, 380, 38)} z={-8} h={26} tone={MORE.pale} />
      {[rect(92, 92, 26, 180), rect(92, 92, 180, 26)].map((r, k) => (
        <Flat key={k} plan={r} z={18} fill={TONE.water[1]} stroke />
      ))}
      <Flat plan={rect(118, 118, 180, 180)} z={18} fill="none" />
      <Drum x={105} y={105} z={18} r={62} h={34} tone={TONE.teal} />
      <g transform={on.top(105, 105, 52)}>
        <circle r="52" fill="none" stroke={TONE.gold[1]} strokeWidth="4" />
      </g>
      <image href="/jade/splash-logo-white.png" width="64" height="64" transform={up(73, 137, 52)} />
      {[DOCKS[2], DOCKS[0]].map((d) => (
        <g key={d.name}>
          <Flat plan={rect(d.x + 14, d.y + 12, 96, 92)} z={18} fill={INK} opacity={0.12} />
          <Box x={d.x} y={d.y} z={18} w={96} d={92} h={46} tone={d.tone} />
          <text transform={up(d.x + 8, d.y + 88, 64)} x="0" y="50" fontSize="21" fontWeight={800} letterSpacing="-.5" fontFamily="inherit" fill={d.tone === TONE.teal ? 'var(--iso-white)' : INK}>
            {d.name}
          </text>
        </g>
      ))}
      {(() => {
        const d = DOCKS[1];
        return (
          <g className="jln-dock">
            <Flat plan={rect(d.x + 14, d.y + 12, 96, 92)} z={18} fill={INK} opacity={0.12} />
            <Box x={d.x} y={d.y} z={18} w={96} d={92} h={46} tone={d.tone} />
            <text transform={up(d.x + 4, d.y + 90, 64)} x="0" y="50" fontSize="18" fontWeight={800} letterSpacing="-.8" fontFamily="inherit" fill={INK}>
              {d.name}
            </text>
          </g>
        );
      })()}
    </svg>
  );
}
