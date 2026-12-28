import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import type { HomeNext } from '@/lib/dashboard/home-next';

/** The one thing to do next (lib/dashboard/home-next.ts). Styles: styles/jade-home.css. */
export default function NextUp({ next }: { next: HomeNext | null }) {
  if (!next) return null;
  return (
    <section className="jd-home-next" aria-label="Do this next">
      <div className="min-w-0">
        <p className="jd-home-next-kicker">Do this next</p>
        <h2>{next.title}</h2>
        <p>{next.detail}</p>
      </div>
      <Link href={next.href} className="jd-btn jd-btn-dark">
        {next.action}
        <ArrowRight size={18} aria-hidden="true" />
      </Link>
    </section>
  );
}
