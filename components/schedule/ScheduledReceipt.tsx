'use client';

import Link from 'next/link';
import { ArrowLeft, ExternalLink } from 'lucide-react';

import DashPageHeader from '@/components/dashboard/DashPageHeader';
import LocalTime from '@/components/LocalTime';
import { Loading, Note, Pill, useLoad } from '@/components/wallet/parts';
import { suiVisionTxUrl } from '@/lib/explorer';
import { formatUsdc } from '@/lib/fees/copy';
import { RUN_STATE } from '@/lib/schedule/rules';
import type { RunView } from '@/lib/schedule/views';
import '@/styles/jade-schedule.css';

/** Declared once: useLoad asks again whenever this function changes. */
const explain = (status: number, text: string) => (status === 404 ? 'There is no such scheduled payment in your business.' : text || 'The receipt could not be loaded.');
const usdc = (minor: string) => `${formatUsdc(BigInt(minor))} USDC`;

/**
 * The receipt of a scheduled run that was paid automatically: each payment, its
 * amount, the fee the network charged for it up to the bound shown, and the
 * transaction. (A run the owners approved is a batch, and its receipt is the
 * batch's.) Another business's run reads as absent.
 */
export default function ScheduledReceipt({ runId }: { runId: string }) {
  const { data, error, loading } = useLoad<{ run: RunView }>(`/api/wallet/schedules/runs/${encodeURIComponent(runId)}`, 'The receipt could not be loaded.', explain);
  const run = data?.run ?? null;
  return (
    <div className="jsc mx-auto w-full max-w-4xl space-y-5">
      <Link href="/dashboard/history" className="inline-flex min-h-11 items-center gap-1.5 text-[15px] font-bold text-[var(--jd-ink)] underline-offset-2 hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        All history
      </Link>
      <DashPageHeader kicker="Receipt" title="Scheduled payment" />
      <section className="dash-block p-5 sm:p-6">
        {loading ? (
          <Loading label="Reading the receipt…" />
        ) : error || !run ? (
          <div className="space-y-3">
            <Note tone="error">{error ?? 'There is no such scheduled payment in your business.'}</Note>
            <Link href="/dashboard/history" className="inline-flex min-h-11 items-center text-[15px] font-bold text-[var(--jd-mint-ink)] underline underline-offset-2">Find it in History</Link>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[22px] font-extrabold tracking-tight text-[var(--jd-ink)]">{run.scheduleName}</h2>
                <p className="mt-1 text-[15px] text-[var(--jd-sub)]">Due <LocalTime value={run.dueAt} />. {run.ranAs === 'auto' ? 'Paid automatically, inside your owners’ allowance' : 'Approved by your owners'}</p>
              </div>
              <Pill tone={run.tone}>{RUN_STATE[run.status].label}</Pill>
            </div>
            <dl className="grid grid-cols-2 gap-4 rounded-2xl bg-[var(--jd-mint-bg)] p-4 sm:grid-cols-3">
              <div>
                <dt className="text-[14px] font-bold text-[var(--jd-sub)]">Payments</dt>
                <dd className="mt-0.5 text-[15px] font-bold tabular-nums text-[var(--jd-ink)]">{run.itemCount}</dd>
              </div>
              <div>
                <dt className="text-[14px] font-bold text-[var(--jd-sub)]">Paid</dt>
                <dd className="mt-0.5 text-[15px] font-bold tabular-nums text-[var(--jd-ink)]">{usdc(run.totalMinor)}</dd>
              </div>
              <div>
                <dt className="text-[14px] font-bold text-[var(--jd-sub)]">Splashz fee, at most</dt>
                <dd className="mt-0.5 text-[15px] font-bold tabular-nums text-[var(--jd-ink)]">{usdc(run.feeMinor)}</dd>
              </div>
            </dl>
            {run.payments && run.payments.length > 0 ? (
              <ul className="divide-y divide-[var(--jd-line)] rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white" aria-label="The payments of this run">
                {run.payments.map((p) => (
                  <li key={p.position} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-3">
                    <div className="min-w-0">
                      <p className="text-[15px] font-semibold text-[var(--jd-ink)]">{p.payeeName}</p>
                      <p className="font-mono text-[13px] text-[var(--jd-sub)]">{p.masked}</p>
                      {p.error ? <p className="mt-1 text-[13px] text-[var(--error)]">{p.error}</p> : null}
                    </div>
                    <div className="text-right">
                      <p className="text-[15px] font-bold tabular-nums text-[var(--jd-ink)]">{usdc(p.amountMinor)}</p>
                      <p className="text-[13px] text-[var(--jd-text)]">{p.status === 'paid' ? 'Paid' : p.status === 'failed' ? 'Not paid' : p.status === 'submitting' ? 'On its way' : 'Waiting'}</p>
                      {p.digest ? (
                        <a href={suiVisionTxUrl(p.digest)} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 font-mono text-[13px] font-semibold text-[var(--jd-mint-ink)] hover:underline">
                          {p.digest.slice(0, 8)}…
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="sr-only">Open the transaction in the explorer</span>
                        </a>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
            {run.reason ? <Note tone="warn">{run.reason}</Note> : null}
          </div>
        )}
      </section>
    </div>
  );
}
