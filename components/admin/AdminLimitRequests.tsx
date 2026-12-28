'use client';

import { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, CircleAlert, Clock3, Inbox, Loader2, RefreshCcw, XCircle } from 'lucide-react';

import AdminPageHead from '@/components/admin/AdminPageHead';
import { decisionBody, decisionChoices, type DecisionChoice } from '@/lib/limits/decision';
import { DECLINE_REASON_MIN, LARGE_GRANT_LINES, REASON_MAX, formatLimit } from '@/lib/limits/rules';
import { stampWords } from '@/lib/schedule/rules';
import type { StaffRequestWire } from '@/lib/server/business-limits';

type Queue = { open: StaffRequestWire[]; recent: StaffRequestWire[] };
type Choice = DecisionChoice;

/**
 * Owners' requests for higher limits on automatic payments, for compliance and
 * operations staff. An approval does not change the limit: it starts a 24 hour
 * notice, the owners are told, and any owner can cancel before it starts. The
 * card shows the business beside the request: its KYB tier, the answers it gave
 * and the proposal worked out from them, and its last 30 days of use. A grant
 * above a large-grant line needs two different staff (one compliance, one
 * operations): the card says which approval it is waiting for and does not offer
 * the first approver the button again. Every decision is written to the
 * business's trail under the staff member's address.
 */
export default function AdminLimitRequests({ initial, allowed, problem }: { initial: Queue; allowed: boolean; problem: string | null }) {
  const [queue, setQueue] = useState(initial);
  const [error, setError] = useState<string | null>(problem);

  // A refresh that fails is said, never swallowed: the queue on screen would otherwise look current when it is not.
  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/limits', { cache: 'no-store' });
      if (!response.ok) throw new Error('refresh failed');
      setQueue((await response.json()) as Queue);
      setError(null);
    } catch {
      setError('The list could not be refreshed, so what is on screen may be out of date. Choose Refresh to try again.');
    }
  }, []);

  useEffect(() => {
    if (!allowed) return;
    const interval = window.setInterval(() => { void refresh(); }, 30_000);
    return () => window.clearInterval(interval);
  }, [allowed, refresh]);

  return (
    <div className="space-y-6">
      <AdminPageHead
        title="Limit requests"
        aside={allowed ? (
          <button type="button" onClick={() => void refresh()} className="dash-btn dash-btn-ghost ja-btn-sm">
            <RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
        ) : null}
      >
        Owners asking for a higher limit on automatic payments. An approval starts a 24 hour notice: the owners are told, any owner can cancel, and the limit changes only when the notice has passed.
        <span className="mt-2 block">
          Taking the daily limit above {formatLimit('daily', LARGE_GRANT_LINES.daily)} or the monthly limit above {formatLimit('monthly', LARGE_GRANT_LINES.monthly)} needs two people: one from compliance and one from operations. The notice starts only after the second approves.
        </span>
      </AdminPageHead>

      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-[var(--error)]/30 bg-[var(--error-bg)] px-4 py-3 text-sm font-semibold text-[var(--error)]">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {!allowed ? (
        <div className="dash-surface px-6 py-8">
          <p className="text-sm font-bold text-[var(--jd-ink)]">This page is for compliance and operations staff.</p>
          <p className="mt-1 text-sm text-[var(--jd-ink)]">Limit requests are a risk decision, so support staff do not see them or decide them.</p>
        </div>
      ) : queue.open.length === 0 ? (
        <div className="ja-empty px-6 py-10 text-center">
          <Inbox className="mx-auto h-8 w-8 text-[var(--jd-teal)]" aria-hidden="true" />
          <p className="mt-3 text-sm font-bold text-[var(--jd-ink)]">No requests waiting</p>
          <p className="mt-1 text-sm text-[var(--jd-ink)]">When an owner asks for a higher limit it appears here, oldest first.</p>
        </div>
      ) : (
        <ul className="space-y-4" aria-label="Requests waiting for a decision">
          {queue.open.map((request) => (
            <li key={request.id}>
              <RequestCard request={request} onDecided={refresh} onError={setError} />
            </li>
          ))}
        </ul>
      )}

      {allowed && queue.recent.length > 0 ? (
        <section aria-labelledby="recent-limits">
          <h2 id="recent-limits" className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Decided lately</h2>
          <ul className="mt-2 space-y-2">
            {queue.recent.map((request) => (
              <li key={request.id} className="space-y-1 rounded-lg bg-white px-4 py-3 text-[13px] text-[var(--jd-ink)]">
                <div className="flex flex-wrap items-center gap-2">
                  <Outcome request={request} />
                  <span className="font-bold">{request.org.name}</span>
                </div>
                <p>{request.label}: {request.requestedWords} asked{request.grantedWords ? `, ${request.grantedWords} approved` : ''}</p>
                <p className="text-[var(--jd-sub)]">{request.decidedBy ? `Decided by ${request.decidedBy.replace('operator:', '')}` : 'Cancelled by the owner'}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Outcome({ request }: { request: StaffRequestWire }) {
  const map: Record<StaffRequestWire['phase'], [string, string, typeof BadgeCheck]> = {
    asked: ['bg-[var(--gold-tint)] text-[var(--gold-ink)]', 'Waiting', Clock3],
    waiting: ['bg-[var(--info-bg)] text-[var(--ink)]', 'Approved, notice running', BadgeCheck],
    in_force: ['bg-[var(--info-bg)] text-[var(--ink)]', 'In force', BadgeCheck],
    declined: ['bg-[var(--error-bg)] text-[var(--error)]', 'Declined', XCircle],
    cancelled: ['bg-[var(--pending-bg)] text-[var(--ink)]', 'Cancelled by the owner', XCircle],
  };
  const [cls, label, Icon] = map[request.phase];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-bold ${cls}`}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {label}
    </span>
  );
}

function RequestCard({ request, onDecided, onError }: { request: StaffRequestWire; onDecided: () => Promise<void>; onError: (message: string | null) => void }) {
  const [choice, setChoice] = useState<Choice>('approve');
  const [smaller, setSmaller] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [here, setHere] = useState<string | null>(null);
  // Once the decision is saved the card is closed: a second click on a card that is still on screen would only replay it.
  const [saved, setSaved] = useState<Choice | null>(null);
  // The first of two approvals is saved but decides nothing: the card stays, and says what it is waiting for.
  const [firstSaved, setFirstSaved] = useState(false);
  const mustWait = request.approvals.youApprovedFirst && choice !== 'decline';
  const days = request.kind === 'days';
  const declineShort = choice === 'decline' && reason.replace(/\s+/g, ' ').trim().length < DECLINE_REASON_MIN;
  const smallerMissing = choice === 'approve_smaller' && smaller.trim() === '';

  async function send() {
    setBusy(true);
    setHere(null);
    onError(null);
    try {
      const response = await fetch(`/api/admin/limits/${request.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(decisionBody(request, choice, { smaller, reason })),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; stage?: string };
      if (!response.ok) {
        setHere(body.error ?? 'The decision was not saved. Nothing was changed.');
        return;
      }
      if (body.stage === 'first_approval') setFirstSaved(true);
      else setSaved(choice);
      await onDecided();
    } catch {
      setHere('Could not reach Splashz. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  }

  // When someone else has given the first of two approvals, the figure is theirs: the card offers to agree with it, or to decline.
  const options = decisionChoices(request);

  return (
    <article className="overflow-hidden dash-surface" aria-labelledby={`limit-${request.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--jd-line)] bg-[var(--jd-mint-bg)] px-5 py-3">
        <div>
          <h3 id={`limit-${request.id}`} className="text-base font-black text-[var(--jd-ink)]">{request.org.name}</h3>
          <p className="text-[13px] text-[var(--jd-ink)]">Asked by {request.requestedBy}, {stampWords(Date.parse(request.requestedAt))}</p>
          <p className="text-[13px] text-[var(--jd-sub)]">{request.earlierRequests === 0 ? 'The first request from this business.' : `${request.earlierRequests} earlier ${request.earlierRequests === 1 ? 'request' : 'requests'} from this business.`}</p>
        </div>
        <Outcome request={request} />
      </div>

      <div className="space-y-4 px-5 py-4">
        <div>
          <p className="text-[13px] font-bold text-[var(--jd-sub)]">{request.label}</p>
          <p className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[var(--jd-ink)]">
            <span className="text-base tabular-nums">{request.currentWords}</span>
            <span aria-hidden="true">to</span>
            <span className="sr-only">is asked to be raised to</span>
            <span className="text-2xl font-black tabular-nums">{request.requestedWords}</span>
          </p>
          <ApprovalsNote request={request} />
        </div>
        <blockquote className="border-l-4 border-[var(--jd-teal)] pl-4 text-sm leading-6 text-[var(--jd-ink)]">{request.reason}</blockquote>
        <BusinessContext request={request} />
      </div>

      {firstSaved || (request.approvals.youApprovedFirst && !saved) ? (
        <div role="status" className="space-y-2 border-t border-[var(--jd-line)] bg-[var(--info-bg)] px-5 py-4 text-[13px] font-semibold text-[var(--jd-ink)]">
          <p className="flex items-start gap-2">
            <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>You approved this first. It needs a second approval from {request.approvals.waitingFor ?? 'the other team'} staff, and from a different person. Nothing has started and the owners have been told nothing.</span>
          </p>
          <p className="pl-6 font-normal">If you have changed your mind, you can still decline it.</p>
        </div>
      ) : null}

      {saved ? (
        <div role="status" className="flex items-start gap-2 border-t border-[var(--jd-line)] bg-[var(--info-bg)] px-5 py-4 text-[13px] font-semibold text-[var(--jd-ink)]">
          <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Decision saved. {saved === 'decline' ? 'The owners have been told it was declined and why.' : 'The owners will be told it is approved and when it starts.'} It leaves this list when it refreshes.</span>
        </div>
      ) : (
      <div className="space-y-3 border-t border-[var(--jd-line)] px-5 py-4">
        <div role="group" aria-label="Decision" className="flex flex-wrap gap-2">
          {options.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={choice === value}
              onClick={() => setChoice(value)}
              className={`min-h-11 rounded-lg border px-3 text-[13px] font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--jd-teal)] ${choice === value ? 'border-[var(--jd-teal)] bg-[var(--jd-teal-deep)] text-white' : 'border-[var(--jd-line)] bg-white text-[var(--jd-ink)] hover:bg-[var(--jd-mint-bg)]'}`}
            >
              {label}
            </button>
          ))}
        </div>

        {choice === 'approve' ? (
          <p className="text-[13px] leading-5 text-[var(--jd-ink)]">The limit stays {request.currentWords} for 24 hours. The owners are told it is approved and when it starts, and any of them can cancel it before then.</p>
        ) : null}

        {choice === 'approve_smaller' ? (
          <div>
            <label htmlFor={`smaller-${request.id}`} className="text-[13px] font-bold text-[var(--jd-ink)]">Figure to approve ({days ? 'days' : 'USDC'}), above {request.currentWords} and below {request.requestedWords}</label>
            <input
              id={`smaller-${request.id}`}
              value={smaller}
              onChange={(e) => setSmaller(e.target.value)}
              inputMode={days ? 'numeric' : 'decimal'}
              autoComplete="off"
              className="mt-1.5 h-11 w-full max-w-xs rounded-lg border border-[var(--jd-sub)] bg-white px-3 text-sm tabular-nums text-[var(--jd-ink)] focus:border-[var(--jd-teal)] focus:outline-none focus:ring-2 focus:ring-[var(--jd-shadow)]"
            />
          </div>
        ) : null}

        {choice === 'decline' ? (
          <div>
            <label htmlFor={`reason-${request.id}`} className="text-[13px] font-bold text-[var(--jd-ink)]">Why, in plain words (the owner reads this)</label>
            <textarea
              id={`reason-${request.id}`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={REASON_MAX}
              className="mt-1.5 min-h-24 w-full rounded-lg border border-[var(--jd-sub)] bg-white px-3 py-2 text-sm leading-6 text-[var(--jd-ink)] focus:border-[var(--jd-teal)] focus:outline-none focus:ring-2 focus:ring-[var(--jd-shadow)]"
            />
            <p className="mt-1 text-[13px] text-[var(--jd-sub)]">At least {DECLINE_REASON_MIN} characters. Say what would change the answer.</p>
          </div>
        ) : null}

        {here ? (
          <p role="alert" className="flex items-start gap-2 rounded-lg bg-[var(--error-bg)] px-3 py-2 text-[13px] font-semibold text-[var(--error)]">
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{here}</span>
          </p>
        ) : null}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={busy || declineShort || smallerMissing || mustWait}
            onClick={() => void send()}
            className="dash-btn ja-btn-sm"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {choice === 'decline' ? 'Decline and tell the owners' : choice === 'approve_smaller' ? 'Approve the smaller figure' : request.approvals.needed === 2 && !request.approvals.first ? `Give the first approval for ${request.requestedWords}` : `Approve ${request.approvals.first?.figureWords ?? request.requestedWords}`}
          </button>
        </div>
      </div>
      )}
    </article>
  );
}

/** What approving takes: one person, or two (one from each team), and where a first approval stands. */
function ApprovalsNote({ request }: { request: StaffRequestWire }) {
  const a = request.approvals;
  if (a.first) {
    return (
      <p className="mt-2 text-[13px] leading-5 text-[var(--jd-ink)]">
        <span className="font-bold">First approval given</span> by {a.first.by} ({a.first.role}) for {a.first.figureWords}, {stampWords(Date.parse(a.first.at))}. {a.youApprovedFirst ? 'You cannot approve it again.' : `It needs a second approval from ${a.waitingFor ?? 'the other team'} staff.`} The 24 hour notice starts only after the second.
      </p>
    );
  }
  if (a.needed === 2) {
    return (
      <p className="mt-2 text-[13px] leading-5 text-[var(--jd-ink)]">
        <span className="font-bold">Two approvals needed</span> if you approve it as asked: one from compliance and one from operations, from two different people. The first approval starts nothing. To approve a figure up to {formatLimit(request.kind, request.kind === 'monthly' ? LARGE_GRANT_LINES.monthly : LARGE_GRANT_LINES.daily)}, choose a smaller figure; that takes one.
      </p>
    );
  }
  return <p className="mt-2 text-[13px] leading-5 text-[var(--jd-sub)]">One approval is enough for this figure.</p>;
}

/** The business beside its request: its KYB tier, the answers it gave, and the last 30 days of automatic payments. Everything here is shown as text. */
function BusinessContext({ request }: { request: StaffRequestWire }) {
  const c = request.context;
  const answers = c.answers;
  return (
    <div className="grid gap-4 rounded-xl bg-[var(--jd-mint-bg)] p-4 text-[13px] leading-5 text-[var(--jd-ink)] sm:grid-cols-3" role="group" aria-label={`About ${request.org.name}`}>
      <div>
        <h4 className="font-black text-[var(--jd-ink)]">Verification</h4>
        <dl className="mt-1.5 space-y-1">
          <div><dt className="inline text-[var(--jd-sub)]">KYB tier: </dt><dd className="inline font-bold">{c.kybTier ?? 'not recorded'}</dd></div>
          <div><dt className="inline text-[var(--jd-sub)]">State: </dt><dd className="inline font-bold">{c.kybStateWords}</dd></div>
        </dl>
      </div>
      <div>
        <h4 className="font-black text-[var(--jd-ink)]">What they told us</h4>
        {answers ? (
          <>
            <dl className="mt-1.5 space-y-1">
              <div><dt className="inline text-[var(--jd-sub)]">Each month: </dt><dd className="inline font-bold">{answers.monthlyText}</dd></div>
              <div><dt className="inline text-[var(--jd-sub)]">Payments a week: </dt><dd className="inline font-bold">{answers.perWeekText}</dd></div>
              <div><dt className="inline text-[var(--jd-sub)]">First transfer in: </dt><dd className="inline font-bold">{answers.firstText}</dd></div>
            </dl>
            <p className="mt-1.5">
              {answers.startedFromAnswers ? 'Started at' : 'A new business like this would start at'} {answers.proposedWords.per_payment} a payment, {answers.proposedWords.daily} a day and {answers.proposedWords.monthly} a month.
              {' '}Their answers work out to {answers.wantedWords.per_payment}, {answers.wantedWords.daily} and {answers.wantedWords.monthly}.
            </p>
          </>
        ) : (
          <p className="mt-1.5 text-[var(--jd-sub)]">They have not answered the three questions.</p>
        )}
      </div>
      <div>
        <h4 className="font-black text-[var(--jd-ink)]">Last 30 days</h4>
        <p className="mt-1.5 text-[var(--jd-sub)]">Automatic payments only. Manual transfers are not counted.</p>
        <dl className="mt-1.5 space-y-1">
          <div><dt className="inline text-[var(--jd-sub)]">Automatic payments: </dt><dd className="inline font-bold tabular-nums">{c.use30.payments}</dd></div>
          <div><dt className="inline text-[var(--jd-sub)]">Paid in all: </dt><dd className="inline font-bold tabular-nums">{c.use30.totalWords}</dd></div>
          <div><dt className="inline text-[var(--jd-sub)]">Largest payment: </dt><dd className="inline font-bold tabular-nums">{c.use30.largestWords}</dd></div>
          <div><dt className="inline text-[var(--jd-sub)]">Busiest day: </dt><dd className="inline font-bold tabular-nums">{c.use30.busiestDayWords}</dd></div>
        </dl>
      </div>
    </div>
  );
}
