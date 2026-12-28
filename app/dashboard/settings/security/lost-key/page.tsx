import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

import LostKey from '@/components/security/LostKey';

/**
 * Lost or changed key: an owner who cannot sign any more gets a new key into the
 * wallet, and the other owners answer them here (components/security/LostKey.tsx).
 * The dashboard's layout resolves the session; every read and step on the page is
 * scoped to it by its route.
 */
export const dynamic = 'force-dynamic';

export default function LostKeyPage() {
  return (
    <div className="jd-sec mx-auto w-full max-w-3xl">
      <Link href="/dashboard/settings/security" className="jd-sec-back">
        <ArrowLeft aria-hidden="true" />
        Back to security
      </Link>
      <header className="jd-sec-top">
        <h1 className="dash-title">Lost or changed key</h1>
        <p className="jd-sec-desc">Get a new key into your business wallet, and the lost one out.</p>
      </header>
      <LostKey />
    </div>
  );
}
