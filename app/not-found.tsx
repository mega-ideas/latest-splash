import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';

import '@/styles/jade-status.css';

export const metadata: Metadata = { title: 'Page not found - Splashz' };

/** An address that leads nowhere: say so and offer the two ways on. */
export default function NotFound() {
  return (
    <main className="jd-status">
      <div className="jd-status-card">
        <div className="jd-status-brand">
          <Image src="/jade/splash-logo.png" alt="" width={32} height={32} />
          Splashz
        </div>
        <p className="jd-status-code" aria-hidden="true">404</p>
        <h1 className="jd-status-title">We could not find that page</h1>
        <p className="jd-status-text">The address may be mistyped, or the page has moved. Nothing was sent or changed.</p>
        <div className="jd-status-actions">
          <Link href="/dashboard" className="jd-status-btn">Go to Home</Link>
          <Link href="/" className="jd-status-btn is-quiet">Go to the front page</Link>
        </div>
      </div>
    </main>
  );
}
