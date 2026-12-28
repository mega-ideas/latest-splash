'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';

import { useLaunchScope } from '@/components/dashboard/CustodyPhaseContext';
import ScheduledPayments from '@/components/schedule/ScheduledPayments';
import TransferFlow from './TransferFlow';
import TransferTabs from './TransferTabs';

/**
 * Transfer has two tabs (./TransferTabs): a new payment (the five-step flow) and
 * Scheduled (the batches that fall due once, weekly or monthly, and the runs
 * they have made). The tab is in the address (?view=scheduled), so a notice can
 * open the Scheduled tab on the run it is about, and the back button works. On
 * a new payment the flow puts the tabs at the right of its step bar.
 */
export default function TransferHome() {
  return (
    <Suspense fallback={null}>
      <Tabs />
    </Suspense>
  );
}

function Tabs() {
  // An old link to ?view=scheduled opens a new payment where scheduling is not in the launch.
  const usdcOnly = useLaunchScope() === 'stablecoin';
  const view = useSearchParams().get('view') === 'scheduled' && !usdcOnly ? 'scheduled' : 'new';
  if (view === 'new') return <TransferFlow />;
  return (
    <div className="space-y-4">
      <div className="mx-auto w-full max-w-7xl">
        <TransferTabs view="scheduled" />
      </div>
      <ScheduledPayments />
    </div>
  );
}
