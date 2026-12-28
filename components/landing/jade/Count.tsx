import { useEffect, useRef, useState } from 'react';

import { formatUsdc } from '@/lib/fees/copy';

/** A sum that counts to its new value. React writes only the first one; the rest goes straight to the page. */
export default function Count({ value, still, wait = 700, ms = 800 }: { value: bigint; still: boolean; wait?: number; ms?: number }) {
  const [first] = useState(() => formatUsdc(value));
  const el = useRef<HTMLSpanElement>(null);
  const shown = useRef(Number(value / 10_000n));
  useEffect(() => {
    const to = Number(value / 10_000n);
    const from = shown.current;
    const put = (cents: number) => {
      shown.current = cents;
      if (el.current) el.current.textContent = formatUsdc(BigInt(cents) * 10_000n);
    };
    // Down again only happens when a new story starts, so there is nothing to watch.
    if (still || to <= from) return put(to);
    let frame = 0;
    let start = 0;
    const tick = (now: number) => {
      start ||= now;
      const t = Math.min(1, Math.max(0, (now - start - wait) / ms));
      put(Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, still, wait, ms]);
  return <span ref={el}>{first}</span>;
}
