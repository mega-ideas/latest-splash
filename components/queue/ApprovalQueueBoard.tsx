'use client';

import { useRef, useState, type RefObject } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  CircleSlash,
  FileText,
  Loader2,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';

import LocalTime from '@/components/LocalTime';
import {
  interpretSubmitResponse,
  isFinal,
  kindLabel,
  proposalTitle,
  submitPath,
  submitRequestBody,
  type DecisionOutcome,
  type QueueDecision,
} from '@/lib/queue/queue-decision';

export type QueueLaneKey =
  | 'PENDING_APPROVALS'
  | 'COMPLIANCE_HOLDS'
  | 'EXPIRING_QUOTES'
  | 'FAILED_SETTLEMENTS'
  | 'ANOMALY_HALTS';

export type QueueItem = {
  id: string;
  recommendation: string;
  kind: string;
  maker: string;
  amountLabel: string;
  approvalsCollected: number;
  requiredApprovers: number;
  risk: 'LOW' | 'MEDIUM' | 'HIGH';
  expiryLabel: string;
  reason?: string;
  /** The canonical hash of what the approver is looking at. Sent with the
   *  decision, so a proposal that changed after the page loaded is refused
   *  instead of signed unseen. Live proposals only. */
  approvalHash?: string;
  /** Who the money goes to, as the proposal names them; null when it does not. */
  payee?: string | null;
  /** When it was asked for (ISO), shown in the viewer's own time. */
  askedAt?: string;
};

export type QueueLaneData = { key: QueueLaneKey; label: string; items: QueueItem[] };

type Decided = QueueItem & { outcome: DecisionOutcome };

/* Risk pills use semantic state tokens (W9.0 rule): a brand accent is never
   a risk/error signal. The word carries the level; the border and tint carry
   its colour. The tokens as text on their own tints are under 4.5:1 at 13px
   (--warn 3.72, --ok 4.25); ink is 8.75:1 or more on every tint. */
export function riskClass(risk: QueueItem['risk']) {
  if (risk === 'HIGH') return 'border-[var(--error)] bg-[var(--error-bg)] text-[#1F4452]';
  if (risk === 'MEDIUM') return 'border-[var(--warn)] bg-[var(--warn-bg)] text-[#1F4452]';
  return 'border-[var(--ok)] bg-[var(--ok-bg)] text-[#1F4452]';
}

const RISK_WORD: Record<QueueItem['risk'], string> = { LOW: 'Low risk', MEDIUM: 'Medium risk', HIGH: 'High risk' };

/** How each answer reads on the page: the server's words in ink, with the
 *  state's colour on the rule and the icon, so colour is never the only
 *  signal. The words used to take the colour, and --warn is 4.1:1 here. */
const outcomeTone: Record<DecisionOutcome['kind'], { icon: LucideIcon; rule: string; iconTone: string; label: string }> = {
  executed: { icon: CheckCircle2, rule: 'border-[var(--ok)]', iconTone: 'text-[var(--ok)]', label: 'Sent' },
  'approved-not-sent': { icon: AlertTriangle, rule: 'border-[var(--warn)]', iconTone: 'text-[var(--warn)]', label: 'Approved, not sent' },
  rejected: { icon: CircleSlash, rule: 'border-[#326273]/40', iconTone: 'text-[#326273]', label: 'Rejected' },
  closed: { icon: CircleSlash, rule: 'border-[#326273]/40', iconTone: 'text-[#326273]', label: 'No longer open' },
  recorded: { icon: ShieldCheck, rule: 'border-[var(--info)]', iconTone: 'text-[var(--info)]', label: 'Approval recorded' },
  held: { icon: ShieldAlert, rule: 'border-[var(--warn)]', iconTone: 'text-[var(--warn)]', label: 'Held for compliance' },
  changed: { icon: RotateCw, rule: 'border-[var(--warn)]', iconTone: 'text-[var(--warn)]', label: 'Changed since loaded' },
  refused: { icon: XCircle, rule: 'border-[var(--error)]', iconTone: 'text-[var(--error)]', label: 'Not approved' },
  'signed-out': { icon: XCircle, rule: 'border-[var(--error)]', iconTone: 'text-[var(--error)]', label: 'Signed out' },
  unreachable: { icon: AlertTriangle, rule: 'border-[var(--warn)]', iconTone: 'text-[var(--warn)]', label: 'No answer' },
};

/** "USD 12,400.00" drawn as the figure, then its currency, smaller. */
function Money({ label }: { label: string }) {
  const space = label.indexOf(' ');
  if (space < 0) return <span className="jd-aq-money">{label}</span>;
  return (
    <span className="jd-aq-money">
      {label.slice(space + 1)}
      <small>{label.slice(0, space)}</small>
    </span>
  );
}

/** Two letters for the row's avatar: the payee's, or the kind's. */
function initials(item: QueueItem) {
  const words = (item.payee ?? proposalTitle(item.kind)).replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'P';
  return (words.length === 1 ? words[0].slice(0, 2) : `${words[0][0]}${words[1][0]}`).toUpperCase();
}

const ASKED_AT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };

function ApproverMarks({ collected, required }: { collected: number; required: number }) {
  if (required === 0) return <span className="jd-aq-marks">Approved by policy</span>;
  return (
    <span className="jd-aq-marks">
      <span aria-hidden="true">
        {Array.from({ length: required }, (_, index) => (
          <span key={index} className={index < collected ? 'jd-aq-mark is-on' : 'jd-aq-mark'} />
        ))}
      </span>
      {collected} of {required} approved
    </span>
  );
}

function OutcomeLine({ outcome }: { outcome: DecisionOutcome }) {
  const tone = outcomeTone[outcome.kind];
  const Icon = tone.icon;
  return (
    <div className={`border-l-2 ${tone.rule} pl-3`}>
      <p className="flex items-start gap-2 text-[13px] font-semibold leading-5 text-[#1F4452]">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone.iconTone}`} aria-hidden="true" />
        <span>{outcome.message}</span>
      </p>
      {outcome.kind === 'executed' && outcome.ref && (
        <p className="mt-1 pl-6 font-mono text-[12px] text-[#326273]/90">Reference {outcome.ref}</p>
      )}
      {(outcome.kind === 'changed' || outcome.kind === 'unreachable') && (
        <button type="button" onClick={() => window.location.reload()} className="jd-aq-btn mt-2 ml-6">
          <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          Reload the queue
        </button>
      )}
      {outcome.kind === 'signed-out' && (
        <Link href="/login" className="jd-aq-btn mt-2 ml-6">
          Sign in
        </Link>
      )}
    </div>
  );
}

export default function ApprovalQueueBoard({
  live,
}: {
  /** This workspace's proposals waiting for a decision. */
  live: QueueItem[];
}) {
  const [openItems, setOpenItems] = useState<QueueItem[]>(live);
  const [decided, setDecided] = useState<Decided[]>([]);
  const [notes, setNotes] = useState<Record<string, DecisionOutcome>>({});
  const [inFlight, setInFlight] = useState<Record<string, QueueDecision>>({});
  const [confirmingReject, setConfirmingReject] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [reviewingId, setReviewingId] = useState<string | null>(live[0]?.id ?? null);
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);

  // The one under review: the row last opened, or the first still waiting
  // once that one has been decided.
  const reviewing = openItems.find((row) => row.id === reviewingId) ?? openItems[0] ?? null;
  const hasNothingWaiting = openItems.length === 0;

  /** Open a row in the review panel. On a narrow window the panel sits under
   *  the list, so it is brought into view; focus moves to its heading either way. */
  function handleReview(item: QueueItem) {
    setReviewingId(item.id);
    setConfirmingReject(null);
    window.requestAnimationFrame(() => {
      const heading = detailHeadingRef.current;
      if (!heading) return;
      const isStacked = window.matchMedia('(max-width: 1099.98px)').matches;
      const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (isStacked) heading.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'start' });
      heading.focus({ preventScroll: true });
    });
  }

  /**
   * Send the decision and show what the server says came of it. Nothing on
   * this page claims a payment went unless the response says it was executed
   * (lib/queue/queue-decision.ts).
   */
  async function decide(item: QueueItem, decision: QueueDecision) {
    if (inFlight[item.id]) return;
    setConfirmingReject(null);
    setInFlight((current) => ({ ...current, [item.id]: decision }));

    let outcome: DecisionOutcome;
    try {
      const response = await fetch(submitPath(item.id), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(submitRequestBody(item, decision)),
      });
      const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      outcome = interpretSubmitResponse(response.status, body, decision);
    } catch {
      outcome = interpretSubmitResponse(0, null, decision);
    }

    setInFlight((current) => {
      const next = { ...current };
      delete next[item.id];
      return next;
    });
    setStatus(`${proposalTitle(item.kind)}: ${outcome.message}`);

    if (isFinal(outcome)) {
      setOpenItems((current) => current.filter((row) => row.id !== item.id));
      setDecided((current) => [{ ...item, outcome }, ...current]);
      setNotes((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
    } else {
      setNotes((current) => ({ ...current, [item.id]: outcome }));
      if (outcome.kind === 'recorded') {
        setOpenItems((current) =>
          current.map((row) =>
            row.id === item.id
              ? { ...row, approvalsCollected: outcome.approvalsCollected, requiredApprovers: outcome.requiredApprovers }
              : row,
          ),
        );
      }
    }

    if (outcome.kind === 'executed') toast.success('Payment sent', { description: `${proposalTitle(item.kind)}, ${item.amountLabel}` });
    else if (outcome.kind === 'recorded') toast.success('Approval recorded', { description: outcome.message });
    else if (outcome.kind === 'rejected') toast('Payment rejected', { description: `${proposalTitle(item.kind)}, ${item.amountLabel}` });
    else if (outcome.kind === 'closed') toast(outcomeTone.closed.label, { description: outcome.message });
    else toast.error(outcomeTone[outcome.kind].label, { description: outcome.message });
  }

  return (
    <>
      {/* Screen-reader announcement of the latest decision and its outcome. */}
      <p aria-live="polite" className="sr-only">{status}</p>

      <section aria-labelledby="queue-live-heading" className="jd-aq-card bg-white/80">
        <div className="jd-aq-head">
          <div className="jd-aq-head-title">
            <span className="jd-aq-icon" aria-hidden="true"><ShieldCheck className="h-[18px] w-[18px]" /></span>
            <div className="min-w-0">
              <h2 id="queue-live-heading" className="jd-aq-h2 is-big">Waiting for your decision</h2>
              <p className="jd-aq-lead">
                Approving re-checks policy and compliance, then sends the payment once every approver has signed.
                Rejecting returns it to the maker.
              </p>
            </div>
          </div>
          <span className={hasNothingWaiting ? 'jd-aq-count is-zero' : 'jd-aq-count'} aria-label={`${openItems.length} waiting`}>
            {openItems.length}
          </span>
        </div>

        {hasNothingWaiting ? (
          <div className="jd-aq-empty">
            <span className="jd-aq-empty-icon" aria-hidden="true"><ShieldCheck className="h-6 w-6" /></span>
            <p className="jd-aq-empty-title">Nothing is waiting for a decision in this workspace</p>
            <p className="jd-aq-empty-text">
              A payment at or above your approval threshold appears here once its maker authorizes it.
            </p>
          </div>
        ) : (
          <div className="jd-aq-split">
            <ul className="jd-aq-list" aria-label="Payments waiting for your decision">
              {openItems.map((item) => {
                const isReviewing = reviewing?.id === item.id;
                return (
                  <li key={item.id} className={isReviewing ? 'jd-aq-row is-selected' : 'jd-aq-row'}>
                    <span className="jd-aq-avatar" aria-hidden="true">{initials(item)}</span>
                    <div className="jd-aq-row-main">
                      <div className="jd-aq-row-top">
                        <strong className="jd-aq-who">
                          {proposalTitle(item.kind)}
                          {item.payee ? <span> to {item.payee}</span> : null}
                        </strong>
                        <Money label={item.amountLabel} />
                      </div>
                      {/* The recommendation is free text (an x402 one quotes the seller), so it is a detail under a headline Splash wrote. */}
                      <p className="jd-aq-what line-clamp-2">{item.recommendation}</p>
                      <p className="jd-aq-meta">
                        Asked by <b>{item.maker}</b>
                        {item.askedAt ? (
                          <>
                            {', '}
                            <LocalTime value={item.askedAt} options={ASKED_AT} />
                          </>
                        ) : null}
                      </p>
                    </div>
                    <div className="jd-aq-row-foot">
                      <span className="jd-aq-chips">
                        <ApproverMarks collected={item.approvalsCollected} required={item.requiredApprovers} />
                        <span className={`rounded-full border px-2.5 py-0.5 text-[13px] font-bold ${riskClass(item.risk)}`}>
                          {RISK_WORD[item.risk]}
                        </span>
                        <span className="jd-aq-pill is-time">{item.expiryLabel}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleReview(item)}
                        aria-expanded={isReviewing}
                        aria-controls="queue-review-panel"
                        className={isReviewing ? 'jd-aq-btn is-primary' : 'jd-aq-btn'}
                      >
                        Review
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            {reviewing && (
              <ReviewPanel
                item={reviewing}
                busy={inFlight[reviewing.id]}
                isConfirmingReject={confirmingReject === reviewing.id}
                note={notes[reviewing.id]}
                headingRef={detailHeadingRef}
                onApprove={() => decide(reviewing, 'APPROVE')}
                onAskReject={() => setConfirmingReject(reviewing.id)}
                onKeep={() => setConfirmingReject(null)}
                onReject={() => decide(reviewing, 'REJECT')}
              />
            )}
          </div>
        )}
      </section>

      {decided.length > 0 && (
        <section aria-labelledby="queue-decided-heading" className="jd-aq-card is-quiet bg-white/70">
          <div className="jd-aq-head">
            <h2 id="queue-decided-heading" className="jd-aq-h2">Decided just now</h2>
          </div>
          <ul className="jd-aq-rows">
            {decided.map((item) => (
              <li key={`${item.id}-${item.outcome.kind}`} className="jd-aq-line grid gap-2 md:grid-cols-[1fr_1.4fr] md:items-start">
                <div className="min-w-0">
                  <strong className="text-sm text-[#1F4452]">{proposalTitle(item.kind)}</strong>
                  <p className="jd-aq-what mt-0.5 line-clamp-2">{item.recommendation}</p>
                  <p className="jd-aq-meta mt-0.5 truncate">
                    {item.id} · {item.amountLabel}
                  </p>
                </div>
                <OutcomeLine outcome={item.outcome} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/**
 * The proposal under review, and the decision on it. Approve and Reject are
 * the board's own decide(): the submit route, with the approval hash of what
 * is shown here. Nothing on this panel approves anything else.
 */
function ReviewPanel({
  item,
  busy,
  isConfirmingReject,
  note,
  headingRef,
  onApprove,
  onAskReject,
  onKeep,
  onReject,
}: {
  item: QueueItem;
  busy: QueueDecision | undefined;
  isConfirmingReject: boolean;
  note: DecisionOutcome | undefined;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onApprove: () => void;
  onAskReject: () => void;
  onKeep: () => void;
  onReject: () => void;
}) {
  const isApproving = busy === 'APPROVE';
  const isRejecting = busy === 'REJECT';
  return (
    <aside id="queue-review-panel" aria-labelledby="queue-review-title" className="jd-aq-detail">
      <div className="jd-aq-detail-inner flex flex-col gap-4">
        <div>
          <span className="jd-aq-eyebrow">
            <FileText className="h-4 w-4" aria-hidden="true" />
            Proposal
          </span>
          <h3 id="queue-review-title" ref={headingRef} tabIndex={-1} className="jd-aq-detail-title">
            {item.payee ?? proposalTitle(item.kind)}
          </h3>
          <p className="jd-aq-detail-sub">{kindLabel(item.kind)}</p>
        </div>

        <dl className="jd-aq-facts">
          <div className="jd-aq-fact">
            <dt>Amount</dt>
            <dd><Money label={item.amountLabel} /></dd>
          </div>
          <div className="jd-aq-fact">
            <dt>To</dt>
            <dd>{item.payee ?? 'Named in the payment details'}</dd>
          </div>
          <div className="jd-aq-fact">
            <dt>Asked by</dt>
            <dd>{item.maker}</dd>
          </div>
          {item.askedAt ? (
            <div className="jd-aq-fact">
              <dt>Asked</dt>
              <dd><LocalTime value={item.askedAt} options={ASKED_AT} /></dd>
            </div>
          ) : null}
          <div className="jd-aq-fact">
            <dt>Approvals</dt>
            <dd><ApproverMarks collected={item.approvalsCollected} required={item.requiredApprovers} /></dd>
          </div>
          <div className="jd-aq-fact">
            <dt>Risk</dt>
            <dd>
              <span className={`rounded-full border px-2.5 py-0.5 text-[13px] font-bold ${riskClass(item.risk)}`}>{RISK_WORD[item.risk]}</span>
            </dd>
          </div>
          <div className="jd-aq-fact">
            <dt>Time to decide</dt>
            <dd>{item.expiryLabel}</dd>
          </div>
          <div className="jd-aq-fact">
            <dt>Reference</dt>
            <dd className="is-mono">{item.id}</dd>
          </div>
        </dl>

        <p className="jd-aq-ask">{item.recommendation}</p>

        {isConfirmingReject ? (
          <div
            role="group"
            aria-label={`Confirm rejecting this ${proposalTitle(item.kind).toLowerCase()}, ${item.amountLabel}`}
            className="jd-aq-confirm"
            onKeyDown={(event) => {
              if (event.key === 'Escape') onKeep();
            }}
          >
            <p>Reject and return it to the maker?</p>
            <div className="jd-aq-confirm-actions">
              <button type="button" autoFocus onClick={onKeep} className="jd-aq-btn">
                Keep it
              </button>
              <button type="button" onClick={onReject} className="jd-aq-btn is-danger-solid">
                Reject payment
              </button>
            </div>
          </div>
        ) : (
          <div className="jd-aq-decide" aria-busy={busy ? true : undefined}>
            <button type="button" disabled={Boolean(busy)} onClick={onApprove} className="jd-aq-btn is-gold is-wide">
              {isApproving ? (
                <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              )}
              {isApproving ? 'Approving…' : 'Approve'}
            </button>
            <button type="button" disabled={Boolean(busy)} onClick={onAskReject} className="jd-aq-btn is-danger is-wide">
              {isRejecting ? (
                <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
              ) : (
                <XCircle className="h-4 w-4" aria-hidden="true" />
              )}
              {isRejecting ? 'Rejecting…' : 'Reject'}
            </button>
          </div>
        )}

        {note && <OutcomeLine outcome={note} />}

        <p className="jd-aq-foot-note">Policy and compliance are checked again when you approve. Nothing is sent until every approver has signed.</p>
      </div>
    </aside>
  );
}
