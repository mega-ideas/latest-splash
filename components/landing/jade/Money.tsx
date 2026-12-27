import type { ReactNode } from 'react';

import { Palm, Eagle, Keris, Merlion, Prang, SunStars } from './MoneyArt';

/** The money in the hero's sentence: the stablecoins people hold, the coins in their pocket, and two of the chains it travels on. */
export type MoneyKind = 'usdc' | 'usdt' | 'usdg' | 'usde' | 'sui' | 'bnb' | 'usd' | 'myr' | 'sgd' | 'idr' | 'thb' | 'php';

const L = (n: string) => `/jade/landing/${n}`;
/** Tether's T in its ring, as on the coin: a 32 by 32 box (cryptocurrency-icons, CC0). */
const TETHER = 'M17.922 17.383v-.002c-.11.008-.677.042-1.942.042-1.01 0-1.721-.03-1.971-.042v.003c-3.888-.171-6.79-.848-6.79-1.658 0-.809 2.902-1.486 6.79-1.66v2.644c.254.018.982.061 1.988.061 1.207 0 1.812-.05 1.925-.06v-2.643c3.88.173 6.775.85 6.775 1.658 0 .81-2.895 1.485-6.775 1.657m0-3.59v-2.366h5.414V7.819H8.595v3.608h5.414v2.365c-4.4.202-7.709 1.074-7.709 2.118 0 1.044 3.309 1.915 7.709 2.118v7.582h3.913v-7.584c4.393-.202 7.694-1.073 7.694-2.116 0-1.043-3.301-1.914-7.694-2.117';
const Pic = ({ href, s }: { href: string; s: number }) => <image href={href} x={-s / 2} y={-s / 2} width={s} height={s} />;
/** A logo as its owner draws it, never recoloured. s is how wide its picture is, so that the mark itself fills the face. */
const FACE: Partial<Record<MoneyKind, ReactNode>> = {
  usdc: <Pic href={L('coin-usdc.webp')} s={112} />,
  usdt: <path transform="scale(2.62) translate(-15.95 -16.4)" d={TETHER} fill="var(--white)" />,
  usdg: <Pic href={L('img-logo-usdg.webp')} s={84} />,
  usde: <Pic href={L('coin-suiusde.svg')} s={84} />,
  bnb: <Pic href={L('logo-bnb-chain.webp')} s={84} />,
  sui: (
    <>
      <mask id="jlh-sui" style={{ maskType: 'alpha' }}><Pic href={L('logo-sui.webp')} s={74} /></mask>
      <circle r="42" fill="var(--white)" mask="url(#jlh-sui)" />
    </>
  ),
};
/**
 * The coins of a country, drawn by us: the metal, the amount and a sign of the
 * country, and not a copy of the real one. Central banks want to be asked before
 * their coins are pictured (Bank Negara Malaysia, MAS). `two` is a coin of two
 * metals: how wide the middle is.
 */
const STRUCK: Partial<Record<MoneyKind, { art: ReactNode; amount: string; size: number; name: string; two?: boolean }>> = {
  usd: { art: <Eagle />, amount: '50¢', size: 20, name: 'HALF DOLLAR' },
  myr: { art: <Keris />, amount: '1', size: 27, name: 'RINGGIT' },
  sgd: { art: <Merlion />, amount: '$1', size: 21, name: 'SINGAPORE', two: true },
  idr: { art: <Palm />, amount: '1000', size: 17.5, name: 'RUPIAH', two: true },
  thb: { art: <Prang />, amount: '10', size: 20, name: 'BAHT', two: true },
  php: { art: <SunStars />, amount: '1', size: 27, name: 'PISO' },
};

/** Struck into metal: its light side, its dark side, its face. */
const Relief = ({ children }: { children: ReactNode }) => (
  <>
    <g transform="translate(.8 1)" fill="var(--f4)" stroke="var(--f4)" strokeWidth="1.800" strokeLinejoin="round">{children}</g>
    <g transform="translate(-.9 -1)" fill="var(--f1)" stroke="var(--f1)" strokeWidth=".300">{children}</g>
    <g fill="var(--f5)" stroke="var(--f5)" strokeWidth=".200">{children}</g>
  </>
);

/**
 * One coin (Sky, 27 Dec 2026), seen a little from above, so its edge shows
 * under it. A stablecoin carries its own logo; a country's coin is struck like
 * a real one. The metals are in styles/jade-hero.css. 100 wide, round its middle.
 */
export default function Money({ kind }: { kind: MoneyKind }) {
  const s = STRUCK[kind];
  const field = s?.two ? 30 : 37.4;
  return (
    <g className="jlh-money" data-kind={kind} data-two={s?.two || undefined}>
      <linearGradient id={`jlh-rim-${kind}`} x1=".12" y1=".06" x2=".84" y2=".96">
        <stop offset="0" stopColor="var(--r1)" />
        <stop offset=".42" stopColor="var(--r2)" />
        <stop offset=".6" stopColor="var(--r1)" />
        <stop offset="1" stopColor="var(--r3)" />
      </linearGradient>
      <linearGradient id={`jlh-field-${kind}`} x1=".18" y1=".08" x2=".8" y2=".95">
        <stop offset="0" stopColor="var(--f1)" />
        <stop offset=".55" stopColor="var(--f2)" />
        <stop offset="1" stopColor="var(--f3)" />
      </linearGradient>
      <linearGradient id={`jlh-edge-${kind}`}>
        <stop offset="0" stopColor="var(--r3)" />
        <stop offset=".3" stopColor="var(--r2)" />
        <stop offset=".46" stopColor="var(--r1)" />
        <stop offset="1" stopColor="var(--r4)" />
      </linearGradient>
      {/* The edge, milled */}
      <path d="M-45-3V3A45 45 0 0 0 45 3V-3Z" fill={`url(#jlh-edge-${kind})`} />
      <clipPath id="jlh-mill"><path d="M-45-3V3A45 45 0 0 0 45 3V-3Z" /></clipPath>
      <path clipPath="url(#jlh-mill)" d="M-45 0A45 45 0 0 0 45 0" fill="none" stroke="var(--r4)" strokeWidth="7" strokeDasharray="1.300 2.400" strokeOpacity=".75" />
      <circle cy="-3" r="45" fill={`url(#jlh-rim-${kind})`} />
      <g transform="translate(0 -3)">
        <circle r="44.300" fill="none" stroke="var(--r1)" strokeWidth="1.400" strokeOpacity=".9" />
        {s ? (
          <>
            {/* The rim with its beads; on a coin of two metals the ring, and the step down to the middle */}
            <circle r="41.400" fill="none" stroke="var(--r4)" strokeWidth="1.900" strokeLinecap="round" strokeDasharray="0 3.613" strokeOpacity=".5" />
            <circle r={field + 1} fill="var(--r4)" fillOpacity=".8" />
            <circle cx=".6" cy=".8" r={field} fill={`url(#jlh-field-${kind})`} />
            <Relief>{s.art}</Relief>
            <g fontFamily="inherit" fontWeight="900" textAnchor="middle" letterSpacing="-1">
              <text x="-.3" y={s.two ? 23.1 : 28.8} fontSize={s.size} fill="var(--f1)" stroke="var(--f1)" strokeWidth="1.600" strokeLinejoin="round">{s.amount}</text>
              <text x=".7" y={s.two ? 24 : 29.6} fontSize={s.size} fill="var(--ink)">{s.amount}</text>
            </g>
            <path id={`jlh-arc-${kind}`} d={s.two ? 'M-32.800 0A32.800 32.800 0 0 1 32.800 0' : 'M-29.600 2A29.600 29.600 0 0 1 29.600 2'} fill="none" />
            <text fontFamily="inherit" fontSize={s.two ? 7.6 : 8} fontWeight="900" letterSpacing={s.name.length > 8 ? 0.6 : 1.8} textAnchor="middle" fill="var(--ink)" fillOpacity=".86">
              <textPath href={`#jlh-arc-${kind}`} startOffset="50%">{s.name}</textPath>
            </text>
          </>
        ) : (
          <>
            <circle r="40.900" fill="var(--r4)" fillOpacity=".55" />
            <clipPath id={`jlh-in-${kind}`}><circle r="39.800" /></clipPath>
            <circle r="39.800" fill="var(--f2)" />
            <g clipPath={`url(#jlh-in-${kind})`}>{FACE[kind]}</g>
            <circle r="39.300" fill="none" stroke="var(--ink)" strokeOpacity=".16" strokeWidth="1" />
          </>
        )}
        <path d="M-41.700-8.800A42.600 42.600 0 0 1-9.500-41.500" fill="none" stroke="var(--shine)" strokeWidth="2.600" strokeLinecap="round" />
        <path d="M-1.500-42.500A42.600 42.600 0 0 1 4-42.400" fill="none" stroke="var(--shine)" strokeWidth="2.600" strokeLinecap="round" />
      </g>
    </g>
  );
}
