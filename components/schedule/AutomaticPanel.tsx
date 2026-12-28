'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CircleCheck, CircleAlert, Hand, PauseCircle, PlayCircle, TriangleAlert } from 'lucide-react';

import { call, errorText } from '@/components/transfer/api';
import { Field, Modal, PrimaryButton, QuietButton, TextInput } from '@/components/transfer/ui';
import { newKey, Note, Pill } from '@/components/wallet/parts';
import { formatUsdc } from '@/lib/fees/copy';
import { allowanceLimitProblems, type LimitValues } from '@/lib/limits/rules';
import { ALLOWANCE_DEFAULTS, GRACE_MAX_MINUTES, allowanceSentence, dayMonthYearWords, graceWords, parseAllowanceInput, parseGraceMinutes } from '@/lib/schedule/rules';
import { MONTHLY_CAVEAT, automaticSummary, paymentsOfSchedules, summaryDigest, type AutomaticSummary } from '@/lib/schedule/summary';
import type { AutomaticStatus, ScheduleView } from '@/lib/schedule/views';

const usdc = (minor: string) => `${formatUsdc(BigInt(minor))} USDC`;

const ALLOWANCE_LABEL: Record<string, string> = { none: 'Not given', unreadable: 'Could not be read', active: 'In force', expired: 'Ended', not_started: 'Not started yet', revoked: 'Taken back' };

type Props = {
  status: AutomaticStatus;
  /** Every schedule of the business: the summary lists the payments of those that pay automatically. */
  schedules: ScheduleView[];
  /** The allowance screen is open. The Scheduled tab opens it itself after an owner switches a schedule to automatic. */
  allowanceOpen: boolean;
  onAllowanceOpen: (open: boolean) => void;
  onChanged: () => void;
};

/**
 * Automatic payments (owners): whether Splash can pay with no one present, the
 * allowance the owners signed and what is left of it, the daily limit, the
 * warning window before the first payment of a run, and the kill switch. The
 * allowance is asked for here and signed by the owners' passkeys like any
 * spending rule, after a plain-words summary built from the very values the
 * request is built from; the kill switch and the window are one owner, at once.
 */
export default function AutomaticPanel({ status, schedules, allowanceOpen, onAllowanceOpen, onChanged }: Props) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'plain' | 'error'; text: string } | null>(null);
  const [revoking, setRevoking] = useState(false);
  const allowance = status.allowance;
  const live = allowance.state === 'active';

  async function toggle() {
    setBusy(true);
    setMessage(null);
    const answer = await call('/api/wallet/schedules/automatic', { method: 'POST', body: { action: status.paused ? 'resume' : 'pause' } });
    setBusy(false);
    if (!answer.ok) setMessage({ tone: 'error', text: errorText(answer, 'That did not change. Try again.') });
    else {
      setMessage({ tone: 'plain', text: status.paused ? 'Automatic payments are on again.' : 'Automatic payments are paused. The next run comes to you for approval.' });
      onChanged();
    }
  }

  async function takeBack() {
    setBusy(true);
    setMessage(null);
    const answer = await call('/api/wallet/schedules/automatic/allowance', { method: 'DELETE' });
    setBusy(false);
    setRevoking(false);
    if (!answer.ok) setMessage({ tone: 'error', text: errorText(answer, 'The request to take the allowance back was not made. Try again.') });
    else setMessage({ tone: 'plain', text: 'Your owners are asked to sign taking it back. Until they do it still stands; pausing automatic payments stops them at once.' });
    onChanged();
  }

  return (
    <section aria-labelledby="auto-title" className="dash-block p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="auto-title" className="text-[20px] font-extrabold tracking-tight text-[var(--jd-ink)]">Automatic payments</h2>
          <p className="mt-1 max-w-2xl text-[16px] leading-6 text-[var(--jd-sub)]">
            A schedule set to pay automatically is paid at its time with no one present, but only inside an allowance your owners sign, only to recipients you verified and have paid before. Anything else comes to you for approval.
          </p>
        </div>
        <Pill tone={status.paused ? 'bad' : live && status.payer.ready ? 'ok' : 'wait'}>{status.paused ? 'Paused' : live && status.payer.ready ? 'On' : 'Not ready'}</Pill>
      </div>

      <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4">
          <dt className="text-[14px] font-bold text-[var(--jd-sub)]">Payer</dt>
          <dd className="mt-1 text-[15px] font-bold text-[var(--jd-ink)]">{status.payer.ready ? 'Ready' : 'Not switched on'}</dd>
          <dd className="mt-0.5 text-[13px] leading-5 text-[var(--jd-sub)]">{status.payer.ready ? <span className="font-mono">{status.payer.address}</span> : (status.payer.reason ?? 'Automatic payments are not switched on for your business here yet.')}</dd>
        </div>
        <div className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4">
          <dt className="text-[14px] font-bold text-[var(--jd-sub)]">Allowance</dt>
          <dd className="mt-1 text-[15px] font-bold text-[var(--jd-ink)]">{ALLOWANCE_LABEL[allowance.state] ?? allowance.state}</dd>
          <dd className="mt-0.5 text-[13px] leading-5 text-[var(--jd-sub)]">
            {'perPaymentMaxMinor' in allowance ? (
              <>
                Up to {usdc(allowance.perPaymentMaxMinor)} a payment. {usdc(allowance.spendableNowMinor)} left this month.
                {allowance.expiresAtMs ? (
                  <>
                    {' '}Ends {dayMonthYearWords(Number(allowance.expiresAtMs) - 1)} (UTC).
                  </>
                ) : null}
              </>
            ) : allowance.state === 'none' ? (
              'Give one and your owners sign it.'
            ) : (
              'Splashz could not read it from the network just now.'
            )}
          </dd>
        </div>
        <div className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4">
          <dt className="text-[14px] font-bold text-[var(--jd-sub)]">Daily limit</dt>
          <dd className="mt-1 text-[15px] font-bold tabular-nums text-[var(--jd-ink)]">{usdc(status.dailyCapMinor)}</dd>
          <dd className="mt-0.5 text-[13px] leading-5 text-[var(--jd-sub)]">
            {usdc(status.dailyUsedMinor)} paid automatically in the last 24 hours.
            {status.pendingDailyCapMinor ? ` Your owners have been asked to sign a limit of ${usdc(status.pendingDailyCapMinor)}; the limit above holds until they do.` : ''}
          </dd>
        </div>
        <div className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4">
          <dt className="text-[14px] font-bold text-[var(--jd-sub)]">Pause switch</dt>
          <dd className="mt-1 text-[15px] font-bold text-[var(--jd-ink)]">{status.paused ? 'Paused' : 'Not paused'}</dd>
          <dd className="mt-0.5 text-[13px] leading-5 text-[var(--jd-sub)]">One owner can pause every automatic payment, at once.</dd>
        </div>
      </dl>

      <WarningWindow status={status} onChanged={onChanged} />

      <div className="mt-4 flex flex-wrap gap-3">
        <PrimaryButton type="button" onClick={() => onAllowanceOpen(true)} disabled={!status.payer.ready}>
          <Hand className="h-4 w-4" aria-hidden="true" />
          {live ? 'Change the allowance' : 'Give an allowance'}
        </PrimaryButton>
        <QuietButton type="button" onClick={toggle} disabled={busy}>
          {status.paused ? <PlayCircle className="h-4 w-4" aria-hidden="true" /> : <PauseCircle className="h-4 w-4" aria-hidden="true" />}
          {status.paused ? 'Turn automatic payments back on' : 'Pause all automatic payments'}
        </QuietButton>
        {live || allowance.state === 'not_started' ? (
          revoking ? (
            <span className="inline-flex flex-wrap items-center gap-3" role="group" aria-label="Take the allowance back">
              <QuietButton type="button" onClick={takeBack} disabled={busy} className="jsc-danger">Ask owners to take it back</QuietButton>
              <QuietButton type="button" onClick={() => setRevoking(false)}>Keep it</QuietButton>
            </span>
          ) : (
            <QuietButton type="button" onClick={() => setRevoking(true)}>Take the allowance back</QuietButton>
          )
        ) : null}
      </div>
      <div role="status" className="mt-3 empty:mt-0">{message ? message.tone === 'error' ? <Note tone="error">{message.text}</Note> : <Note>{message.text}</Note> : null}</div>

      <AllowanceModal open={allowanceOpen} onClose={() => onAllowanceOpen(false)} onAsked={onChanged} status={status} schedules={schedules} />
    </section>
  );
}

/** The warning before the first automatic payment of a run: whole minutes, 0 to 60. An owner's own change, in force at once. */
function WarningWindow({ status, onChanged }: { status: AutomaticStatus; onChanged: () => void }) {
  const [minutes, setMinutes] = useState(String(status.graceMinutes));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'plain' | 'error'; text: string } | null>(null);
  const parsed = parseGraceMinutes(minutes);
  const problem = parsed === null ? `Use a whole number of minutes from 0 to ${GRACE_MAX_MINUTES}.` : null;

  async function save() {
    if (parsed === null) return;
    setBusy(true);
    setMessage(null);
    const answer = await call('/api/wallet/schedules/automatic', { method: 'POST', body: { action: 'grace', minutes: parsed } });
    setBusy(false);
    if (!answer.ok) setMessage({ tone: 'error', text: errorText(answer, 'The window was not changed. Try again.') });
    else {
      setMessage({ tone: 'plain', text: 'Saved. It applies to the next run that starts; a run already announced keeps the start it was given.' });
      onChanged();
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="mt-3 rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4 grid gap-3 p-3 sm:grid-cols-[minmax(0,21rem)_auto_minmax(0,1fr)] sm:items-end"
      noValidate
    >
      <Field label="Warning before the first payment" hint="minutes, 0 to 60" htmlFor="grace-minutes" error={problem && minutes !== String(status.graceMinutes) ? problem : null}>
        <TextInput id="grace-minutes" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} className="tabular-nums" />
      </Field>
      <QuietButton type="submit" disabled={busy || parsed === null || parsed === status.graceMinutes}>{busy ? 'Saving…' : 'Save the window'}</QuietButton>
      <div className="min-w-0 text-[14px] leading-5 text-[var(--jd-sub)]">
        <p>{graceWords(status.graceMinutes)}</p>
        <div role="status" className="empty:hidden">{message ? message.tone === 'error' ? <Note tone="error">{message.text}</Note> : <Note>{message.text}</Note> : null}</div>
      </div>
    </form>
  );
}

type Step = 'form' | 'review' | 'asked';

function AllowanceModal({ open, onClose, onAsked, status, schedules }: { open: boolean; onClose: () => void; onAsked: () => void; status: AutomaticStatus; schedules: ScheduleView[] }) {
  // Start from the standard figures, or the business's own limits where they are lower.
  const business: LimitValues = { per_payment: BigInt(status.limits.perPaymentMinor), daily: BigInt(status.limits.dailyMinor), monthly: BigInt(status.limits.monthlyMinor), days: BigInt(status.limits.days) };
  const startAt = (standard: number, limit: bigint, unit: bigint) => String(Math.min(standard, Number(limit / unit)));
  const [perPayment, setPerPayment] = useState(startAt(ALLOWANCE_DEFAULTS.perPaymentUsdc, business.per_payment, 1_000_000n));
  const [daily, setDaily] = useState(startAt(ALLOWANCE_DEFAULTS.dailyUsdc, business.daily, 1_000_000n));
  const [monthly, setMonthly] = useState(startAt(ALLOWANCE_DEFAULTS.monthlyUsdc, business.monthly, 1_000_000n));
  const [days, setDays] = useState(startAt(ALLOWANCE_DEFAULTS.expiresInDays, business.days, 1n));
  const [step, setStep] = useState<Step>('form');
  // The clock the end date is counted from; read again when the owner moves to the summary.
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState<AutomaticSummary | null>(null);
  // The summary the server built when what the owner was shown no longer matched it: it replaces the one built here until they go back.
  const [fromServer, setFromServer] = useState<AutomaticSummary | null>(null);

  // What was typed is read the way the server reads it, and the summary is built from that same result.
  const { form, problems: typed } = parseAllowanceInput({ perPaymentUsdc: perPayment, dailyUsdc: daily, monthlyUsdc: monthly, expiresInDays: days });
  // The business's own limits hold on the page as they do on the server: the same sentences.
  const problems = [...typed, ...allowanceLimitProblems(form, business)];
  const { payments, schedules: running, firstPaymentMs } = paymentsOfSchedules(schedules);
  const built = automaticSummary({ payments, schedules: running, form, graceMinutes: status.graceMinutes, nowMs: now, firstPaymentMs });
  const summary = fromServer ?? built;

  function close() {
    setStep('form');
    setAsked(null);
    setFromServer(null);
    setError(null);
    onClose();
  }

  async function ask() {
    setBusy(true);
    setError(null);
    // What goes with the request is the digest of the summary on this screen. The server builds its own from the schedules as they are
    // now and asks nothing if the two differ.
    let digest: string;
    try {
      digest = await summaryDigest(summary);
    } catch {
      setBusy(false);
      setError('This browser could not check the summary, so nothing was asked. Try another browser.');
      return;
    }
    const answer = await call<{ summary?: AutomaticSummary; code?: string; details?: { summary?: AutomaticSummary } }>('/api/wallet/schedules/automatic/allowance', {
      method: 'POST',
      key: newKey('allowance'),
      body: { perPaymentUsdc: perPayment, dailyUsdc: daily, monthlyUsdc: monthly, expiresInDays: days, summaryDigest: digest },
    });
    setBusy(false);
    if (answer.status === 409 && answer.body?.code === 'summary_changed' && answer.body.details?.summary) {
      setFromServer(answer.body.details.summary);
      setError(null);
      onAsked();
      return;
    }
    if (!answer.ok) setError(errorText(answer, 'The request was not made. Nothing changed.'));
    else {
      setAsked(answer.body?.summary ?? summary);
      setStep('asked');
      onAsked();
    }
  }

  return (
    <Modal open={open} onClose={close} title="Allowance for automatic payments" eyebrow="Your owners sign it" wide={step === 'review'}>
      <div className="jsc-modal">
      {step === 'asked' && asked ? (
        <div className="space-y-4">
          <p className="flex items-start gap-2 text-[15px] leading-6 text-[var(--jd-ink)]"><CircleCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--jd-mint-ink)]" aria-hidden="true" />Your owners have been asked to sign it. Nothing is in force until they do, and you can take it back at any time.</p>
          <p className="rounded-xl bg-[var(--jd-mint-bg)] p-3 text-[13px] leading-5 text-[var(--jd-text)]">{asked.headline}</p>
          <Link href="/dashboard/approve" className="ui-btn ui-btn-primary inline-flex h-11 items-center rounded-xl px-5">Open approvals</Link>
        </div>
      ) : step === 'review' ? (
        <Review
          summary={summary}
          changed={fromServer !== null}
          error={error}
          busy={busy}
          onBack={() => {
            setFromServer(null);
            setStep('form');
          }}
          onAsk={() => void ask()}
        />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (problems.length === 0) {
              setNow(Date.now());
              setFromServer(null);
              setStep('review');
            }
          }}
          className="space-y-4"
          noValidate
        >
          <p className="text-[15px] leading-6 text-[var(--jd-sub)]">Splashz can pay recipients you verified and have paid before, up to these limits, for as long as the allowance lasts. It is signed by your owners&rsquo; passkeys and you can take it back at any time.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Most for one payment" hint="USDC" htmlFor="al-per"><TextInput id="al-per" inputMode="decimal" value={perPayment} onChange={(e) => setPerPayment(e.target.value)} className="tabular-nums" /></Field>
            <Field label="Most in a day" hint="USDC" htmlFor="al-day"><TextInput id="al-day" inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} className="tabular-nums" /></Field>
            <Field label="Most in a month" hint="USDC" htmlFor="al-month"><TextInput id="al-month" inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} className="tabular-nums" /></Field>
            <Field label="Lasts" hint="days, at most a year" htmlFor="al-days"><TextInput id="al-days" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} className="tabular-nums" /></Field>
          </div>
          {problems.length > 0 ? (
            <ul className="space-y-1" aria-label="What to fix">
              {problems.map((p) => (
                <li key={p} className="flex items-start gap-1.5 text-[13px] font-medium text-[var(--error)]"><CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{p}</li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl bg-[var(--jd-mint-bg)] p-3 text-[13px] leading-5 text-[var(--jd-text)]">{allowanceSentence(form)}</p>
          )}
          <Note>The monthly limit is held by the network itself. The daily limit is held by Splashz. {status.dailyCapMinor !== '0' ? `Today it is ${usdc(status.dailyCapMinor)}.` : ''}</Note>
          <div className="flex flex-wrap justify-end gap-3 border-t border-[var(--jd-line)] pt-4">
            <QuietButton type="button" onClick={close}>Cancel</QuietButton>
            <PrimaryButton type="submit" disabled={problems.length > 0}>Check what you are agreeing to</PrimaryButton>
          </div>
        </form>
      )}
      </div>
    </Modal>
  );
}

/**
 * Check this before your owners sign: the summary in plain words, then how often
 * each schedule runs, the exact payments with what the limits would refuse, the
 * limits, the recipients, the end date, the warning window and how to stop. Every
 * figure is read from the summary, which is built from the values the request is
 * made from; the server checks the owner's confirmation against its own copy,
 * and when it differs the owner is shown the new one here and asked again. Every
 * date is a UTC date.
 */
function Review({ summary, changed, error, busy, onBack, onAsk }: { summary: AutomaticSummary; changed: boolean; error: string | null; busy: boolean; onBack: () => void; onAsk: () => void }) {
  return (
    <div className="space-y-4">
      {changed ? (
        <div role="status">
          <Note tone="warn">Something changed while you were reading, so nothing was asked. This is the summary as it is now. Read it, then ask your owners again.</Note>
        </div>
      ) : null}
      <div>
        <h3 className="text-[15px] font-extrabold text-[var(--jd-ink)]">Check this before your owners sign</h3>
        <p className="mt-2 text-base font-bold leading-7 text-[var(--jd-ink)]">{summary.headline}</p>
      </div>

      {summary.schedules.length > 0 ? (
        <section aria-label="How often they run" className="space-y-2">
          <h4 className="text-[13px] font-semibold text-[var(--jd-text)]">How often they run</h4>
          <ul className="divide-y divide-[var(--jd-line)] rounded-xl border border-[var(--jd-line)] bg-white">
            {summary.schedules.map((x) => (
              <li key={x.name} className="px-3 py-2.5">
                <p className="text-[15px] font-semibold text-[var(--jd-ink)]">{x.name}</p>
                <p className="text-[13px] leading-5 text-[var(--jd-sub)]">
                  {x.cadenceText}. {x.runs === 1 ? '1 run' : `${x.runs} runs`} before the allowance ends, {x.paymentCount === 1 ? '1 payment' : `${x.paymentCount} payments`} each run, {usdc(x.runTotalMinor)} a run with Splashz&rsquo;s fee.
                </p>
                {x.notes.map((n) => (
                  <Caution key={n}>{n}</Caution>
                ))}
              </li>
            ))}
          </ul>
          <p className="text-[13px] leading-5 text-[var(--jd-sub)]">{MONTHLY_CAVEAT}</p>
        </section>
      ) : null}

      {summary.payments.length > 0 ? (
        <section aria-label="The payments" className="space-y-2">
          <h4 className="text-[13px] font-semibold text-[var(--jd-text)]">The payments, exactly as you sent them</h4>
          <ul className="divide-y divide-[var(--jd-line)] rounded-xl border border-[var(--jd-line)] bg-white">
            {summary.payments.map((p) => (
              <li key={`${p.schedule ?? ''}-${p.position}`} className="px-3 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <span className="min-w-0 text-[15px] font-semibold text-[var(--jd-ink)]">
                    {p.name}
                    <span className="ml-2 font-mono text-[13px] font-normal text-[var(--jd-sub)]">{p.masked}</span>
                    {p.schedule ? <span className="block text-[13px] font-normal text-[var(--jd-sub)]">{p.schedule}</span> : null}
                  </span>
                  <span className="text-[15px] font-bold tabular-nums text-[var(--jd-ink)]">
                    {usdc(p.amountMinor)}
                    {p.reference ? <span className="ml-2 font-mono text-[13px] font-normal text-[var(--jd-sub)]">{p.reference}</span> : null}
                  </span>
                </div>
                {p.notes.map((n) => (
                  <Caution key={n}>{n}</Caution>
                ))}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <dl className="grid gap-3 sm:grid-cols-2">
        <Figure label="Most for one payment" value={usdc(summary.perPaymentMinor)} />
        <Figure label="Most in a day" value={usdc(summary.dailyMinor)} note="Held by Splashz." />
        <Figure label="Most in a month" value={usdc(summary.monthlyMinor)} note="Held by the network itself." />
        <div className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4">
          <dt className="text-[14px] font-bold text-[var(--jd-sub)]">The allowance ends</dt>
          <dd className="mt-1 text-[15px] font-bold text-[var(--jd-ink)]">{summary.endsOnText}</dd>
          <dd className="text-[13px] leading-5 text-[var(--jd-sub)]">At the end of that day.</dd>
        </div>
        <div className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4 sm:col-span-2">
          <dt className="text-[14px] font-bold text-[var(--jd-sub)]">Recipients</dt>
          <dd className="mt-1 text-[15px] font-semibold text-[var(--jd-ink)]">{summary.recipients.length > 0 ? summary.recipients.join(', ') : 'None yet'}</dd>
        </div>
        <div className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4 sm:col-span-2">
          <dt className="text-[14px] font-bold text-[var(--jd-sub)]">Warning before the first payment</dt>
          <dd className="mt-1 text-[13px] leading-5 text-[var(--jd-sub)]">{summary.graceText}</dd>
        </div>
        <div className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4 sm:col-span-2">
          <dt className="text-[14px] font-bold text-[var(--jd-sub)]">How to stop</dt>
          <dd className="mt-1 text-[13px] leading-5 text-[var(--jd-sub)]">{summary.stopText}</dd>
        </div>
      </dl>

      {error ? <Note tone="error">{error}</Note> : null}
      <div className="flex flex-wrap justify-end gap-3 border-t border-[var(--jd-line)] pt-4">
        <QuietButton type="button" onClick={onBack}>Change the limits</QuietButton>
        <PrimaryButton type="button" onClick={onAsk} disabled={busy}>{busy ? 'Asking…' : 'Ask my owners to sign'}</PrimaryButton>
      </div>
    </div>
  );
}

/** What the limits would refuse, in words, with an icon: the meaning is never in a colour alone. */
function Caution({ children }: { children: string }) {
  return (
    <p className="mt-1.5 flex items-start gap-1.5 text-[13px] font-medium leading-5 text-[var(--jd-text)]">
      <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--warn)]" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl border-[1.5px] border-[var(--jd-line)] bg-white p-4">
      <dt className="text-[14px] font-bold text-[var(--jd-sub)]">{label}</dt>
      <dd className="mt-1 text-[15px] font-bold tabular-nums text-[var(--jd-ink)]">{value}</dd>
      {note ? <dd className="text-[13px] leading-5 text-[var(--jd-sub)]">{note}</dd> : null}
    </div>
  );
}
