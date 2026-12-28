import { Box, Drum, Flat, INK, IsoDefs, line, MORE, on, Prism, rect, round, TONE, WHITE, type Tone } from './kit';

const SHELL: Tone = [WHITE, 'var(--iso-pale-1)', 'var(--iso-pale-2)'];

/**
 * Zeke, drawn in code like the rest of the harbour (Sky, 25 Dec 2026): a small
 * robot on tracks that reads an invoice and prints a draft. It looks to the
 * right, at the questions, and its eyes go where `look` says, along its face.
 * Decorative; the words beside it say what it does.
 */
export default function Zeke({ look = [0, 0] }: { look?: number[] }) {
  return (
    <svg className="jln-zeke-art" viewBox="-152 -222 304 334" role="img" aria-label="Zeke, the Splashz AI assistant">
      <IsoDefs />
      <Drum x={0} y={0} z={-24} r={112} h={9} tone={MORE.deep} />
      <Drum x={0} y={0} z={-15} r={104} h={15} tone={MORE.pale} />
      <Flat plan={rect(-34, -46, 96, 104)} z={0} fill={INK} opacity={0.14} />

      {/* Tracks */}
      <Prism plan={round(-48, -50, 88, 100, 26)} z={0} h={24} tone={MORE.ink} />
      <g transform={on.right(40, 50, 24)}>
        {[26, 50, 74].map((x) => (
          <g key={x}>
            <circle cx={x} cy="12" r="8" fill={TONE.teal[0]} {...line} strokeWidth="1.3" />
            <circle cx={x} cy="12" r="2.6" fill={TONE.gold[1]} />
          </g>
        ))}
      </g>

      {/* The arm behind waves */}
      <g className="jln-zeke-wave">
        <Box x={14} y={-98} z={58} w={16} d={62} h={15} tone={TONE.teal} />
        <Box x={14} y={-98} z={73} w={16} d={15} h={40} tone={TONE.teal} />
        <Drum x={22} y={-90} z={113} r={11.5} h={13} tone={TONE.gold} />
      </g>

      {/* Body, with the draft coming out of it */}
      <Prism plan={round(-36, -40, 66, 80, 16)} z={24} h={70} tone={TONE.teal} />
      <g transform={on.right(30, 40, 94)}>
        <rect x="13" y="10" width="54" height="13" rx="6.5" fill={INK} />
        <g className="jln-zeke-paper">
          <path d="M18 17h44v58l-5.5-4-5.5 4-5.5-4-5.5 4-5.5-4-5.5 4-5.5-4-5.5 4z" fill={WHITE} {...line} strokeWidth="1.4" />
          <text x="40" y="34" textAnchor="middle" fontSize="11.5" fontWeight={800} fontFamily="inherit" fill={INK}>
            DRAFT
          </text>
          <path d="M24 43h32M24 50h24M24 57h28" stroke={INK} strokeOpacity=".32" strokeWidth="3" />
        </g>
        <path d="M13 16.5a6.5 6.5 0 0 1 6.5-6.5h41a6.5 6.5 0 0 1 6.5 6.5z" fill={INK} />
      </g>

      {/* The arm in front holds the invoice it is reading */}
      <Box x={-12} y={40} z={50} w={18} d={14} h={32} tone={TONE.teal} />
      <Drum x={-3} y={50} z={42} r={11} h={11} tone={TONE.gold} />
      <g className="jln-zeke-bill">
        <Box x={-34} y={62} z={24} w={56} d={4} h={70} tone={TONE.paper} />
        <g transform={on.left(-34, 66, 94)}>
          <text x="7" y="16" fontSize="10.5" fontWeight={800} fontFamily="inherit" fill={INK}>
            INVOICE
          </text>
          <path d="M7 26h38M7 34h28M7 42h34" stroke={INK} strokeOpacity=".28" strokeWidth="3.4" />
          <rect x="7" y="50" width="26" height="12" rx="3.5" fill={TONE.mint[1]} stroke={INK} strokeWidth="1.1" />
        </g>
      </g>

      {/* Neck and head */}
      <Drum x={-3} y={0} z={94} r={17} h={9} tone={TONE.gold} />
      <g className="jln-zeke-head">
        <Prism plan={round(-50, -56, 96, 112, 24)} z={103} h={68} tone={SHELL} />
        <g transform={on.right(46, 56, 171)}>
          <rect x="20" y="12" width="72" height="42" rx="17" fill={MORE.ink[2]} {...line} strokeWidth="1.8" />
          <g className="jln-zeke-look" style={{ transform: `translate(${look[0]}px, ${look[1]}px)` }}>
            <g className="jln-zeke-eyes" fill={TONE.mint[1]}>
              <rect x="37" y="23" width="9.5" height="16" rx="4.75" />
              <rect x="65.5" y="23" width="9.5" height="16" rx="4.75" />
            </g>
          </g>
          <path d="M50 43.5q6 4.6 12 0" fill="none" stroke={TONE.mint[1]} strokeWidth="2.8" strokeLinecap="round" />
        </g>
        <g transform={on.left(-50, 56, 171)}>
          <circle cx="48" cy="34" r="17" fill={TONE.teal[1]} {...line} />
          <circle cx="48" cy="34" r="8.5" fill={TONE.gold[1]} {...line} strokeWidth="1.3" />
        </g>
        <Drum x={-4} y={0} z={171} r={12} h={5} tone={TONE.teal} />
        <Drum x={-4} y={0} z={176} r={3.4} h={20} tone={TONE.paper} />
        <g className="jln-zeke-light">
          <circle cx="-3.5" cy="-203" r="9.5" fill={TONE.gold[1]} {...line} />
          <circle cx="-6.6" cy="-206" r="2.8" fill={WHITE} fillOpacity=".85" />
        </g>
      </g>
    </svg>
  );
}
