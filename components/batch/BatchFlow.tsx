'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { CircleHelp, Layers, RefreshCw, ShieldCheck, Wallet } from 'lucide-react';
import '@/styles/jade-batch.css';
import JadeStepper from '@/components/dashboard/JadeStepper';

import { useTeamAccess } from '@/components/team/useTeamAccess';
import { BATCH_MAX_PAYMENTS, type SheetRow } from '@/lib/batch/sheet';
import { declinedByLabel } from '@/lib/team/declined-by';
import { walletActions } from '@/lib/team/view';
import { formatUsdc } from '@/lib/fees/copy';
import LocalTime from '../LocalTime';
import { call, errorText, newBatchKey, NOTHING_CONFIRMED, type BatchReview, type BatchView, type Confirmed, type Context, type SigningView, type StepNumber } from './api';
import HowItWorks from './HowItWorks';
import { QuietButton, SignedOutState } from '../transfer/ui';
import StepApprove, { type MadeBatch } from './StepApprove';
import StepReceipts from './StepReceipts';
import StepReview from './StepReview';
import StepSend from './StepSend';
import StepUpload from './StepUpload';

const STEPS = ['Upload', 'Review rows', 'Approve', 'Send', 'Receipts'] as const;

const STATUS_WORDS: Record<BatchView['status'], string> = {
  prepared: 'Waiting for an owner',
  awaiting_signatures: 'Waiting for signatures',
  on_the_way: 'Being sent',
  settled: 'Paid',
  failed: 'Did not go through',
  expired: 'Expired',
  declined: 'Declined by an owner',
  withdrawn: 'Withdrawn',
};

/** The status of a batch in words; a declined batch says who declined it. */
const statusWords = (b: BatchView) => (b.status === 'declined' ? declinedByLabel(b.declinedBy) : STATUS_WORDS[b.status]);

const usdc = (minor: string) => `${formatUsdc(BigInt(minor))} USDC`;

const renumber = (rows: SheetRow[]): SheetRow[] => rows.map((r, i) => ({ ...r, line: i + 1 }));

/** The five steps of a batch (v2 brief 5.6): upload, review rows, approve, send, receipts. */
export default function BatchFlow() {
  // Add funds is offered only to someone an owner let use it.
  const canAddFunds = walletActions(useTeamAccess()).addFunds;
  const [ctx, setCtx] = useState<Context | null>(null);
  const [ctxState, setCtxState] = useState<'loading' | 'ok' | 'signed_out' | 'denied' | 'failed'>('loading');
  const [step, setStep] = useState<StepNumber>(1);
  const [rows, setRows] = useState<SheetRow[]>([]);
  const [review, setReview] = useState<BatchReview | null>(null);
  const [stale, setStale] = useState(false);
  const [checking, setChecking] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [readNotes, setReadNotes] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState<Confirmed>(NOTHING_CONFIRMED);
  // Each review carries a number; only the latest one is believed, and an edit retires every review still running.
  const reviewSeq = useRef(0);
  const [intentKey, setIntentKey] = useState('');
  const [made, setMade] = useState<MadeBatch | null>(null);
  const [batches, setBatches] = useState<BatchView[]>([]);
  const [how, setHow] = useState(false);

  const go = useCallback((next: StepNumber) => {
    setStep(next);
    window.scrollTo({ top: 0 });
  }, []);

  const loadBatches = useCallback(async () => {
    const answer = await call<{ batches?: BatchView[] }>('/api/wallet/batches');
    if (answer.ok && Array.isArray(answer.body?.batches)) setBatches(answer.body.batches);
  }, []);

  const loadContext = useCallback(async () => {
    const c = await call<Context>('/api/wallet/transfers/context');
    if (c.status === 401) setCtxState('signed_out');
    else if (c.status === 403) setCtxState('denied');
    else if (!c.ok || !c.body) setCtxState('failed');
    else {
      setCtx(c.body);
      setCtxState('ok');
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await loadContext();
      await loadBatches();
    })();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first intent id is made once, in the browser
    setIntentKey(newBatchKey());
  }, [loadBatches, loadContext]);

  const runReview = useCallback(async (sheet: SheetRow[]) => {
    reviewSeq.current += 1;
    const seq = reviewSeq.current;
    setChecking(true);
    setReviewError(null);
    setConfirmed(NOTHING_CONFIRMED);
    const answer = await call<{ review?: BatchReview }>('/api/wallet/batches/review', { body: { rows: sheet.map((r) => ({ recipient: r.recipient, amount: r.amount, reference: r.reference })) } });
    // The rows changed while this was being checked: the answer is for rows that are no longer on the screen.
    if (seq !== reviewSeq.current) return;
    setChecking(false);
    if (answer.ok && answer.body?.review) {
      setReview(answer.body.review);
      setStale(false);
    } else {
      setReview(null);
      setReviewError(errorText(answer, 'The rows could not be checked just now. Nothing was sent.'));
    }
  }, []);

  const takeRows = useCallback(
    (next: SheetRow[], notes: string[] = []) => {
      setReadNotes(notes);
      const numbered = renumber(next);
      setRows(numbered);
      setReview(null);
      setStale(true);
      setMade(null);
      setIntentKey(newBatchKey());
      go(2);
      void runReview(numbered);
    },
    [go, runReview],
  );

  /** Any change to the rows retires the review still running and the confirmations given for the old rows. */
  const changed = () => {
    reviewSeq.current += 1;
    setChecking(false);
    setConfirmed(NOTHING_CONFIRMED);
    setStale(true);
    setIntentKey(newBatchKey());
  };

  const edit = (index: number, change: Partial<Pick<SheetRow, 'recipient' | 'amount' | 'reference'>>) => {
    changed();
    setRows((current) => current.map((r, i) => (i === index ? { ...r, ...change } : r)));
  };
  const remove = (index: number) => {
    changed();
    const next = renumber(rows.filter((_, i) => i !== index));
    setRows(next);
    if (next.length === 0) {
      setReview(null);
      go(1);
    }
  };
  const add = () => {
    if (rows.length >= BATCH_MAX_PAYMENTS) return;
    changed();
    setRows(renumber([...rows, { line: 0, recipient: '', amount: '', reference: '' }]));
  };
  const removeProblems = () => {
    if (!review) return;
    const bad = new Set(review.rows.filter((r) => !r.ok).map((r) => r.line));
    const next = renumber(rows.filter((r) => !bad.has(r.line)));
    changed();
    setRows(next);
    if (next.length === 0) {
      setReview(null);
      go(1);
      return;
    }
    void runReview(next);
  };

  const restart = useCallback(() => {
    reviewSeq.current += 1;
    setChecking(false);
    setConfirmed(NOTHING_CONFIRMED);
    setRows([]);
    setReadNotes([]);
    setReview(null);
    setStale(false);
    setMade(null);
    setIntentKey(newBatchKey());
    go(1);
    void loadBatches();
  }, [go, loadBatches]);

  const onMade = useCallback(
    (m: MadeBatch) => {
      setMade(m);
      void loadBatches();
      if (m.batch.status === 'on_the_way') setStep(4);
      if (m.batch.status === 'settled') setStep(5);
    },
    [loadBatches],
  );

  const open = useCallback(
    async (b: BatchView) => {
      const answer = await call<{ batch?: BatchView; signingRequest?: SigningView | null }>(`/api/wallet/batches/${encodeURIComponent(b.id)}`);
      if (!answer.ok || !answer.body?.batch) return;
      const batch = answer.body.batch;
      setMade({ batch, signing: answer.body.signingRequest ?? null, approved: null });
      go(batch.status === 'settled' ? 5 : batch.status === 'on_the_way' ? 4 : 3);
    },
    [go],
  );

  const onExecuted = useCallback(() => {
    setMade((m) => (m ? { ...m, batch: { ...m.batch, status: 'settled' } } : m));
    void loadBatches();
    go(5);
  }, [go, loadBatches]);

  const total = useMemo(() => (made ? made.batch.totalMinor : review?.totalMinor ?? '0'), [made, review]);
  const balance = review?.balance.state === 'ok' ? usdc(review.balance.usdcMinor) : null;

  return (
    <div className="jd-flow jb mx-auto w-full max-w-7xl space-y-5">
      <header className="dash-reveal flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="dash-title">Batch payouts</h1>
          <p className="dash-page-desc mt-2 max-w-xl text-[16px] leading-6 text-[var(--jd-sub)]">Pay many people from one sheet. Your owners approve once.</p>
        </div>
        <button type="button" onClick={() => setHow(true)} className="dash-btn dash-btn-ghost shrink-0 whitespace-nowrap">
          <CircleHelp className="h-4 w-4" aria-hidden="true" />
          How it works
        </button>
      </header>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="dash-block jd-flow-card min-w-0 p-4 sm:p-6" aria-label={STEPS[step - 1]}>
          <JadeStepper steps={STEPS} step={step} complete={step === STEPS.length} />
          <div className="jd-flow-body mt-6">
          {ctxState === 'loading' ? (
            <p role="status" className="text-[15px] text-[var(--jd-sub)]">Loading your business…</p>
          ) : ctxState === 'signed_out' ? (
            <SignedOutState />
          ) : ctxState === 'denied' ? (
            <p role="alert" className="text-[15px] font-semibold text-[var(--error)]">You do not have a place in a business here yet, so there is nothing to pay from.</p>
          ) : ctxState === 'failed' ? (
            <div className="space-y-3">
              <p role="alert" className="text-[15px] font-semibold text-[var(--error)]">Splashz could not load your business just now. Nothing was sent.</p>
              <QuietButton type="button" onClick={() => { setCtxState('loading'); void loadContext(); }}><RefreshCw className="h-4 w-4" aria-hidden="true" />Try again</QuietButton>
            </div>
          ) : ctx && ctx.walletState !== 'ready' ? (
            <p role="status" className="text-[15px] leading-6 text-[var(--jd-text)]">A batch is paid from your Splashz Wallet, and your business does not have one set up yet. Set it up in <Link href="/dashboard/wallet" className="font-bold text-[var(--jd-mint-ink)] underline underline-offset-2">Wallet</Link>, then come back.</p>
          ) : (
            <>
              {step === 1 ? (
                <div className="space-y-8">
                  <StepUpload onRows={takeRows} />
                  <RecentBatches batches={batches} onOpen={(b) => void open(b)} />
                </div>
              ) : null}
              {step === 2 && readNotes.length > 0 ? (
                <div role="status" className="mb-4 rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-[var(--jd-mint-bg)] p-4 text-[15px] leading-6 text-[var(--jd-text)]">
                  <p className="font-extrabold text-[var(--jd-ink)]">What Splashz did when it read your file</p>
                  <ul className="mt-1 space-y-0.5">
                    {readNotes.slice(0, 8).map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                    {readNotes.length > 8 ? <li>And {readNotes.length - 8} more changes to cells.</li> : null}
                  </ul>
                </div>
              ) : null}
              {step === 2 ? (
                <StepReview rows={rows} review={review} stale={stale} checking={checking} error={reviewError} onEdit={edit} onRemove={remove} onAdd={add} onCheck={() => void runReview(rows)} onRemoveProblems={removeProblems} confirmed={confirmed} onConfirm={(change) => setConfirmed((c) => ({ ...c, ...change }))} back={restart} next={() => go(3)} />
              ) : null}
              {step === 3 ? <StepApprove ctx={ctx} rows={rows} review={review} confirmed={confirmed} intentKey={intentKey} made={made} onMade={onMade} onExecuted={onExecuted} onRestart={restart} back={() => go(2)} /> : null}
              {step === 4 && made ? <StepSend batch={made.batch} onBatch={(b) => setMade((m) => (m ? { ...m, batch: b } : m))} onSettled={() => go(5)} onRestart={restart} /> : null}
              {step === 5 && made ? <StepReceipts batchId={made.batch.id} onNew={restart} /> : null}
            </>
          )}
          </div>
        </section>

        <aside className="space-y-4 lg:self-start" aria-label="This batch">
          <div className="dash-block jd-wallet-card p-5">
            <div className="flex items-center gap-2 text-[15px] font-extrabold"><Layers className="h-4 w-4" aria-hidden="true" />This batch</div>
            <div className="mt-2 break-words text-[28px] font-extrabold leading-tight">{made ? statusWords(made.batch) : rows.length > 0 ? `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}` : 'Not started'}</div>
            <dl className="jd-summary mt-3 text-[15px]">
              <div><dt>You pay in</dt><dd>USDC</dd></div>
              <div><dt>To recipients</dt><dd className="tabular-nums">{total !== '0' ? usdc(total) : 'Not set'}</dd></div>
            </dl>
            <p className="mt-3 flex gap-2 text-[14px] text-white/90"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />Nothing is sent until your owners approve the batch.</p>
          </div>
          <div className="dash-block p-4">
            <div className="dash-kicker flex items-center gap-2"><Wallet className="h-4 w-4" aria-hidden="true" />Splashz Wallet</div>
            {balance ? (
              <div className="mt-1.5 text-2xl font-extrabold tabular-nums text-[var(--jd-ink)]">{balance}</div>
            ) : checking ? (
              <p role="status" className="jb-quiet mt-1.5">Reading the balance…</p>
            ) : review?.balance.state === 'unknown' ? (
              <>
                <p className="jb-quiet mt-1.5">The balance could not be read just now.</p>
                <button type="button" onClick={() => void runReview(rows)} className="jb-retry"><RefreshCw className="h-4 w-4" aria-hidden="true" />Try again</button>
              </>
            ) : (
              <p className="jb-quiet mt-1.5">Shown once your rows are checked.</p>
            )}
            {canAddFunds ? <Link href="/dashboard/wallet#top-up" className="mt-1 inline-flex min-h-11 items-center text-sm font-bold text-[var(--jd-mint-ink)] underline underline-offset-2">Add funds</Link> : null}
          </div>
        </aside>
      </div>
      <HowItWorks open={how} onClose={() => setHow(false)} />
    </div>
  );
}

/** Batches already made: a team member's batch waits here for an owner, and a paid batch opens its receipts. */
function RecentBatches({ batches, onOpen }: { batches: BatchView[]; onOpen: (b: BatchView) => void }) {
  if (batches.length === 0) return null;
  return (
    <section aria-labelledby="recent-batches">
      <h3 id="recent-batches" className="text-[17px] font-extrabold text-[var(--jd-ink)]">Your batches</h3>
      <ul className="mt-3 space-y-2">
        {batches.slice(0, 8).map((b) => (
          <li key={b.id}>
            <button
              type="button"
              onClick={() => onOpen(b)}
              className="flex min-h-14 w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border-[1.5px] border-[var(--jd-line)] bg-white px-4 py-3 text-left transition-colors hover:border-[var(--jd-ink)] hover:bg-[var(--jd-mint-bg)]"
            >
              <span className="min-w-0">
                <span className="block text-[15px] font-bold text-[var(--jd-ink)]">{b.rowCount} {b.rowCount === 1 ? 'payment' : 'payments'}, <span className="font-mono tabular-nums">{usdc(b.totalMinor)}</span></span>
                <span className="block text-[14px] text-[var(--jd-sub)]"><LocalTime value={b.createdAt} format="date" /></span>
              </span>
              <span className={`jd-pill max-w-full whitespace-normal ${b.status === 'settled' ? 'jd-pill-ok' : b.status === 'failed' || b.status === 'expired' || b.status === 'declined' || b.status === 'withdrawn' ? 'jd-pill-bad' : 'jd-pill-wait'}`}>{statusWords(b)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
