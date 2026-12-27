'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';

import StepReceipts from '@/components/batch/StepReceipts';
import StepReceipt from '@/components/transfer/StepReceipt';
import { HistoryHeader } from './HistoryPage';

function Back() {
  return (
    <Link href="/dashboard/history" className="jd-hx-back">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      History
    </Link>
  );
}

/**
 * One payment's receipt, opened from History (design: Dashboard-History,
 * receipt): the same card Transfer shows when a payment is made, with the
 * ways to share it beside it on a wide screen. The reference names a payment
 * of the signed-in person's business; another business's reads as absent
 * (404), and the card says so.
 */
export function PaymentReceiptPage({ refId }: { refId: string }) {
  const router = useRouter();
  return (
    <div className="jd-hx mx-auto w-full max-w-6xl space-y-5">
      <HistoryHeader />
      <section aria-label="Receipt" className="dash-block jd-hx-card">
        <Back />
        <div className="jd-hx-rc">
          <StepReceipt refId={refId} onNew={() => router.push('/dashboard/transfer')} />
        </div>
      </section>
    </div>
  );
}

/** A batch's receipts: one for each payment, and the totals. */
export function BatchReceiptPage({ batchId }: { batchId: string }) {
  const router = useRouter();
  return (
    <div className="jd-hx mx-auto w-full max-w-6xl space-y-5">
      <HistoryHeader />
      <section aria-label="Batch receipts" className="dash-block jd-hx-card">
        <Back />
        <StepReceipts batchId={batchId} onNew={() => router.push('/dashboard/batch')} />
      </section>
    </div>
  );
}
