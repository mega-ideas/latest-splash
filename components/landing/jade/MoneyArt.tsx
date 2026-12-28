import type { CSSProperties, ReactNode } from 'react';

/*
 * The two coins from somebody's pocket (Sky, 27 Dec 2026), drawn by us after the
 * real ones. The golden United States dollar: the Statue of Liberty from the
 * chest up, the torch over the edge of the field, $1, and the country round it.
 * The one euro: silver in a gold ring, the big 1, the map of Europe, EURO, and
 * twelve stars on six lines. The European Union lets its side of the coin be
 * drawn flat (Official Journal 2001/C 318/03); the dollar's design is a work of
 * the United States government. The metals are in styles/jade-hero.css.
 */

/** Struck into metal: its dark side, its light side, its face. */
const Relief = ({ children, by = 1 }: { children: ReactNode; by?: number }) => (
  <>
    <g transform={`translate(${0.8 * by} ${by})`} fill="var(--f4)" stroke="var(--f4)" strokeWidth={1.5 * by} strokeLinejoin="round">{children}</g>
    <g transform={`translate(${-0.7 * by} ${-0.8 * by})`} fill="var(--f1)" stroke="var(--f1)" strokeWidth=".300">{children}</g>
    <g fill="var(--f5)">{children}</g>
  </>
);
/** A line cut into the metal. */
const CUT = { fill: 'none', stroke: 'var(--f4)', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
/** The letters of a coin: capitals with feet, like the ones on the real coins. */
const ROMAN = { fontFamily: "'Times New Roman', Times, serif", fontWeight: 700 };

/** A ring pressed into the metal, with the light on its lower lip. */
const Groove = ({ r, w = 1 }: { r: number; w?: number }) => (
  <g fill="none" strokeWidth={w}>
    <circle cx=".35" cy=".45" r={r} stroke="var(--r1)" strokeOpacity=".9" />
    <circle r={r} stroke="var(--r4)" strokeOpacity=".7" />
  </g>
);

const ROBE = 'M-5 10.200C-3 6.900-.500 5.200 3.500 4.400L8.500 4.800C12 7 16.500 6.500 20 3.800 25 3.600 29 6.500 31 12L34 42H-4.500C-3.600 34-3.400 28-3.900 22-4.200 17.500-4.800 14-5 10.200Z';
const ARM = 'M-16.800-20.200-11.600-21C-9-15-5.500-10-1.500-6 1.500-2.500 3.800 1 5 5L-4 12.500C-7.500 8-10 2-11.500-4-12.800-9.500-14.500-15-16.800-20.200Z';
const FACE = 'M4.700-9.500C4.100-7.800 4.400-6.700 3.800-5.200 3.400-3.800 4-1.800 4.500.200 5 2.400 6.500 4.500 8.700 4.700 11.300 4.800 14.600 2.200 16.500-1.200 18-4 18.400-7.500 17.500-11Z';
const HAIR = 'M16-11.500C19.500-12.500 22.500-10.800 24-7.700 26-4 26.300-.300 24.600 2.300 23.100 4.600 20.300 5.600 17.700 4.900 16.200 3.500 15.900 1.300 16.300-.900 17.500-4 17.200-8 16-11.500Z';
const NECK = 'M9.500 4C12.500 3.600 15 1.200 16.500-1L20.500 5.500 10.500 9.500Z';
const CROWN = 'M3.900-8.800C3.400-13.500 8-16.700 13.500-16.500 18.500-16.300 22-13.500 22.700-9.300L20.300-8.300C16.500-12 9-12 5.600-7.700Z';
const RAYS = 'M4.100-11.200-3.600-10.600 3.900-8.800ZM5.400-14.200-2.300-21.500 4.300-12.200ZM10-16.300 6.800-24.800 7.700-15.500ZM15-16.500 16.200-24.600 12.500-16.600ZM20-14.200 24.600-19.800 17.800-15.700ZM22.700-10.500 29.600-12.600 22-12.300Z';
const TORCH = 'M-19.200-20.500C-19.300-18-18.900-15.500-18.300-13L-17.800-8.800-16.300-7.600-14.700-8.800-14.100-13.500C-13.500-16.500-13.200-19-13.300-21.500ZM-21-26.500C-20.800-23.500-19.500-21.500-18.500-20.500H-13.900C-12.600-22-11.600-24-11.300-26.500ZM-23-31.500H-9.300L-10.200-26.500H-22Z';
const FLAME = 'M-22-32C-23.200-34-21.500-35.200-20.500-36.500-20.500-35.200-19.500-35-18.900-35.700-18-37-17-39.300-12.500-39.200-14-38.300-13.800-37.400-12.500-37.400-11-37.500-9.600-37.900-7.700-36.600-9.200-36.200-8.800-35.200-9.200-34.200-9.500-33.300-10-32.700-10.200-32Z';
const TABLET = 'M31 .400 37.800 1.600 34.200 25.500 27.300 28.500Z';

/** The one dollar coin of the United States. */
export const Dollar = () => (
  <>
    <Groove r={39.7} />
    <Groove r={32.4} />
    <g fontSize="7.300" {...ROMAN} letterSpacing=".720">
      {[['M-9.900 32.300A33.800 33.800 0 0 1-25.600-22', 'UNITED STATES'], ['M-5.900-33.300A33.800 33.800 0 0 1 33.700-2', 'OF AMERICA']].map(([d, words], k) => (
        <g key={words}>
          <path id={`jlh-usd-${k}`} d={d} fill="none" />
          <text transform="translate(-.450 -.500)" fill="var(--f1)"><textPath href={`#jlh-usd-${k}`}>{words}</textPath></text>
          <text fill="var(--ink)"><textPath href={`#jlh-usd-${k}`}>{words}</textPath></text>
        </g>
      ))}
    </g>
    <g fontSize="22" {...ROMAN} letterSpacing="-.500" textAnchor="middle">
      <text x="-17.300" y="17.400" fill="var(--f1)" stroke="var(--f1)" strokeWidth="1.200">$1</text>
      <text x="-16.600" y="18.200" fill="var(--ink)">$1</text>
    </g>
    <clipPath id="jlh-usd-in"><circle r="39.300" /></clipPath>
    <g clipPath="url(#jlh-usd-in)">
      <Relief>
        <path d={ROBE} /><path d={TABLET} />
      </Relief>
      <Relief>
        <path d={RAYS} /><path d={ARM} /><path d={NECK} />
      </Relief>
      <g style={{ '--f5': 'var(--f3)' } as CSSProperties}><Relief by={0.8}><path d={HAIR} /></Relief></g>
      <g style={{ '--f5': 'var(--f1)' } as CSSProperties}><Relief by={0.8}><path d={FACE} /></Relief></g>
      <Relief by={0.7}>
        <path d={CROWN} /><g transform="translate(.600 2.600)"><path d={TORCH} /><path d={FLAME} /></g><path d="M-20-20.800C-20.500-18-18.500-16-16-16.200-13.500-16.500-11.500-18.500-11.600-21.500-14-23-18-23-20-20.800Z" /><path d="M29 10.500C31.500 8.500 35.500 9.500 36 12.500 36.500 16 34 19 31 18.500 28.500 18 27.500 13 29 10.500Z" />
      </Relief>
      <path d="M-2.500 12C-1 20-.500 30-1.500 41M2 9C4 18 4.500 30 3 41M7 8C10 16 12 24 9 41M12 8.500C15 14 20 17 17.500 25 16 31 17.500 36 18 41M17.500 8C20 12 25 14 24 21 23.500 27 26 33 25 40M24 6.500C26 9 27.500 11 28 14M-9-7C-6-1-3 4 0 7.500" {...CUT} strokeOpacity=".7" strokeWidth="1.300" />
      <path d="M19.300-9.500C21.500-6 22-2 20 2.500M22.300-8C24.300-4.500 24.300-1.500 22.700 1.700M12-15.500V-12.500M8.500-14.800 9-12M16-15.300 15.500-12M19.500-13.300 18.500-10.700M-19-30C-18.500-32.500-16.500-32-15.500-34.800M-14.500-30C-14.500-32-12.500-32-11.500-33.500M-18.900-27.400V-24.900M-15.600-27.400V-24.900M-12.200-27.400V-24.900M30.500 12.500 33.500 12M30.500 15 33.500 14.500" {...CUT} strokeOpacity=".8" strokeWidth=".900" />
      {/* The brows, the eyes, the nose, the mouth, the cheek in shadow */}
      <path d="M5.200-7.200C6-7.900 7-7.900 7.900-7.300M10.300-7.300C11.600-8.100 13.300-8 14.500-7M5.700-5.700H7.500M10.800-5.500C11.700-6 12.700-6 13.600-5.400M8.700-7.100C8.300-5 7.600-3.500 7.200-2.200 7.900-1.600 8.700-1.600 9.400-2M6.600.700C7.700.200 9.200.200 10.500.300M7.400 1.800C8.200 2.100 9 2 9.700 1.700" {...CUT} strokeWidth=".750" />
      <path d="M16-9C16.500-5 14.500-1.500 11.500.800 10.800 2.300 9.800 3.500 8.700 4.300 11.800 4.500 14.700 2 16.300-1.200 17.600-3.800 17.800-6.500 17.300-9Z" fill="var(--f2)" fillOpacity=".85" />
    </g>
  </>
);

/** Europe, as it lies on the coin: the mainland, and seven islands. */
const EUROPE =
  'M22-24.8 20.3-23.2 18.8-21.9 17.5-20 16.8-17.7 15.8-15.6 13.5-14.2 12.5-12.5 12.5-10.1 13.4-8.8 14.4-9 15.7-10.3 16.2-9.6 16.8-6.9 17.3-5.6 18.2-5.7 19.3-6.7 19.8-8.2 20-9.8 20.8-11.2 19.7-12.4 19.9-14.2 21.1-15.9 21.6-18.1 22.7-18.6 23.3-17.7 22-15.3 21.9-13.2 23.2-11.5 24.9-12.3 27.3-12.5 26.3-11.6 23.9-10.9 23.8-9.9 24.5-8.5 23-8.5 22.6-6.7 22.4-5.3 21.1-4.9 19.7-4.6 18-3.9 15.9-3.9 15.6-6.1 15.6-8.2 14.2-7.6 14-5.8 14.3-3.9 13-3.4 11.6-3.2 10.7-1.8 9.5-.9 8.7-0 7.3 .7 6.3 .3 5.9 1.5 3.4 1.3 4.9 3 5.6 4.7 4.9 7.6 2.7 7.3-1 6.1-1.9 7.2-2.1 9.1-3.2 11.5-3.2 13.7-1.1 14.4-.5 15.7 2.9 15.4 4.7 14.5 5.4 13.4 5.2 12.4 6.4 11.2 8.7 10 8.8 8.6 10.5 8.6 12.7 8.2 13.9 7.6 15 8.3 15.7 10 16.9 11 18.6 12 20.1 12.9 20.1 15.2 20.9 14.6 21.4 13.7 20.9 12.4 22.5 12.6 21.1 11.5 20.1 10.6 18.4 9.6 17.8 8.4 16.8 7.4 17 6.4 18 6.3 18.7 6.6 19.4 8 21 9.1 22.8 10.2 23.4 12.2 25 13.8 25.4 15.3 27 16.2 27.3 14.9 28 14.6 26.9 13.3 26.5 11.8 27.9 10.9 29.7 10.6 31.8 9.8 30.8 9 30.3 7.2 30.9 5.5 31.9 3.3 33.8 3.2 35.1 4.6 36.7 3.3 37.4 .8 42.6-1.5 30.9-24.1 25.4-23.6 23.3-24.7ZM3.3-.8 5.3-1.1 8.6-1 8.3-1.8 9.1-2.7 8.2-3.4 8.1-4.9 7.4-6 7.3-7.2 6.6-7.5 7.7-9.1 6.4-9.5 7.2-10.4 6.1-10.7 5-9 4.8-7.1 6-6 6-4.4 4.9-4.3 4.8-3.3 4-2.7 5.5-1.9 4.4-1.7ZM3.9-4.9 4.5-6.1 3.6-7.2 2.5-6.3 1.4-6.2 1.6-5.2 .4-4 2-3.3 3.3-3.4ZM17.1 15.2 19.9 14.9 19.6 16.7ZM13.2 11.7 14.4 11.6 14.3 13.8 13.3 14ZM13.7 9.8 14.3 9.4 14.3 10.8 13.7 10.9ZM28 17.4 30.5 17.2 30.4 17.7 28 17.8Z';
const ONE = 'M-5.300-28C-10.500-23.500-16.500-20.300-24.300-18.900L-24-17.200-16.300-18.200C-14.900-18.200-14.600-17.300-14.900-15.700L-19.800 9.500C-20.700 14.200-23 15.700-30.300 16.300L-30.600 18H-5.400L-5.200 16.300C-10.400 15.800-12 14.200-11.200 9.700Z';
const EURO = 'M6.200 1.600H13L12.600 3.800H12L11.600 2.900H9.400L9 5H10.700L11.100 4.400H11.600L11 7.400H10.500L10.300 6.500H8.700L8.200 9H10.700L11.500 8H12.100L11.500 10.300H4.800L4.900 9.600 5.800 9.300 7 2.700 6.100 2.300ZM14.400 1.600H18L17.900 2.300 17 2.700 16.200 7C15.900 8.500 16.500 9.200 17.600 9.200 18.900 9.200 19.600 8.400 19.900 7L20.700 2.700 19.800 2.300 19.900 1.600H22.700L22.600 2.300 21.800 2.700 21 7.100C20.600 9.300 19.300 10.500 17.200 10.500 14.800 10.500 13.700 9.200 14.100 7L14.900 2.700 14.200 2.300ZM24.300 1.600H28.300C30.300 1.600 31.200 2.600 30.900 4.200 30.700 5.400 29.900 6.200 28.700 6.500L30.200 9.300 31 9.600 30.900 10.300H28.600L26.800 6.800H26.200L25.700 9.300 26.500 9.600 26.400 10.300H22.800L22.900 9.600 23.700 9.300 24.900 2.700 24.200 2.300ZM26.900 2.800 26.400 5.600H27.300C28.400 5.600 29 5.100 29.100 4.200 29.300 3.200 28.900 2.800 27.900 2.800ZM36.700 1.400C39.300 1.400 40.700 3 40.200 5.700 39.700 8.700 37.800 10.500 35.200 10.500 32.600 10.500 31.300 8.900 31.800 6.200 32.300 3.200 34.100 1.400 36.700 1.400ZM36.500 2.700C35.100 2.700 34.200 3.900 33.800 6.100 33.500 8.100 34 9.200 35.400 9.200 36.800 9.200 37.800 8 38.100 5.800 38.500 3.800 37.900 2.700 36.500 2.700Z';
const STAR = 'M0-2.100.500-.650 2-.650.800.250 1.250 1.700 0 .820-1.250 1.700-.800.250-2-.650-.500-.650Z';
/** Six lines, each with a star over it and a star under it, on the ring. */
const LINES = [15.4, 19, 22.6, 26.2, 29.8, 33.2].map((x) => [x, Math.sqrt(36.4 ** 2 - x ** 2)]);

/** The common side of the one euro coin. */
export const Euro = () => (
  <>
    <Groove r={42} w={1.2} />
    <circle r="33" fill="var(--r4)" fillOpacity=".75" />
    <circle cx=".300" cy=".400" r="32.300" fill="url(#jlh-field-eur)" />
    <g fill="none" stroke="var(--f4)" strokeWidth=".950" strokeOpacity=".85">
      <path d={LINES.map(([x, y], k) => `M${x}${-y - 5}V${-y - 3}M${x}${-y + 3}V${-y + 13 - k * 0.8}M${x} ${y - 13 + k * 0.8}V${y - 3}M${x} ${y + 3}V${y + 5}`).join('')} />
    </g>
    <clipPath id="jlh-eur-in"><circle r="32.300" /></clipPath>
    <g clipPath="url(#jlh-eur-in)">
      <path d={EUROPE} transform="translate(.700 .900)" fill="var(--f4)" stroke="var(--f4)" strokeWidth=".900" strokeLinejoin="round" />
      <path d={EUROPE} fill="var(--f3)" stroke="var(--f1)" strokeWidth=".350" />
    </g>
    {LINES.flatMap(([x, y]) => [-y, y].map((v) => (
      <g key={`${x}${v}`} transform={`translate(${x} ${v})`}>
        <path d={STAR} transform="translate(.350 .450)" fill="var(--r4)" stroke="var(--r4)" strokeWidth=".900" strokeLinejoin="round" />
        <path d={STAR} fill="var(--r1)" />
      </g>
    )))}
    <path d={ONE} transform="translate(.900 1.100)" fill="var(--ink)" stroke="var(--ink)" strokeWidth="2.200" strokeLinejoin="round" />
    <path d={ONE} fill="var(--f1)" stroke="var(--ink)" strokeWidth=".900" strokeLinejoin="round" />
    <path d={EURO} transform="translate(.250 .300)" fill="var(--ink)" stroke="var(--ink)" strokeWidth="1.700" strokeLinejoin="round" />
    <path d={EURO} fill="var(--f1)" fillRule="evenodd" />
  </>
);
