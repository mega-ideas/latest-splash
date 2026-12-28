'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

/** The contents of a long page: a list that follows the reader on a laptop, one short bar that opens on a phone. */
export default function Contents({ items }: { items: { id: string; title: string }[] }) {
  const [now, setNow] = useState(items[0].id);
  const sheet = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const seen = new Set<string>();
    const watch = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) seen.add(e.target.id);
          else seen.delete(e.target.id);
        }
        const first = items.find((i) => seen.has(i.id));
        if (first) setNow(first.id);
      },
      { rootMargin: '-160px 0px -55% 0px' },
    );
    for (const i of items) {
      const el = document.getElementById(i.id);
      if (el) watch.observe(el);
    }
    return () => watch.disconnect();
  }, [items]);

  const list = (
    <ol>
      {items.map((i) => (
        <li key={i.id}>
          <a
            href={`#${i.id}`}
            aria-current={i.id === now ? 'location' : undefined}
            onClick={() => {
              if (sheet.current) sheet.current.open = false;
            }}
          >
            {i.title}
          </a>
        </li>
      ))}
    </ol>
  );

  return (
    <>
      <nav className="jp-toc" aria-label="On this page">
        <p>On this page</p>
        {list}
      </nav>
      <details ref={sheet} className="jp-jump">
        <summary>
          <b>Jump to</b>
          <span>{items.find((i) => i.id === now)?.title}</span>
          <ChevronDown size={20} aria-hidden />
        </summary>
        <nav aria-label="On this page">{list}</nav>
      </details>
    </>
  );
}
