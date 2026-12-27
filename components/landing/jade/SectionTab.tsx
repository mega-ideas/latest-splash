'use client';

import { useNow } from './useNow';

/**
 * The tab on the left edge, on wide windows (Sky, 26 Dec 2026). It says Product;
 * when the page goes on, Product goes down the edge and How it works comes up
 * in its place, and the other way round. On smaller windows each section keeps
 * its own name above its heading (SideName). Decorative: the headings say the same.
 */
export default function SectionTab() {
  const { id } = useNow();
  const [product, how] = [id === 'product', id === 'how'];
  return (
    <span className="jln-tab" data-from={product || how ? undefined : 'edge'} aria-hidden>
      <span className="jln-name-in" data-big data-here={product || undefined} data-under={how || undefined} data-off={(!product && !how) || undefined}>
        Product
      </span>
      <span className="jln-name-in" data-here={how || undefined} data-under={product || undefined} data-off={(!product && !how) || undefined}>
        How it works
      </span>
    </span>
  );
}
