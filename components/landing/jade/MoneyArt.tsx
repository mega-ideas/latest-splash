/*
 * What is struck on the coins of the hero's sentence (Sky, 27 Dec 2026): one
 * sign for each country, in the middle of a coin, above the amount. Every shape
 * takes its colour from the group round it, so it can be drawn three times: the
 * light side, the dark side and the face. CUT is a line cut into it.
 */
const mirror = (d: string) => (
  <>
    <path d={d} />
    <path d={d} transform="scale(-1 1)" />
  </>
);
const CUT = { fill: 'none', stroke: 'var(--f4)', strokeOpacity: 0.85, strokeWidth: 1.3, strokeLinecap: 'round' as const };

/** The United States: an eagle with its wings spread, and a shield. */
export const Eagle = () => (
  <g transform="translate(0 -4) scale(.8)">
    {mirror('M3-8C9-19 20-23 33-19 33-14 31-10.500 28.500-8.500 30-6 28.500-3 25.500-1.500 26 1 24 4 20.500 4.500 20.500 7.500 17 9.500 13.500 8.500 11.500 11.500 7 12 4 9Z')}
    <path d="M-5.500 9H5.500L10 20 4.500 18.500 0 21.500-4.500 18.500-10 20Z" />
    <path d="M3.500-9C5-14 4.500-20.500-.500-21.500-4.500-22-7-20-10.500-17.500-7-17-5-16.500-4.300-14.500-3.500-12-4.500-10-5-8Z" />
    <path d="M-7.500-8H7.500V3C7.500 8.500 3 11.500 0 13-3 11.500-7.500 8.500-7.500 3Z" />
    <path d="M-7.500-3.500H7.500M-3.800-3.500V10M0-3.500V12M3.800-3.500V10M12-12 28-14M13-6.500 26-7M12.500-1 21.500.500M-12-12-28-14M-13-6.500-26-7M-12.500-1-21.500.500" {...CUT} />
  </g>
);

/** Malaysia: a keris, its blade in waves, lying on its sheath. */
export const Keris = () => (
  <g transform="translate(0 -5) scale(1.08)">
    <g transform="rotate(-58) translate(0 1)">
      <path d="M-2.800 25V-13H2.800V25L0 27.500Z" />
      <path d="M-10.500-15.500C-8-21 5-20.500 11.500-18 9-13.500 5.500-12 3.500-11.500H-3.500C-6-12-9.500-12.500-10.500-15.500Z" />
    </g>
    <g transform="rotate(50) translate(0 2.500)">
      <path d="M.400-29C5.500-24.500-1.500-20.500 3-16 7-12-.500-8.500 3-4 5.500-.500 3.800 3 4.200 6.500H-4.200C-3.500 2.500-6.500 0-3.600-4.500-.800-9-7-13-3-18 .500-22-2.500-24.500 .400-29Z" />
      <path d="M-10 7H9L5 11.800H-4.800Z" />
      <path d="M-2.500 12H2.700C2.700 16 8.800 17 8.400 22.500 8.100 27.500 2.500 30-1.800 28.200 1.400 26 1.600 23 -.400 20.500-2.600 17.800-3 15.500-2.500 12Z" />
      <path d="M.600-23C2.500-20-1.500-17.500 .600-14 2.500-11-2-8.500 0-4 1.200-1.500 0 2 .200 5" {...CUT} />
    </g>
  </g>
);

/** Singapore: the Merlion, a lion's head on a fish, with water from its mouth. */
export const Merlion = () => (
  <g transform="translate(3 -6) scale(.9)">
    {/* the tail, and the body with its scales */}
    <path d="M9 19C14 21 18.500 19 19.500 14 22 18 24 18.500 27 17.500 25 23 20 26 14 25.500 9.500 25 8 22.500 9 19Z" />
    <path d="M-5-6C8-8 15 0 15.500 9.500 16 19 9 25.500-.500 25-8.500 24.500-12.500 18-10 11-8 5.500-5 2-5-6Z" />
    {/* the head: a mane of six locks, the face, the jaw */}
    <path d="M-3-22C0-26 6-26 8-22.500 13-24 17-19.500 15-15.500 19-13 18.500-7.500 14.500-6 15.500-1.500 11 1.500 7.500-.500 4.500 2.500-1 1-2.500-3L-6.500-3.500C-9.500-4-10-6-8.500-7.500L-12.500-9.500C-13.500-13-11.500-15-9.500-15.500-9-19-6.500-21.500-3-22Z" />
    <path d="M-11.500-6C-17.500-5-21.500 1-21.500 9" fill="none" strokeWidth="2.800" strokeLinecap="round" />
    <path d="M1-19C-2-15.500 0-11.500 3.500-10.500 1-7.500 1.500-4 4.500-2.500M8-18.500C5-15 7-11.500 11-11 8.500-8.500 9-6 11-4.500M-5.500-13.500H-5.480" {...CUT} strokeWidth="1.900" />
    <path d="M-5 6C-2.500 9 .500 9 3 6 5.500 9 9 9 12 5.500M-8 13C-5.500 16-2 16 .500 13 3.500 16 7.500 16 10.500 13M-6.500 20C-4 22 0 22 2.500 19.500 5 22 8 21.500 10.500 19.500" {...CUT} strokeWidth="1.500" />
  </g>
);

/** Indonesia: an oil palm. */
export const Palm = () => (
  <g transform="translate(0 -9)">
    {mirror('M0-2C2-12 9-17 17-15.500 12-14 9.500-11 8-7.500 13-9.500 19-7 21-1.500 16.500-4 12-4.200 8.500-2.500 12-.500 14.500 3.500 14 8 10.500 3.500 6 .500 0 0Z')}
    <path d="M-2.500-2C-5-10-4-16 0-20.500 4-16 5-10 2.500-2Z" />
    <path d="M-2.600-1H2.600L3.600 15H-3.600Z" />
    <path d="M-3 4 3 5.500M-3.200 8.500 3.200 10M0-16V-4M4-5C7-9 10-12 13-13.500M-4-5C-7-9-10-12-13-13.500" {...CUT} />
  </g>
);

/** Thailand: the tall tower of a riverside temple, step on step. */
export const Prang = () => (
  <g transform="translate(0 -10)">
    <path d="M0-20 1.400-14.500C4-11 4.600-6 4.800-2H-4.800C-4.600-6-4-11-1.400-14.500Z" />
    <path d="M-7-2H7L8.500 3H-8.500ZM-10.500 4H10.500L12.500 9H-12.500ZM-15 10H15L17 15H-17Z" />
    {mirror('M15.500-7 16.500-3C18-1 18.300 1 18.400 3H20L21 9H11L12 3H13C13.200 1 13.500-1 14.600-3Z')}
    <path d="M-3.800-6H3.800M-2.800-10.500H2.800M-3 2.500V-1M3 2.500V-1M-4 8.500V5M0 8.500V5M4 8.500V5M-9 14.500V11M-4.500 14.500V11M0 14.500V11M4.500 14.500V11M9 14.500V11" {...CUT} />
  </g>
);

/** The Philippines: the sun with eight rays, and three stars. */
const star = 'M0-5 1.300-1.700 4.800-1.500 2.100.700 3 4 0 2.100-3 4-2.100.700-4.800-1.500-1.300-1.700Z';
export const SunStars = () => (
  <g transform="translate(0 -9)">
    <circle r="7.500" />
    {Array.from({ length: 8 }, (_, k) => <path key={k} transform={`rotate(${k * 45})`} d="M-1.700-9.200-2.500-16.500-.600-15.500 0-19 .600-15.500 2.500-16.500 1.700-9.200Z" />)}
    {[[-23, 12], [23, 12]].map(([x, y]) => <path key={x} transform={`translate(${x} ${y})`} d={star} />)}
  </g>
);
