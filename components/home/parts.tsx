'use client';

import { RefreshCw } from 'lucide-react';

import type { PaymentStatus } from '@/lib/dashboard/home';
import { cn } from '@/lib/utils';

/**
 * The small parts Home's desktop and phone layouts share, so they cannot drift.
 * Their colours live in styles/jade-home.css (the Jade handoff, 19 Dec 2026).
 */

const STATUS_STYLE: Record<PaymentStatus, { label: string; className: string }> = {
  settled: { label: 'Settled', className: 'jd-pill-ok' },
  on_the_way: { label: 'On the way', className: 'jd-pill-info' },
  failed: { label: 'Failed', className: 'jd-pill-bad' },
  expired: { label: 'Expired', className: 'jd-pill-wait' },
};

export function PaymentPill({ status }: { status: PaymentStatus }) {
  const style = STATUS_STYLE[status];
  return <span className={cn('jd-pill jd-home-pill', style.className)}>{style.label}</span>;
}

export function FigureSkeleton() {
  return (
    <div aria-hidden="true" className="mt-3 space-y-2">
      <div className="jd-skel h-7 w-40 rounded-md motion-safe:animate-pulse" />
      <div className="jd-skel h-4 w-28 rounded-md motion-safe:animate-pulse" />
    </div>
  );
}

/** A figure card whose summary did not load: said aloud, and retryable. */
export function FigureError({ onRetry }: { onRetry: () => void }) {
  return (
    <p className="jd-home-sub mt-2 flex flex-wrap items-center gap-x-2 text-[13px] font-medium" role="status">
      Couldn&rsquo;t load.
      <button
        type="button"
        onClick={onRetry}
        className="jd-home-link inline-flex min-h-11 items-center gap-1 underline decoration-1 underline-offset-2"
      >
        <RefreshCw size={13} aria-hidden="true" />
        Try again
      </button>
    </p>
  );
}

/**
 * "48,250.00" with its cents a size down, as the design sets every amount.
 * A value with no decimal point (a count) is printed whole.
 */
export function Amount({ value }: { value: string }) {
  const dot = value.lastIndexOf('.');
  if (dot < 0) return <>{value}</>;
  return (
    <>
      {value.slice(0, dot)}
      <span className="jd-amt-cents">{value.slice(dot)}</span>
    </>
  );
}

export function Figure({
  value,
  unit,
  large = false,
  compact = false,
  mid = false,
}: {
  value: string;
  unit?: string;
  large?: boolean;
  compact?: boolean;
  /** The design's 30px figure (Sent this month), between the default and large. */
  mid?: boolean;
}) {
  return (
    <p className={cn('jd-fig dash-num', large && 'is-large', compact && 'is-compact', mid && 'is-mid')}>
      <span className="jd-fig-value">
        <Amount value={value} />
      </span>
      {unit ? <span className={cn('jd-fig-unit', compact && 'block')}>{unit}</span> : null}
    </p>
  );
}
