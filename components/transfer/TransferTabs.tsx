'use client';

import Link from 'next/link';

import { useLaunchScope } from '@/components/dashboard/CustodyPhaseContext';

const TABS = [
  { id: 'new', label: 'New payment', href: '/dashboard/transfer' },
  { id: 'scheduled', label: 'Scheduled', href: '/dashboard/transfer?view=scheduled' },
] as const;

/**
 * Transfer's two tabs: a new payment (the five-step flow) and Scheduled (the
 * batches that fall due once, weekly or monthly). The tab is in the address, so
 * a notice can open the Scheduled tab on the run it is about, and the back
 * button works. On a new payment the tabs sit at the right of the step bar
 * (components/dashboard/JadeStepper.tsx); on Scheduled, above the page.
 */
export default function TransferTabs({ view, className = '' }: { view: 'new' | 'scheduled'; className?: string }) {
  // Scheduled payments are not in the USDC-only launch, and one tab is no choice.
  if (useLaunchScope() === 'stablecoin') return null;
  return (
    <nav aria-label="Payments" className={`jd-seg ${className}`}>
      <ul>
        {TABS.map((tab) => {
          const on = tab.id === view;
          return (
            <li key={tab.id}>
              <Link href={tab.href} aria-current={on ? 'page' : undefined} className="jd-seg-btn">
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
