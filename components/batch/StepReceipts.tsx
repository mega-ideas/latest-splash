'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown, Clock, Download, ExternalLink, Printer, RefreshCw } from 'lucide-react';

import '@/styles/jade-batch.css';
import { formatUsdc } from '@/lib/fees/copy';
import { receiptRows } from '@/lib/transfer/receipt';
import { PrimaryButton, QuietButton } from '../transfer/ui';
import { call, errorText, type BatchReceipt } from './api';

const usdc = (minor: string) => `${formatUsdc(BigInt(minor))} USDC`;

/**
 * Step 5 of a batch (v2 brief 5.6): one receipt for each payment, the batch
 * total, who approved it, and the Sui transaction to check. A fee is shown as
 * the network charged it; a batch whose transaction cannot be read yet says it
 * is not final rather than showing a fee that was not read.
 */
export default function StepReceipts({ batchId, onNew }: { batchId: string; onNew: () => void }) {
  const [batch, setBatch] = useState<BatchReceipt | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const answer = await call<{ batch?: BatchReceipt }>(`/api/wallet/batches/${encodeURIComponent(batchId)}/receipts`);
    if (answer.ok && answer.body?.batch) {
      setBatch(answer.body.batch);
      setError(null);
    } else setError(errorText(answer, 'The receipts could not be loaded just now.'));
  }, [batchId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is set when the answer arrives
    void load();
  }, [load]);

  if (error && !batch) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-[15px] font-semibold text-[var(--error)]">{error}</p>
        <QuietButton type="button" onClick={() => void load()}><RefreshCw className="h-4 w-4" aria-hidden="true" />Try again</QuietButton>
      </div>
    );
  }
  if (!batch) return <p role="status" className="text-[15px] text-[var(--jd-sub)]">Loading the receipts…</p>;

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-4">
        <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-[var(--jd-ink)] shadow-[-3px_3px_0_var(--jd-ink)] ${batch.final ? 'bg-[var(--jd-mint-ink)] text-white' : 'bg-[var(--jd-gold)] text-[var(--jd-ink)]'}`}>
          {batch.final ? <Check className="h-6 w-6" strokeWidth={3} aria-hidden="true" /> : <Clock className="h-6 w-6" aria-hidden="true" />}
        </span>
        <div className="min-w-0">
          <h2 className="jb-h2">{batch.final ? 'Paid. Your receipts are ready' : 'Sent. The receipts are not final yet'}</h2>
          <p className="mt-1.5 text-[16px] leading-6 text-[var(--jd-sub)]">{batch.final ? `${batch.rowCount} payments in one transaction, approved by ${batch.approvers.map((a) => a.name).join(' and ') || 'your owners'}.` : 'The transaction has not been read back from the network yet, so the fees shown are the most each could be. Open this page again in a moment.'}</p>
        </div>
      </div>

      <dl className="divide-y divide-[var(--jd-line)] border-y border-[var(--jd-line)] text-[15px]">
        {[
          ['Payments', String(batch.rowCount)],
          ['Sent to recipients', usdc(batch.totalSentMinor)],
          ['Splashz fees', usdc(batch.totalFeeMinor)],
          ['Left your wallet', usdc(batch.totalDebitMinor)],
        ].map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-3 py-2.5">
            <dt className="text-[var(--jd-sub)]">{label}</dt>
            <dd className="text-right font-extrabold tabular-nums text-[var(--jd-ink)]">{value}</dd>
          </div>
        ))}
      </dl>

      <section aria-labelledby="batch-receipts-list">
        <h3 id="batch-receipts-list" className="text-[17px] font-extrabold text-[var(--jd-ink)]">One receipt for each payment</h3>
        <ol className="mt-2 space-y-2" aria-label="Receipts">
          {batch.receipts.map((r) => (
            <li key={r.receiptNo} className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white">
              <details className="jb-fold group">
                <summary className="flex min-h-14 cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-2xl px-4 py-3 hover:bg-[var(--jd-mint-bg)]">
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-bold text-[var(--jd-ink)]">{r.payee.name}</span>
                    <span className="block font-mono text-[14px] text-[var(--jd-sub)]">{r.receiptNo}{r.reference ? `, ${r.reference}` : ''}</span>
                  </span>
                  <span className="flex items-center gap-2 font-mono text-[15px] font-bold tabular-nums text-[var(--jd-ink)]">{usdc(r.sendMinor)}<ChevronDown className="jb-fold-chev h-5 w-5" aria-hidden="true" /></span>
                </summary>
                <dl className="grid gap-x-4 gap-y-1.5 border-t border-[var(--jd-line)] px-4 py-3 text-[15px] sm:grid-cols-[auto_1fr]">
                  {receiptRows(r).map((row) => (
                    <div key={row.label} className="contents">
                      <dt className="text-[var(--jd-sub)]">{row.label}</dt>
                      <dd className="min-w-0 break-words font-semibold text-[var(--jd-ink)]">{row.value}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            </li>
          ))}
        </ol>
      </section>

      {batch.separate.length > 0 ? (
        <section aria-labelledby="batch-separate" className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4">
          <h3 id="batch-separate" className="text-[16px] font-extrabold text-[var(--jd-ink)]">Paid on their own</h3>
          <p className="mt-1 text-[14px] leading-5 text-[var(--jd-sub)]">These rows are not in the transaction above. Each has its own receipt in History once it is paid, and is not in the totals here.</p>
          <ul className="mt-3 space-y-2">
            {batch.separate.map((s) => (
              <li key={s.position} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border-[1.5px] border-[var(--jd-line)] p-3 text-[15px]">
                <span className="min-w-0">
                  <span className="block font-bold text-[var(--jd-ink)]">{s.payeeName}</span>
                  <span className="block text-[14px] leading-5 text-[var(--jd-sub)]">{s.failure ?? (s.linkedId ? 'Its own payment, with its own receipt in History.' : 'Not made yet.')}</span>
                </span>
                <span className="font-mono font-bold tabular-nums text-[var(--jd-ink)]">{usdc(s.amountMinor)}</span>
              </li>
            ))}
          </ul>
          <Link href="/dashboard/history" className="mt-2 inline-flex min-h-11 items-center text-[15px] font-bold text-[var(--jd-mint-ink)] underline underline-offset-2">Open History</Link>
        </section>
      ) : null}

      <div className="flex flex-wrap gap-3 border-t border-[var(--jd-line)] pt-4">
        <a href={`/api/wallet/batches/${encodeURIComponent(batchId)}/receipts?format=csv`} className="ui-btn ui-btn-quiet inline-flex h-11 items-center justify-center gap-2 rounded-xl px-4">
          <Download className="h-4 w-4" aria-hidden="true" />Download for your accountant
        </a>
        {batch.verifyUrl ? (
          <a href={batch.verifyUrl} target="_blank" rel="noopener noreferrer" className="ui-btn ui-btn-quiet inline-flex h-11 items-center justify-center gap-2 rounded-xl px-4">
            <ExternalLink className="h-4 w-4" aria-hidden="true" />Check the transaction on Sui
          </a>
        ) : null}
        {batch.final ? null : <QuietButton type="button" onClick={() => void load()}>Check again</QuietButton>}
        <QuietButton type="button" onClick={() => window.print()}><Printer className="h-4 w-4" aria-hidden="true" />Print</QuietButton>
        <PrimaryButton type="button" onClick={onNew}>Make another batch</PrimaryButton>
      </div>
    </div>
  );
}
