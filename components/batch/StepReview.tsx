'use client';

import { cloneElement, type ReactElement } from 'react';
import { ArrowLeft, ArrowRight, Check, CircleAlert, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';

import { BATCH_MAX_PAYMENTS, type SheetRow } from '@/lib/batch/sheet';
import { FEES_OFF_NOTICE, formatUsdc } from '@/lib/fees/copy';
import { PURPOSE_OPTIONS, SOURCE_OPTIONS } from '@/lib/transfer/payee';
import { PrimaryButton, QuietButton } from '../transfer/ui';
import type { BatchReview, Confirmed, RowReview } from './api';

const usdc = (minor: string) => `${formatUsdc(BigInt(minor))} USDC`;

/** What a cleared row says about its recipient, in words: where it is paid, and why it may be. */
function verification(row: RowReview): string {
  if (!row.payee) return '';
  switch (row.payee.kind) {
    case 'splash_business': return 'A business on Splashz, screened clear';
    case 'exchange': return 'An exchange account you saved, screened clear, with its Travel Rule details';
    case 'bank': return 'A bank account you saved, quoted by the payout partner';
    default: return 'A wallet you saved and approved, screened clear';
  }
}

/** Where a cleared row is paid, in words: in the one transaction the owners sign, or as its own payment. */
function railWords(row: RowReview): string {
  if (row.rail !== 'single') return 'In the batch transaction';
  return row.payee?.kind === 'bank' ? 'Paid on its own, through the payout partner' : 'Paid on its own, after its Travel Rule message';
}

/**
 * Step 2 of a batch (v2 brief 5.6): every row on its own. The server has
 * matched each to a recipient the business saved, screened it and priced it
 * from the published schedule; a row that cannot be paid says why, in words,
 * and can be fixed or removed here. Nothing goes on until every row is cleared:
 * the batch is signed once.
 */
export default function StepReview({
  rows,
  review,
  stale,
  checking,
  error,
  onEdit,
  onRemove,
  onAdd,
  onCheck,
  onRemoveProblems,
  confirmed,
  onConfirm,
  back,
  next,
}: {
  rows: SheetRow[];
  review: BatchReview | null;
  stale: boolean;
  checking: boolean;
  error: string | null;
  onEdit: (index: number, change: Partial<Pick<SheetRow, 'recipient' | 'amount' | 'reference'>>) => void;
  onRemove: (index: number) => void;
  onAdd: () => void;
  onCheck: () => void;
  onRemoveProblems: () => void;
  /** What the person has confirmed for THESE rows; any edit clears it. */
  confirmed: Confirmed;
  onConfirm: (change: Partial<Confirmed>) => void;
  back: () => void;
  next: () => void;
}) {
  const byLine = new Map((review?.rows ?? []).map((r) => [r.line, r]));
  const duplicates = review?.duplicateCount ?? 0;
  const newPayees = review?.newPayeeCount ?? 0;
  const banks = review?.bankCount ?? 0;
  const declared = banks === 0 || Boolean(confirmed.purposeCode && confirmed.sourceOfFunds);
  const ready = Boolean(review?.ready) && !stale && !checking && (duplicates === 0 || confirmed.duplicates) && (newPayees === 0 || confirmed.newPayees) && declared;
  const shortBy = review?.balance.state === 'ok' ? BigInt(review.balance.shortByMinor) : 0n;
  return (
    <div className="space-y-5">
      <div>
        <h2 className="jb-h2">Is every row ready to pay?</h2>
        <p className="mt-1.5 max-w-3xl text-[16px] leading-6 text-[var(--jd-sub)]">Review the rows: each is checked on its own for the recipient you saved, the screening and the fee. Wallets and businesses on Splashz go in one transaction; an exchange or a bank account is paid on its own, with the same checks as in Payments. Fix or remove any row that needs attention before you approve.</p>
      </div>

      {review ? (
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Rows cleared" value={`${review.okCount} of ${rows.length}`} tone={review.errorCount === 0 ? 'ok' : 'plain'} />
          <Stat label="Need attention" value={String(review.errorCount)} tone={review.errorCount > 0 ? 'warn' : 'plain'} />
          <Stat label="Sent to recipients" value={usdc(review.totalMinor)} tone="plain" />
          <Stat label="Splashz fees" value={review.feesOn ? usdc(review.feeMinor) : 'None yet'} tone="plain" />
        </dl>
      ) : null}
      {review && !review.feesOn ? <p className="text-[14px] text-[var(--jd-sub)]">{FEES_OFF_NOTICE}</p> : null}
      {review?.balance.state === 'ok' && shortBy > 0n ? (
        <p role="alert" className="rounded-2xl border-[1.5px] border-[var(--warn)] bg-[var(--warn-bg)] px-4 py-3 text-[15px] font-semibold text-[var(--warn-ink)]">
          Your Splashz Wallet holds {usdc(review.balance.usdcMinor)}, which is {usdc(shortBy.toString())} short of the batch and its fees{review.balance.heldMinor !== '0' ? `, with ${usdc(review.balance.heldMinor)} already held for batches out for signatures` : ''}. Add funds, or remove rows.
        </p>
      ) : null}
      {review?.balance.state === 'unknown' ? <p className="text-[14px] text-[var(--jd-sub)]">Your wallet balance could not be read just now, so a shortfall is not shown here.</p> : null}
      {checking && !review ? <p role="status" className="text-[15px] text-[var(--jd-sub)]">Checking each row…</p> : null}
      {error ? (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-[15px] font-semibold text-[var(--error)]">{error}</p>
          <QuietButton type="button" onClick={onCheck} disabled={checking}><RefreshCw className="h-4 w-4" aria-hidden="true" />Try again</QuietButton>
        </div>
      ) : null}

      <div aria-hidden="true" className="hidden gap-3 rounded-xl bg-[var(--jd-mint-bg)] px-[15px] py-2 text-[13px] font-bold text-[var(--jd-sub)] md:grid md:grid-cols-[2rem_minmax(0,1.6fr)_minmax(0,0.8fr)_minmax(0,1fr)_auto]">
        <span />
        <span>Recipient</span>
        <span className="text-right">Amount (USDC)</span>
        <span>Reference</span>
        <span className="w-[46px]" />
      </div>
      <ol className="space-y-3" aria-label="Rows of the batch">
        {rows.map((row, i) => {
          const result = byLine.get(row.line);
          const bad = result && !result.ok;
          return (
            <li key={row.line} className={`jb-row rounded-2xl bg-white p-3.5 ${bad ? 'is-bad' : ''}`}>
              <div className="grid gap-3 md:grid-cols-[2rem_minmax(0,1.6fr)_minmax(0,0.8fr)_minmax(0,1fr)_auto] md:items-end">
                <span className="hidden h-11 w-8 items-center font-mono text-[14px] font-bold text-[var(--jd-sub)] md:flex" aria-hidden="true">{i + 1}</span>
                <Cell label={`Recipient, row ${i + 1}`} visibleLabel="Recipient">
                  <input value={row.recipient} onChange={(e) => onEdit(i, { recipient: e.target.value })} className={CELL} autoComplete="off" spellCheck={false} />
                </Cell>
                <Cell label={`Amount in USDC, row ${i + 1}`} visibleLabel="Amount (USDC)">
                  <input value={row.amount} onChange={(e) => onEdit(i, { amount: e.target.value })} inputMode="decimal" className={`${CELL} text-right font-mono`} autoComplete="off" />
                </Cell>
                <Cell label={`Reference, row ${i + 1}`} visibleLabel="Reference">
                  <input value={row.reference} onChange={(e) => onEdit(i, { reference: e.target.value })} className={CELL} autoComplete="off" />
                </Cell>
                <QuietButton type="button" onClick={() => onRemove(i)} aria-label={`Remove row ${i + 1}`} className="jb-icon-btn w-full">
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  <span className="md:sr-only">Remove</span>
                </QuietButton>
              </div>
              {result ? (
                result.ok && result.payee ? (
                  <>
                    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-[var(--jd-mint-bg)] px-3 py-2 text-[14px] text-[var(--jd-text)]">
                      <span className="inline-flex items-center gap-1.5 font-extrabold text-[var(--jd-ink)]"><Check className="h-4 w-4" aria-hidden="true" />Cleared</span>
                      <span className="font-bold text-[var(--jd-ink)]">{result.payee.name}</span>
                      <span className="font-mono">{result.payee.masked}</span>
                      <span className="inline-flex items-center gap-1"><ShieldCheck className="h-4 w-4" aria-hidden="true" />{verification(result)}</span>
                      <span className="font-mono">{result.feeMinor && review?.feesOn ? `Splashz fee ${usdc(result.feeMinor)}` : ''}</span>
                      {result.receive ? <span className="font-mono">They receive {formatUsdc(BigInt(result.receive.minor))} {result.receive.currency}</span> : null}
                      <span className={result.rail === 'single' ? 'jd-pill jd-pill-info' : 'jd-pill jd-pill-off'}>{railWords(result)}</span>
                    </div>
                    {result.newPayee ? (
                      <p className="mt-2 rounded-xl border-[1.5px] border-[var(--warn)] bg-[var(--warn-bg)] px-3 py-2 text-[14px] leading-5 text-[var(--warn-ink)]">
                        <span className="font-bold">A new payee, found by name.</span> Nobody on your team has saved {result.payee.name}. Check it is the business you mean: <span className="break-all font-mono">{result.payee.address}</span>
                        {result.payee.country ? `, ${result.payee.country}` : ''}.
                      </p>
                    ) : null}
                    {result.duplicateOf ? (
                      <p className="mt-2 rounded-xl border-[1.5px] border-[var(--warn)] bg-[var(--warn-bg)] px-3 py-2 text-[14px] leading-5 text-[var(--warn-ink)]">
                        <span className="font-bold">Already in another batch.</span> The same recipient, amount and reference are in a batch you made in the last 30 days that has not failed or lapsed.
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p role="alert" className="mt-3 flex items-start gap-2 rounded-xl bg-[var(--error-bg)] px-3 py-2 text-[14px] font-semibold text-[var(--error)]">
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{result.error}</span>
                    {result.opens ? <span className="jd-pill jd-pill-wait ml-auto">{result.opens}</span> : null}
                  </p>
                )
              ) : null}
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap gap-3">
        <QuietButton type="button" onClick={onAdd} disabled={rows.length >= BATCH_MAX_PAYMENTS}><Plus className="h-4 w-4" aria-hidden="true" />Add a row</QuietButton>
        <QuietButton type="button" onClick={onCheck} disabled={checking || rows.length === 0}><RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" />{checking ? 'Checking…' : stale ? 'Check the rows' : 'Check again'}</QuietButton>
        {review && review.errorCount > 0 ? <QuietButton type="button" onClick={onRemoveProblems}>Remove the rows that need attention</QuietButton> : null}
      </div>
      {rows.length >= BATCH_MAX_PAYMENTS ? <p className="text-[14px] text-[var(--jd-sub)]">A batch holds at most {BATCH_MAX_PAYMENTS} payments. Split a longer sheet into smaller batches.</p> : null}
      {stale && review ? <p role="status" className="text-[14px] font-semibold text-[var(--warn-ink)]">You changed the rows. Check them again before you go on.</p> : null}

      {review && !stale && !checking && (duplicates > 0 || newPayees > 0) ? (
        <fieldset className="space-y-3 rounded-2xl border-[1.5px] border-[var(--warn)] bg-[var(--warn-bg)] p-4">
          <legend className="px-1 text-[15px] font-bold text-[var(--warn-ink)]">Check before you continue</legend>
          {duplicates > 0 ? (
            <label className="flex min-h-11 items-start gap-3 text-[15px] leading-6 text-[var(--jd-ink)]">
              <input type="checkbox" checked={confirmed.duplicates} onChange={(e) => onConfirm({ duplicates: e.target.checked })} className="mt-1 h-5 w-5 shrink-0 accent-[var(--jd-teal)]" />
              <span>{duplicates === 1 ? 'One payment here is already in' : `${duplicates} payments here are already in`} a batch you made. I mean to pay {duplicates === 1 ? 'it' : 'them'} again.</span>
            </label>
          ) : null}
          {newPayees > 0 ? (
            <label className="flex min-h-11 items-start gap-3 text-[15px] leading-6 text-[var(--jd-ink)]">
              <input type="checkbox" checked={confirmed.newPayees} onChange={(e) => onConfirm({ newPayees: e.target.checked })} className="mt-1 h-5 w-5 shrink-0 accent-[var(--jd-teal)]" />
              <span>I have checked the name, address and country of {newPayees === 1 ? 'the business' : `the ${newPayees} businesses`} found by name, and {newPayees === 1 ? 'it is' : 'they are'} the ones I mean to pay.</span>
            </label>
          ) : null}
        </fieldset>
      ) : null}

      {review && !stale && !checking && banks > 0 ? (
        <fieldset className="space-y-3 rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4">
          <legend className="px-1 text-[15px] font-bold text-[var(--jd-ink)]">For the bank {banks === 1 ? 'payment' : 'payments'}</legend>
          <p className="text-[14px] leading-5 text-[var(--jd-sub)]">A bank payout says what it is for and where the money comes from, as in Payments. Your choice goes with every bank row in this batch.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[14px] font-bold text-[var(--jd-text)]">
              What it is for
              <select value={confirmed.purposeCode} onChange={(e) => onConfirm({ purposeCode: e.target.value })} className={`${CELL} mt-1`}>
                <option value="">Choose</option>
                {PURPOSE_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>{o.label}</option>
                ))}
              </select>
            </label>
            <label className="block text-[14px] font-bold text-[var(--jd-text)]">
              Where the money comes from
              <select value={confirmed.sourceOfFunds} onChange={(e) => onConfirm({ sourceOfFunds: e.target.value })} className={`${CELL} mt-1`}>
                <option value="">Choose</option>
                {SOURCE_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>{o.label}</option>
                ))}
              </select>
            </label>
          </div>
        </fieldset>
      ) : null}

      <div className="flex flex-wrap justify-between gap-3 border-t border-[var(--jd-line)] pt-4">
        <QuietButton type="button" onClick={back}><ArrowLeft className="h-4 w-4" aria-hidden="true" />Back</QuietButton>
        <PrimaryButton type="button" onClick={next} disabled={!ready || shortBy > 0n}>Continue to approval<ArrowRight className="h-4 w-4" aria-hidden="true" /></PrimaryButton>
      </div>
    </div>
  );
}

const CELL = 'jb-cell';

function Cell({ label, visibleLabel, children }: { label: string; visibleLabel: string; children: ReactElement<{ 'aria-label'?: string }> }) {
  return (
    <div className="min-w-0">
      <span className="text-[14px] font-bold text-[var(--jd-text)] md:hidden" aria-hidden="true">{visibleLabel}</span>
      <span className="mt-1 block md:mt-0">{cloneElement(children, { 'aria-label': label })}</span>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone: 'ok' | 'warn' | 'plain' }) {
  return (
    <div className={`rounded-2xl border-[1.5px] p-3 ${tone === 'ok' ? 'border-[var(--jd-mint-ink)] bg-[var(--jd-mint-bg)]' : tone === 'warn' ? 'border-[var(--warn)] bg-[var(--warn-bg)]' : 'border-[var(--jd-line)] bg-white'}`}>
      <dt className="text-[14px] font-bold text-[var(--jd-sub)]">{label}</dt>
      <dd className="mt-1 text-[19px] font-extrabold tabular-nums text-[var(--jd-ink)]">{value}</dd>
    </div>
  );
}
