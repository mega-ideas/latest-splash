'use client';

import { useRef } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import { Near } from './Arrive';
import { ContactButton } from './Bits';
import { Box, Drum, Flat, INK, IsoDefs, line, Mark, MORE, on, Prism, rect, round, TONE, WHITE } from './kit';
import StreetRide from './StreetRide';
import { Lawn, Tree, Zebra } from './StreetScene';
import { useArrive } from './useNow';

import '@/styles/jade-last.css';

const PLOT = round(-250, -190, 480, 370, 30);
const text = { fill: INK, fontWeight: 900, fontFamily: 'inherit' };

/** A traffic light, and it is green. */
const Signal = ({ x, y }: { x: number; y: number }) => (
  <>
    <Flat plan={round(x - 10, y - 8, 34, 30, 12)} fill={INK} opacity={0.18} />
    <Drum x={x} y={y} r={10} h={6} tone={MORE.ink} />
    <Drum x={x} y={y} z={6} r={3.6} h={84} tone={MORE.moon} />
    <Box x={x - 18} y={y - 9} z={90} w={36} d={19} h={96} tone={MORE.ink} />
    <g transform={on.left(x - 18, y + 10, 186)}>
      <rect x="3" y="3" width="30" height="90" rx="6" fill={MORE.ink[2]} stroke={INK} strokeWidth="1.200" />
      <circle cx="18" cy="19" r="10.500" fill="var(--signal-red)" {...line} />
      <circle cx="18" cy="48" r="10.500" fill="var(--signal-amber)" {...line} />
      <circle className="jll-go-glow" cx="18" cy="77" r="17" fill="var(--go)" fillOpacity=".38" />
      <circle className="jll-go-light" cx="18" cy="77" r="10.500" fill="var(--go)" {...line} />
      <path d="M12.500 72.500a7.500 7.500 0 0 1 5-3.200" fill="none" stroke={WHITE} strokeWidth="2.400" strokeLinecap="round" />
    </g>
    {/* A hood over each light */}
    {[177, 148, 119].map((z) => <Box key={z} x={x - 13} y={y + 10} z={z} w={26} d={8} h={2.500} tone={MORE.ink} />)}
    <Box x={x - 21} y={y - 11} z={186} w={42} d={24} h={5} tone={MORE.ink} />
  </>
);

/** The board beside the road: a frame on two legs, and what it says. */
const Board = ({ x, y }: { x: number; y: number }) => {
  const [w, h, z] = [250, 128, 118];
  return (
    <>
      <Flat plan={rect(x + 10, y + 12, w, 20)} fill={INK} opacity={0.15} />
      {[26, w - 40].map((u) => <Box key={u} x={x + u} y={y} w={14} d={12} h={z + 8} tone={MORE.ink} />)}
      <Box x={x} y={y - 4} z={z} w={w} d={18} h={h} tone={MORE.ink} />
      <g transform={on.left(x, y + 14, z + h)}>
        <rect x="7" y="7" width={w - 14} height={h - 14} rx="8" fill={WHITE} {...line} strokeWidth="1.800" />
        <path d={`M15 7H${w - 15}a8 8 0 0 1 8 8V38H7V15a8 8 0 0 1 8-8Z`} fill={TONE.peach[1]} {...line} strokeWidth="1.800" />
        <Mark t="translate(15 11)" s={23} fill={INK} />
        <text x="46" y="28.500" fontSize="16.500" letterSpacing="-.2" {...text}>YOUR FIRST PAYMENT</text>
        <text x="18" y="77" fontSize="34" letterSpacing="-1.900" {...text}>READY WHEN</text>
        <text x="18" y="108" fontSize="34" letterSpacing="-1.900" {...text}>YOU ARE</text>
        <g transform={`translate(${w - 47} 93)`} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <circle r="17" fill="var(--go)" {...line} strokeWidth="1.800" />
          <path d="M-7.500.500-2 6 8-6" stroke={INK} strokeWidth="4.600" />
        </g>
      </g>
    </>
  );
};

/** The ground it leaves from: a corner of the same street, with everything inside its own road. */
const Ground = () => (
  <svg viewBox="-390 -370 760 660" aria-hidden>
    <IsoDefs />
    <Prism plan={PLOT} z={-62} h={24} tone={MORE.moon} dots={false} />
    <Prism plan={PLOT} z={-40} h={26} tone={TONE.gold} dots={false} />
    <Prism plan={PLOT} z={-15} h={15} tone={TONE.paper} dots={false} />
    {[-130, -10, 110].map((x) => <Flat key={x} plan={rect(x, 134, 1.600, 46)} fill={INK} opacity={0.16} />)}
    <Lawn x={-222} y={-172} w={428} d={98} n={42} seed={23} />
    <Flat plan={rect(-250, -18, 480, 152)} fill={MORE.ink[1]} stroke />
    <Flat plan={rect(-250, -26, 480, 8)} fill={TONE.paper[1]} stroke />
    <Flat plan={rect(-250, 134, 480, 8)} fill={TONE.paper[1]} stroke />
    <Zebra x={126} y={-2} n={4} z={0} />
    <Board x={-214} y={-112} />
    <Tree x={128} y={-136} tall={1.2} />
    <Tree x={182} y={-108} tall={0.85} />
    <Signal x={204} y={-46} />
  </svg>
);

/**
 * The last call (Sky, 26 Dec 2026). The payment from the street is ready to go,
 * and the light is green. It drives up when it comes into view.
 */
export default function LastCall({ paid }: { paid: string }) {
  const root = useRef<HTMLElement>(null);
  const out = useArrive(root);
  return (
    <section id="cta" ref={root} className="jln-sec jll" data-out={out || undefined} aria-labelledby="cta-h">
      <div className="jll-in">
        <div className="jll-say">
          <h2 id="cta-h" className="jl-h2">
            Send your first payment <em>today</em>.
          </h2>
          <p>Your wallet is ready as soon as your business check passes. No setup, no gas token.</p>
          <div className="jll-go">
            <Link href="/signup" className="jl-btn jl-btn-gold">
              Open an account <ArrowRight size={20} aria-hidden />
            </Link>
            <ContactButton className="jl-btn jl-btn-white">Talk to us</ContactButton>
          </div>
        </div>
        <Near className="jll-art">
          <Ground />
          <div className="jll-ride"><StreetRide paid={paid} /></div>
        </Near>
      </div>
    </section>
  );
}
