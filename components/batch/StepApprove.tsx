'use client';

import { useState } from 'react';
import { ArrowLeft, CalendarClock, Fingerprint, UsersRound } from 'lucide-react';

import { FEES_OFF_NOTICE, formatUsdc } from '@/lib/fees/copy';
import type { SheetRow } from '@/lib/batch/sheet';
import SignPanel, { type SignLabels } from '../transfer/SignPanel';
import { PrimaryButton, QuietButton } from '../transfer/ui';
import { call, errorText, type ApprovedRow, type BatchReview, type BatchView, type Confirmed, type Context, type SigningView } from './api';

const BATCH_LABELS: SignLabels = {
  working: 'Sending the batch',
  done: 'Paid',
  doneNote: 'Every payment, its record and its receipt happened together.',
  deadNote: 'Nothing was sent. You can start the batch again.',
  restart: 'Start a new batch',
};

export type MadeBatch = { batch: BatchView; signing: SigningView | null; approved: ApprovedRow[] | null };

const usdc = (minor: string | bigint) => `${formatUsdc(BigInt(minor))} USDC`;

/**
 * Who approved what the person was shown, from the batch as the server stored it (for a batch opened again later): the rows
 * in the one transaction the owners sign. A row paid on its own is its own payment, signed on its own.
 */
export function approvedFromBatch(batch: BatchView): ApprovedRow[] {
  return batch.rows.filter((r) => r.rail !== 'single').map((r) => ({ recipient: r.address, amountMinor: r.amountMinor, maxFeeMinor: r.feeMinor, payeeName: r.payeeName }));
}

const ROW_STATUS: Record<BatchView['status'], { words: string; pill: string }> = {
  prepared: { words: 'Waiting for an owner', pill: 'jd-pill jd-pill-off' },
  awaiting_signatures: { words: 'Waiting for signatures', pill: 'jd-pill jd-pill-wait' },
  on_the_way: { words: 'On the way', pill: 'jd-pill jd-pill-info' },
  settled: { words: 'Paid', pill: 'jd-pill jd-pill-ok' },
  failed: { words: 'Not paid', pill: 'jd-pill jd-pill-bad' },
  expired: { words: 'Lapsed', pill: 'jd-pill jd-pill-off' },
  declined: { words: 'Declined', pill: 'jd-pill jd-pill-off' },
  withdrawn: { words: 'Withdrawn', pill: 'jd-pill jd-pill-off' },
};

/** The rows paid each as its own payment, each with where it stands and, when it was not made or waits, why. */
export function SingleRows({ batch }: { batch: BatchView }) {
  const singles = batch.rows.filter((r) => r.rail === 'single');
  if (singles.length === 0) return null;
  return (
    <section aria-labelledby="batch-singles" className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4">
      <h3 id="batch-singles" className="text-[16px] font-extrabold text-[var(--jd-ink)]">Paid on their own</h3>
      <p className="mt-1 text-[14px] leading-5 text-[var(--jd-sub)]">An exchange or a bank account is its own payment, with its own approval and its own receipt in History. One that is not made does not stop the others.</p>
      <ul className="mt-3 space-y-2">
        {singles.map((r) => (
          <li key={r.position} className="rounded-xl border-[1.5px] border-[var(--jd-line)] p-3 text-[15px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 font-bold text-[var(--jd-ink)]">{r.payeeName}<span className="ml-2 text-[14px] font-normal text-[var(--jd-sub)]">{r.payeeKind === 'bank' ? 'Bank account' : 'Exchange account'}</span></span>
              <span className="flex items-center gap-2"><span className="font-mono font-bold tabular-nums text-[var(--jd-ink)]">{usdc(r.amountMinor)}</span><span className={ROW_STATUS[r.status].pill}>{ROW_STATUS[r.status].words}</span></span>
            </div>
            {r.failure ? <p role={r.status === 'failed' ? 'alert' : undefined} className="mt-1.5 text-[14px] leading-5 text-[var(--warn-ink)]">{r.failure}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Step 3 of a batch (v2 brief 5.6): approve, once. Owners sign the whole batch
 * with their passkeys, each on their own device, each seeing every payment
 * decoded from the transaction's own bytes. A team member prepares the batch
 * and an owner starts the signatures. A batch to run later under a rule is
 * not switched on, and the page says so plainly.
 */
export default function StepApprove({
  ctx,
  rows,
  review,
  confirmed,
  intentKey,
  made,
  onMade,
  onExecuted,
  onRestart,
  back,
}: {
  ctx: Context | null;
  rows: SheetRow[];
  review: BatchReview | null;
  /** What the person confirmed on the Review step: repeated payments, payees found by name, and a bank row's declaration. */
  confirmed: Confirmed;
  intentKey: string;
  made: MadeBatch | null;
  onMade: (made: MadeBatch) => void;
  onExecuted: () => void;
  onRestart: () => void;
  back: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isOwner = ctx?.role === 'OWNER';
  const mayPrepare = isOwner || ctx?.role === 'MAKER' || ctx?.role === 'APPROVER';

  async function create() {
    if (!review || !review.ready) return;
    setBusy(true);
    setError(null);
    // What the owners' one transaction must hold: the rows in it, not the ones paid on their own.
    const approved: ApprovedRow[] = review.rows.filter((r) => r.rail !== 'single').map((r) => ({ recipient: r.payee?.address ?? '', amountMinor: r.amountMinor ?? '0', maxFeeMinor: r.feeMinor ?? '0', payeeName: r.payee?.name ?? '' }));
    const answer = await call<{ batch?: BatchView; signingRequest?: SigningView | null; feeMinor?: string }>('/api/wallet/batches', {
      body: {
        rows: rows.map((r) => ({ recipient: r.recipient, amount: r.amount, reference: r.reference })),
        maxFeeMinor: review.maxFeeMinor,
        confirmDuplicates: confirmed.duplicates,
        confirmNewPayees: confirmed.newPayees,
        ...(review.bankCount > 0 ? { purposeCode: confirmed.purposeCode, sourceOfFunds: confirmed.sourceOfFunds } : {}),
      },
      key: intentKey,
    });
    setBusy(false);
    if (!answer.ok || !answer.body?.batch) {
      setError(
        answer.status === 409 && answer.body?.feeMinor
          ? `The fee changed to ${usdc(answer.body.feeMinor)} in all since it was shown. Go back, check the rows again and approve the new fee.`
          : errorText(answer, 'The batch could not be made. Nothing was sent.'),
      );
      return;
    }
    onMade({ batch: answer.body.batch, signing: answer.body.signingRequest ?? null, approved });
  }

  async function start() {
    if (!made) return;
    setBusy(true);
    setError(null);
    const answer = await call<{ batch?: BatchView; signingRequest?: SigningView | null }>(`/api/wallet/batches/${encodeURIComponent(made.batch.id)}/start`, { body: {} });
    setBusy(false);
    if (!answer.ok || !answer.body?.batch) {
      setError(errorText(answer, 'The signatures could not be started. Nothing was sent.'));
      return;
    }
    onMade({ batch: answer.body.batch, signing: answer.body.signingRequest ?? null, approved: made.approved ?? approvedFromBatch(answer.body.batch) });
  }

  const batch = made?.batch ?? null;
  const count = batch?.rowCount ?? review?.okCount ?? 0;
  const sent = batch?.totalMinor ?? review?.totalMinor ?? '0';
  const fees = batch?.feeMinor ?? review?.feeMinor ?? '0';
  const feesOn = review?.feesOn ?? BigInt(fees) > 0n;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="jb-h2">Who approves this batch?</h2>
        <p className="mt-1.5 text-[16px] leading-6 text-[var(--jd-sub)]">One approval covers every payment. The batch is one Sui transaction: all the payments are made, or none.</p>
        {(review?.singleCount ?? batch?.rows.filter((r) => r.rail === 'single').length ?? 0) > 0 ? (
          <p className="mt-1 text-[16px] leading-6 text-[var(--jd-sub)]">An exchange or a bank account in the batch is paid on its own once you start: each is signed on its own, and one that is not made does not stop the rest.</p>
        ) : null}
      </div>

      <dl className="divide-y divide-[var(--jd-line)] border-y border-[var(--jd-line)] text-[15px]">
        <Line label="Payments" value={String(count)} />
        <Line label="Sent to recipients" value={usdc(sent)} />
        <Line label="Splashz fees, at most" value={feesOn ? usdc(fees) : 'None charged yet'} />
        <Line label="Most that leaves your wallet" value={usdc(BigInt(sent) + BigInt(feesOn ? fees : '0'))} strong />
      </dl>
      {!feesOn ? <p className="text-[14px] text-[var(--jd-sub)]">{FEES_OFF_NOTICE}</p> : null}

      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-[var(--jd-mint-bg)] p-4">
          <p className="flex items-center gap-2 text-[16px] font-extrabold text-[var(--jd-ink)]"><Fingerprint className="h-5 w-5" aria-hidden="true" />Sign once, as owners</p>
          <p className="mt-1.5 text-[15px] leading-6 text-[var(--jd-text)]">Your owners sign the whole batch with their passkeys, each on their own device. Each sees every payment, decoded from the transaction itself, before signing. Splashz holds no key to your wallet.</p>
        </div>
        <div className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4">
          <p className="flex items-center gap-2 text-[16px] font-extrabold text-[var(--jd-ink)]"><CalendarClock className="h-5 w-5" aria-hidden="true" />Run later</p>
          <p className="mt-1.5 text-[15px] leading-6 text-[var(--jd-text)]">Scheduled batches under a spending rule are not switched on for your business yet. Today a batch is signed and sent when your owners approve it.</p>
        </div>
      </div>

      {!batch ? (
        <>
          {!mayPrepare ? <p role="alert" className="text-[15px] font-semibold text-[var(--error)]">Viewers can look at batches but cannot make them.</p> : null}
          {mayPrepare && !isOwner ? (
            <p className="flex items-start gap-2 rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-[var(--jd-mint-bg)] p-3 text-[15px] text-[var(--jd-text)]"><UsersRound className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />You can prepare this batch. An owner then starts the signatures, and nothing is paid until the owners sign.</p>
          ) : null}
          {error ? <p role="alert" className="text-[15px] font-semibold text-[var(--error)]">{error}</p> : null}
          <div className="flex flex-wrap justify-between gap-3 border-t border-[var(--jd-line)] pt-4">
            <QuietButton type="button" onClick={back}><ArrowLeft className="h-4 w-4" aria-hidden="true" />Back to the rows</QuietButton>
            <PrimaryButton type="button" disabled={busy || !mayPrepare || !review?.ready} onClick={() => void create()}>
              {busy ? 'Working…' : isOwner ? 'Start the signatures' : 'Prepare for the owners'}
            </PrimaryButton>
          </div>
        </>
      ) : batch.status === 'prepared' ? (
        <div className="space-y-3">
          <p role="status" className="rounded-2xl border-[1.5px] border-[var(--jd-mint-ink)] bg-[var(--jd-mint-bg)] p-3 text-[15px] font-semibold text-[var(--jd-ink)]">
            {isOwner ? 'This batch is ready. Start the signatures when you are ready to pay it.' : 'The batch is prepared. The owners have been told, and nothing is paid until an owner starts the signatures and the owners sign.'}
          </p>
          {error ? <p role="alert" className="text-[15px] font-semibold text-[var(--error)]">{error}</p> : null}
          <div className="flex flex-wrap gap-3">
            {isOwner ? <PrimaryButton type="button" disabled={busy} onClick={() => void start()}>{busy ? 'Working…' : 'Start the signatures'}</PrimaryButton> : null}
            <QuietButton type="button" onClick={onRestart}>Make another batch</QuietButton>
          </div>
        </div>
      ) : made?.signing ? (
        <div className="space-y-4">
          <SignPanel initial={made.signing} expectedBatch={made.approved ?? approvedFromBatch(batch)} labels={BATCH_LABELS} onExecuted={onExecuted} onRestart={onRestart} />
          <SingleRows batch={batch} />
        </div>
      ) : batch.rows.every((r) => r.rail === 'single') ? (
        <div className="space-y-3">
          <SingleRows batch={batch} />
          <p className="text-[15px] leading-6 text-[var(--jd-text)]">Each payment waits for its own signatures in the owners’ inbox.</p>
          <QuietButton type="button" onClick={onRestart}>Make another batch</QuietButton>
        </div>
      ) : (
        <p role="status" className="text-[15px] text-[var(--jd-sub)]">Loading the batch…</p>
      )}
    </div>
  );
}

function Line({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2.5">
      <dt className="text-[var(--jd-sub)]">{label}</dt>
      <dd className={`text-right tabular-nums text-[var(--jd-ink)] ${strong ? 'text-[17px] font-extrabold' : 'font-bold'}`}>{value}</dd>
    </div>
  );
}
