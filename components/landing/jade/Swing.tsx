import type { CSSProperties, ReactNode } from 'react';

import { INK, line } from './kit';

const f = (v: number) => v.toFixed(2);
/** A slice of the door that lies n in front of the wall, so what stands on the door turns with it. */
export const Out = ({ n, children }: { n: number; children: ReactNode }) => (
  <g className="jln-door-out" style={{ '--n': n } as CSSProperties} transform={`matrix(.866 .5 0 1 ${f(-0.866 * n)} ${f(0.5 * n)})`}>
    {children}
  </g>
);

/**
 * A steel door on a hinge, w wide, h tall, n thick, for a wall that looks left.
 * Its hinge is on the left, its top left corner at 0, 0. How far it is open is
 * --o; each face works out where it lies from that (styles/jade-landing-next.css).
 * The front is plain: a panel, and a recess to pull it by. No bolts, no lock:
 * the light beside it says whether it is shut (Sky, 26 Dec 2026). `children`
 * lie on the front and turn with it.
 */
export default function Swing({ w, h, n, children }: { w: number; h: number; n: number; children?: ReactNode }) {
  const [a, b] = [w * 0.09, w * 0.045];
  return (
    <g className="jln-door" style={{ '--w': w } as CSSProperties}>
      <g className="jln-door-in" opacity="0">
        <rect width={w} height={h} fill="var(--steel-3)" {...line} strokeWidth="1.300" />
        <rect x={a} y={a} width={w - 2 * a} height={h - 2 * a} rx={b} fill="var(--steel-2)" stroke={INK} strokeOpacity=".5" strokeWidth="1" />
        <path d={`M${a * 2.2} ${a * 2.4}H${w - a * 2.2}M${a * 2.2} ${h - a * 2.4}H${w - a * 2.2}`} stroke={INK} strokeOpacity=".22" strokeWidth={b} strokeLinecap="round" />
      </g>
      <g className="jln-door-top" transform="matrix(.866 .5 -.866 .5 0 0)">
        <rect width={w} height={n} fill="var(--steel-1)" {...line} strokeWidth="1.100" />
      </g>
      <g className="jln-door-edge" transform={`matrix(-.866 .5 0 1 ${f(0.866 * w)} ${f(0.5 * w)})`}>
        <rect width={n} height={h} fill="var(--steel-3)" {...line} strokeWidth="1.100" />
      </g>
      <Out n={n}>
        <rect width={w} height={h} fill="var(--steel-2)" {...line} strokeWidth="1.300" />
        <rect width={w} height={h} fill="url(#jl-iso-fall)" opacity=".6" />
        <rect x={a} y={a} width={w - 2 * a} height={h - 2 * a} rx={b} fill="var(--steel-1)" stroke={INK} strokeOpacity=".6" strokeWidth="1" />
        <rect x={w - a * 3.1} y={h * 0.3} width={a * 1.15} height={h * 0.4} rx={a * 0.57} fill="var(--steel-3)" stroke={INK} strokeOpacity=".75" strokeWidth="1" />
        {children}
      </Out>
    </g>
  );
}
