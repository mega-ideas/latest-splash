'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, CheckCircle2, CircleHelp, Loader2, XCircle } from 'lucide-react';

import { kindLabel, proposalTitle } from '@/lib/queue/queue-decision';
import {
  findingText,
  interpretReconcileResponse,
  leavesLane,
  reconcilePath,
  reconcileRequestBody,
  recordsShowNotSent,
  type ReconcileOutcome,
  type ReconcileResult,
  type StuckPaymentItem,
} from '@/lib/queue/stuck-payment-view';

/**
 * Approved payments whose outcome nobody recorded (lib/queue/stuck-payments.ts).
 *
 * Each went to the payment route and no result came back: the process that
 * sent it stopped first. Until someone records what happened, the payment can
 * be neither requested again nor counted as paid. Each row says what the
 * records show. Where they settle it, one button closes it as not sent. Where
 * they cannot, the approver checks the payment itself and records which it was.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "14:02 UTC on 25 Sep". The same on the server and in the browser, so the
 *  rendered page does not change under the reader's timezone. */
function utcTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'an unrecorded time';
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} UTC on ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

type Settled = { item: StuckPaymentItem; result: ReconcileResult };

function confirmation(item: StuckPaymentItem, outcome: ReconcileOutcome): string {
  if (outcome === 'SENT') {
    return `Record ${item.amountLabel} as sent?\n\n${item.recommendation}\n\nIt closes as carried out, and nothing more is sent.`;
  }
  if (recordsShowNotSent(item.evidence)) {
    return (
      `Close ${item.amountLabel} as not sent?\n\n${item.recommendation}\n\n` +
      'The records show nothing was sent. It can then be requested again, with new approvals.'
    );
  }
  return (
    `Record ${item.amountLabel} as not sent?\n\n${item.recommendation}\n\n` +
    'Only confirm after checking the payment itself. If it did go, requesting it again would pay it twice.'
  );
}

export default function StuckPaymentsLane({ items }: { items: StuckPaymentItem[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [references, setReferences] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, Settled>>({});

  // Recorded rows stay visible after the refresh drops them from `items`, so
  // the approver who answered sees what was recorded.
  const settled = Object.values(results).filter(
    ({ item, result }) => leavesLane(result) && !items.some((live) => live.id === item.id),
  );
  if (items.length === 0 && settled.length === 0) return null;

  async function record(item: StuckPaymentItem, outcome: ReconcileOutcome) {
    if (!window.confirm(confirmation(item, outcome))) return;

    setBusy(item.id);
    let result: ReconcileResult;
    try {
      const response = await fetch(reconcilePath(item.id), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reconcileRequestBody(outcome, references[item.id])),
      });
      const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      result = interpretReconcileResponse(response.status, body, outcome);
    } catch {
      result = interpretReconcileResponse(0, null, outcome);
    } finally {
      setBusy(null);
    }
    setResults((current) => ({ ...current, [item.id]: { item, result } }));
    if (leavesLane(result)) router.refresh();
  }

  const count = items.length;

  return (
    <section aria-labelledby="stuck-payments-title" className="jd-aq-card is-warn bg-white/85">
      <div className="jd-aq-head">
        <div className="jd-aq-head-title">
          <span className="jd-aq-icon is-warn" aria-hidden="true">
            <CircleHelp className="h-[18px] w-[18px]" />
          </span>
          <div className="min-w-0">
            <h2 id="stuck-payments-title" className="jd-aq-h2">
              Outcome unknown
            </h2>
            <p className="jd-aq-lead">
              Approved and sent for payment, but no result came back. Record what happened.
            </p>
          </div>
        </div>
        {count > 0 && (
          <span className="jd-aq-pill is-wait">
            {count} {count === 1 ? 'payment' : 'payments'}
          </span>
        )}
      </div>

      <div aria-live="polite" className="jd-aq-rows">
        {items.map((item) => {
          const outcome = results[item.id]?.result;
          const working = busy === item.id;
          const locked = item.blockedReason !== null || busy !== null;
          const settledByRecords = recordsShowNotSent(item.evidence);
          const noteId = `${item.id}-finding`;
          return (
            <div key={item.id} className="jd-aq-line flex flex-col gap-3">
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
                <div className="min-w-0">
                  <strong className="jd-aq-who block">{proposalTitle(item.kind)}</strong>
                  {/* Free text (an x402 one quotes the seller): a detail, never the headline. */}
                  <p className="jd-aq-what mt-1 line-clamp-2">{item.recommendation}</p>
                  <p className="jd-aq-meta mt-1">
                    {item.id} · {kindLabel(item.kind)} · {item.waitingLabel}
                  </p>
                </div>
                <span className="jd-aq-money">{item.amountLabel}</span>
              </div>

              <div id={noteId} className="jd-aq-finding border-[var(--warn)] bg-[var(--warn-bg)]">
                <p className="text-[#1F4452]">What the records show</p>
                <p className="mt-0.5 text-[#1F4452]">
                  {findingText(item.evidence, utcTime)}
                  {item.checkHint && (
                    <>
                      {' '}
                      <Link
                        href={item.checkHint.href}
                        className="inline-flex items-center gap-0.5 font-bold text-[#1F4452] underline underline-offset-2 hover:text-[#326273] focus-ring"
                      >
                        {item.checkHint.label}
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </>
                  )}
                </p>
              </div>

              <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-end">
                {item.outcomes.includes('SENT') && (
                  <label className="jd-aq-label md:mr-auto">
                    Reference, if it was sent (optional)
                    <input
                      type="text"
                      inputMode="text"
                      autoComplete="off"
                      maxLength={120}
                      value={references[item.id] ?? ''}
                      onChange={(event) => {
                        const value = event.target.value;
                        setReferences((current) => ({ ...current, [item.id]: value }));
                      }}
                      disabled={locked}
                      placeholder="Transfer or run ID"
                      className="jd-aq-input h-11 w-full bg-white disabled:opacity-45 md:w-60"
                    />
                  </label>
                )}

                {settledByRecords ? (
                  <button
                    type="button"
                    onClick={() => void record(item, 'NOT_SENT')}
                    disabled={locked}
                    aria-describedby={[noteId, item.blockedReason ? `${item.id}-blocked` : null].filter(Boolean).join(' ')}
                    className="jd-aq-btn is-primary h-11 w-full md:w-auto"
                  >
                    {working && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    Close as not sent
                  </button>
                ) : (
                  item.outcomes.map((choice) => (
                    <button
                      key={choice}
                      type="button"
                      onClick={() => void record(item, choice)}
                      disabled={locked}
                      aria-describedby={[noteId, item.blockedReason ? `${item.id}-blocked` : null].filter(Boolean).join(' ')}
                      className="jd-aq-btn h-11 w-full md:w-auto"
                    >
                      {working && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                      {choice === 'SENT' ? 'It was sent' : "It wasn't sent"}
                    </button>
                  ))
                )}
              </div>

              {item.blockedReason && (
                <p id={`${item.id}-blocked`} className="text-[12px] font-semibold text-[#326273]/90 md:text-right">
                  {item.blockedReason}
                </p>
              )}
              {outcome && !leavesLane(outcome) && (
                <p role="alert" className="text-[12px] font-semibold text-[var(--error)] md:text-right">
                  {outcome.message}
                </p>
              )}
            </div>
          );
        })}

        {settled.map(({ item, result }) => (
          <div key={`recorded-${item.id}`} className="jd-aq-line flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <strong className="jd-aq-who block truncate">{proposalTitle(item.kind)}</strong>
              <p className="mt-0.5 truncate text-[13px] font-medium text-[#326273]/90">
                {item.id} · {item.amountLabel}
              </p>
            </div>
            <span
              className={`jd-aq-status ${
                result.kind === 'recorded' && result.outcome === 'SENT'
                  ? 'border-[var(--ok)] bg-[var(--ok-bg)] text-[#1F4452]'
                  : 'border-[#326273]/25 bg-white text-[#1F4452]'
              }`}
            >
              {/* Ink, not --ok, for the words: --ok on --ok-bg is 4.25:1, under
                  4.5:1 at this size. The icon keeps the colour (3:1 is enough
                  for it), and the words say what was recorded. */}
              {result.kind === 'recorded' && result.outcome === 'SENT' ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-[var(--ok)]" aria-hidden="true" />
              ) : (
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {result.message}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
