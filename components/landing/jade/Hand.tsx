import { useEffect, useState, type RefObject } from 'react';

const ink = { stroke: 'var(--jl-ink)', strokeWidth: 2.6, strokeLinejoin: 'round', strokeLinecap: 'round' } as const;

/**
 * A hand that taps the one thing to press next: one finger out, three folded,
 * the thumb, and the sleeve it comes from. Put it inside a button that has
 * data-guide. Decorative: the button already says what it does.
 */
export default function Hand() {
  return (
    <span className="jln-hand" aria-hidden>
      <svg viewBox="0 0 52 62">
        <g transform="rotate(-14 26 40)">
          {/* The sleeve and its cuff */}
          <path d="M18.5 52h23.5l1.5 12h-26.5Z" fill="var(--jl-teal)" {...ink} />
          {/* The hand */}
          <path
            d="M16.4 30V7.6a4.7 4.7 0 0 1 9.4 0V22.4a4.3 4.3 0 0 1 8.6.5v1.6a4.1 4.1 0 0 1 8.2.7v2a3.8 3.8 0 0 1 7.4 1.3v8.5c0 6-2.3 9-4.8 12.5H20.6c-1.8-4.2-5.8-7.7-9.9-13.3-2.2-3 .2-7.2 3.6-6.4 1 .2 1.6.7 2.1 1.3Z"
            fill="var(--skin-1)"
            {...ink}
          />
          <path d="M25.8 23.5v8M34.4 25.5v6.5M42.6 27.7v5" fill="none" {...ink} strokeWidth="2.2" />
          <path d="M19 9.2V7.9a2.1 2.1 0 0 1 4.2 0v1.3Z" fill="var(--iso-white)" fillOpacity=".75" />
          <rect x="16.6" y="48.5" width="27.6" height="8" rx="2.6" fill="var(--iso-white)" {...ink} />
          <circle cx="38.5" cy="52.5" r="1.7" fill="var(--jl-gold)" stroke="var(--jl-ink)" strokeWidth="1.2" />
        </g>
      </svg>
    </span>
  );
}

/** True once the element has been fully on the screen for `ms`: the reader has had time to read what stands around it. */
export function useRead(ref: RefObject<HTMLElement | null>, ms: number) {
  const [read, setRead] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || read) return;
    let t = 0;
    const io = new IntersectionObserver(
      ([e]) => {
        window.clearTimeout(t);
        if (e.isIntersecting) t = window.setTimeout(() => setRead(true), ms);
      },
      { threshold: 1 },
    );
    io.observe(el);
    return () => {
      window.clearTimeout(t);
      io.disconnect();
    };
  }, [ref, ms, read]);
  return read;
}
