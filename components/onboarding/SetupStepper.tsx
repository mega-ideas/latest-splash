'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Check, Clock3, FileText, ShieldCheck, Sparkles } from 'lucide-react';

import StartQuestions from '@/components/limits/StartQuestions';
import type { OnboardingState, OnboardingStep } from '@/lib/server/onboarding';
import SecuritySteps from '@/components/security/SecuritySteps';
import { setupSummary } from '@/lib/setup-page/view';

/**
 * Account setup (Jade, 19 Dec 2026 handoff, Dashboard-Setup board). One card
 * holds what must happen before money can move: a meter in segments, then a
 * row per required step with a dot (a check for done, a clock for waiting on
 * Splash, a number for to do) and either its status or its action. Beside it,
 * what the business check asks for and where the check stands.
 *
 * Every status is DERIVED server-side from real records
 * (lib/server/onboarding.ts); this only renders it and posts the two actions
 * that are its own (terms, profile). The business check and approvals link to
 * the surfaces that already own them. Once the required steps are done they
 * fold away, and what is left is how to keep the account safe (the radar's
 * steps: save your passkey, a second way in, a second person) and what comes
 * next.
 */
export default function SetupStepper({ state }: { state: OnboardingState }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState({ legalName: '', registrationNumber: '', addressCountry: '' });
  // The registered address. Optional here; once any part is typed, the town is needed with it.
  const [address, setAddress] = useState({ streetName: '', townName: '', postCode: '' });
  const hasAddress = Object.values(address).some((v) => v.trim());
  // What the answers to the three questions started the business at, said once they are saved (the questions then leave the page).
  const [started, setStarted] = useState<string | null>(null);
  const summary = setupSummary(state);
  const required = state.steps.slice(0, summary.requiredTotal);
  const recipient = state.steps.find((s) => s.id === 'recipient');

  async function post(path: string, body?: unknown) {
    setBusy(path);
    setError(null);
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!res.ok) {
        // A refusal the server explains (only an owner may change the
        // registered name, and not once verification has started) is shown
        // as it is; anything else is a plain retry.
        const answer = (await res.json().catch(() => null)) as { error?: unknown; code?: unknown } | null;
        if (typeof answer?.code === 'string' && typeof answer.error === 'string') {
          setError(answer.error);
          return;
        }
        throw new Error(String(res.status));
      }
      router.refresh();
    } catch {
      setError('That did not save. Try again.');
    } finally {
      setBusy(null);
    }
  }

  function action(step: OnboardingStep): ReactNode {
    if (step.done) return null;
    if (step.id === 'terms') {
      return (
        <div className="mt-3 flex w-fit flex-wrap items-center gap-3 rounded-2xl bg-white px-4 py-2">
          <Link href="/terms-of-service" className="inline-flex min-h-11 items-center text-sm font-bold text-[var(--mint-jade-text)] underline underline-offset-4">
            Read the terms
          </Link>
          <button
            type="button"
            onClick={() => post('/api/onboarding/terms')}
            disabled={busy !== null}
            className="dash-btn-gold inline-flex min-h-11 items-center gap-2 px-5 text-sm disabled:opacity-60"
          >
            {busy === '/api/onboarding/terms' ? 'Saving…' : `Accept version ${state.termsVersion}`}
          </button>
        </div>
      );
    }
    if (step.id === 'profile') {
      return (
        <form
          className="mt-4 grid max-w-xl gap-3 rounded-2xl bg-white p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void post('/api/onboarding/profile', hasAddress ? { ...profile, address } : profile);
          }}
        >
          <label className="grid gap-1.5 text-[13.5px] font-bold text-[var(--ink-text)]">
            Legal name
            <input
              required
              minLength={2}
              autoComplete="organization"
              value={profile.legalName}
              onChange={(e) => setProfile((p) => ({ ...p, legalName: e.target.value }))}
              className={FIELD}
            />
          </label>
          <label className="grid gap-1.5 text-[13.5px] font-bold text-[var(--ink-text)]">
            Registration number
            <input
              required
              minLength={2}
              placeholder="SSM, UEN, ACRA, DTI, NPWP…"
              value={profile.registrationNumber}
              onChange={(e) => setProfile((p) => ({ ...p, registrationNumber: e.target.value }))}
              className={FIELD}
            />
          </label>
          <label className="grid gap-1.5 text-[13.5px] font-bold text-[var(--ink-text)]">
            Country (two letters)
            <input
              required
              minLength={2}
              maxLength={2}
              placeholder="MY"
              autoComplete="country"
              value={profile.addressCountry}
              onChange={(e) => setProfile((p) => ({ ...p, addressCountry: e.target.value }))}
              className={`${FIELD} w-28 uppercase`}
            />
          </label>
          <label className="grid gap-1.5 text-[13.5px] font-bold text-[var(--ink-text)]">
            Registered address (street, optional)
            <input maxLength={70} autoComplete="street-address" value={address.streetName} onChange={(e) => setAddress((a) => ({ ...a, streetName: e.target.value }))} className={FIELD} />
          </label>
          <label className="grid gap-1.5 text-[13.5px] font-bold text-[var(--ink-text)]">
            Town or city
            <input required={hasAddress} maxLength={35} autoComplete="address-level2" value={address.townName} onChange={(e) => setAddress((a) => ({ ...a, townName: e.target.value }))} className={FIELD} />
          </label>
          <label className="grid gap-1.5 text-[13.5px] font-bold text-[var(--ink-text)]">
            Postcode
            <input maxLength={16} autoComplete="postal-code" value={address.postCode} onChange={(e) => setAddress((a) => ({ ...a, postCode: e.target.value }))} className={`${FIELD} w-40`} />
          </label>
          <button type="submit" disabled={busy !== null} className="dash-btn-gold mt-1 inline-flex min-h-11 w-fit items-center gap-2 px-5 text-sm disabled:opacity-60">
            {busy === '/api/onboarding/profile' ? 'Saving…' : 'Save profile'}
          </button>
        </form>
      );
    }
    return null;
  }

  return (
    <div className={`grid gap-6 xl:items-start ${summary.complete ? 'max-w-4xl' : 'xl:grid-cols-[minmax(0,1fr)_340px]'}`}>
      <div className="grid min-w-0 gap-6">
        {/* Before money can move: where you are, then each required step. */}
        <section className="dash-surface p-5 sm:p-7" aria-labelledby="setup-progress-title">
          <p className="flex items-center gap-2 text-[13.5px] font-bold text-[var(--mint-jade-text)]">
            <ShieldCheck aria-hidden="true" className="h-4 w-4" />
            Before money can move
          </p>
          <h2 id="setup-progress-title" className="mt-2 text-[28px] font-black leading-tight tracking-[-0.03em] text-[var(--ink-outline)]">
            {summary.complete ? 'Setup is complete' : `${summary.requiredDone} of ${summary.requiredTotal} done`}
          </h2>
          <p className="mt-1.5 max-w-2xl text-[15px] leading-6 text-[var(--ink-sub)]">{summary.subline}</p>

          {!summary.complete ? (
            <ul className="mt-4 flex flex-wrap gap-2" aria-label="What the colours mean">
              <Legend tone="done">Done</Legend>
              <Legend tone="wait">Waiting on Splashz</Legend>
              <Legend tone="turn">Your turn</Legend>
            </ul>
          ) : null}

          <div
            role="progressbar"
            aria-label="Required setup steps done"
            aria-valuemin={0}
            aria-valuemax={summary.requiredTotal}
            aria-valuenow={summary.requiredDone}
            aria-valuetext={summary.progress}
            className="mt-4 grid gap-2"
            style={{ gridTemplateColumns: `repeat(${summary.requiredTotal}, minmax(0, 1fr))` }}
          >
            {required.map((step) => (
              <span
                key={step.id}
                className={`h-3 rounded-full border-2 border-[var(--ink-outline)] ${
                  step.done ? 'bg-[var(--mint-jade)]' : step.pending ? 'bg-[var(--gold-base)]' : 'bg-white'
                }`}
              />
            ))}
          </div>
          {!summary.complete ? <p className="mt-3 text-[13.5px] leading-5 text-[var(--ink-sub)]">{summary.unlocks}</p> : null}

          {summary.next ? (
            <Link href={summary.next.href} className="dash-btn mt-4 inline-flex min-h-11 items-center gap-2 px-5 text-sm">
              Next: {summary.next.title}
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          ) : null}

          {error ? (
            <p role="alert" className="mt-4 rounded-xl border-[1.5px] border-[var(--error)]/40 bg-[var(--error-bg)] px-3.5 py-2.5 text-sm font-semibold text-[var(--error)]">{error}</p>
          ) : null}

          {/* The rail: one row per required step. Folded once all are done. */}
          <details open={!summary.complete}>
          <summary className={summary.complete ? 'mt-3 inline-flex min-h-11 cursor-pointer items-center text-sm font-extrabold text-[var(--ink-outline)] underline underline-offset-4' : 'hidden'}>See the {summary.requiredTotal} steps</summary>
          <ol className="mt-5 divide-y divide-[var(--mint-slab)] border-t border-[var(--mint-slab)]" aria-label="Setup steps">
            {required.map((step, i) => {
              const isNext = summary.next?.id === step.id;
              return (
                <li key={step.id} aria-current={isNext ? 'step' : undefined}>
                  <StepCard id={step.id} compact={step.done} next={isNext}>
                    <StepDot n={i + 1} done={step.done} pending={step.pending} />
                    <div className="min-w-0 flex-1">
                      <h3 className="text-[16px] font-extrabold leading-6 text-[var(--ink-text)]">{step.title}</h3>
                      <p className="mt-0.5 max-w-2xl text-[14px] leading-6 text-[var(--ink-sub)]">{step.detail}</p>
                      {action(step)}
                    </div>
                    <div className="flex shrink-0 items-center gap-2 sm:pt-0.5">
                      {step.done ? (
                        <Chip tone="done">Done</Chip>
                      ) : step.pending ? (
                        <Link href={step.href} className="dash-btn-ghost inline-flex min-h-11 items-center px-4 text-sm">See where it stands</Link>
                      ) : step.id === 'terms' || step.id === 'profile' ? (
                        <Chip tone={isNext ? 'turn' : 'mute'}>{isNext ? 'Your turn' : 'To do'}</Chip>
                      ) : (
                        <Link href={step.href} className="dash-btn-ghost inline-flex min-h-11 items-center gap-2 px-4 text-sm">
                          Open
                          <ArrowRight aria-hidden="true" className="h-4 w-4" />
                        </Link>
                      )}
                    </div>
                  </StepCard>
                </li>
              );
            })}
          </ol>
          </details>
        </section>

        {/* Safe before busy: what protects the account comes ahead of using it. It can be done while the check runs. */}
        <SecuritySteps />

        {summary.after.length > 0 ? (
          <section className="dash-surface p-5 sm:p-7" aria-labelledby="setup-after-title">
            <h2 id="setup-after-title" className="text-[22px] font-black tracking-[-0.03em] text-[var(--ink-outline)]">What comes next</h2>
            <ul className="mt-4 grid gap-3 sm:grid-cols-2">
              {summary.after.map((a) => (
                <li key={a.href}>
                  <Link href={a.href} className="flex h-full min-h-24 flex-col justify-between gap-2 rounded-2xl border-2 border-[var(--ink-outline)] bg-white p-4 transition-colors hover:bg-[var(--mint-well)]">
                    <span className="text-sm font-extrabold text-[var(--ink-text)]">{a.label}</span>
                    <span className="text-[13.5px] leading-5 text-[var(--ink-sub)]">{a.detail}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* The three questions that set the starting limits: for a new business only, not a step, and nothing waits on them. */}
        {state.limitStart.ask || started ? (
          <section id="usage" className="dash-surface scroll-mt-24 p-5 sm:p-7">
            <h2 className="text-[22px] font-black tracking-[-0.03em] text-[var(--ink-outline)]">How you will use Splashz</h2>
            {started ? (
              <p role="status" className="mt-2 max-w-2xl text-[15px] leading-6 text-[var(--ink-sub)]">{started} You can see this, and ask Splashz for more, in Settings, Limits.</p>
            ) : (
              <>
                <p className="mt-2 max-w-2xl text-[15px] leading-6 text-[var(--ink-sub)]">
                  We use your answers to set your starting limits on automatic payments. A rough figure is fine: it is your estimate, you can lower any limit yourself at any time, and you can ask Splashz for more.
                </p>
                <div className="mt-4">
                  <StartQuestions
                    onSaved={(start) => {
                      setStarted(start.headline ?? 'Your answers are saved.');
                      router.refresh();
                    }}
                  />
                </div>
              </>
            )}
          </section>
        ) : null}

        {/* Recommended: not needed to move money. After setup, "What comes next" says this. */}
        {!summary.complete ? (
        <section className="dash-surface p-5 sm:p-7" aria-labelledby="setup-recommended-title">
          <h2 id="setup-recommended-title" className="text-[22px] font-black tracking-[-0.03em] text-[var(--ink-outline)]">Recommended</h2>
          <p className="mt-1 text-[15px] leading-6 text-[var(--ink-sub)]">Not needed to move money, but your first week goes smoother with them.</p>
          <ul className="mt-4 divide-y divide-[var(--mint-slab)] border-t border-[var(--mint-slab)]">
            {recipient ? (
              <Recommended
                done={recipient.done}
                title={recipient.title}
                detail={recipient.detail}
                status={recipient.done ? 'Done' : 'Optional'}
                href={recipient.href}
                cta="Add recipient"
              />
            ) : null}
            <Recommended title="Invite your team" detail="Staff prepare payments, approvers approve them, and viewers only look." href="/dashboard/settings#team" cta="Invite" />
            <Recommended title="Send your first payment" detail="Try a small one to a Splashz business first." href="/dashboard/transfer" cta="Send a payment" />
          </ul>
        </section>
        ) : null}
      </div>

      {/* What the check asks for: only while there is still a check to pass. */}
      {!summary.complete ? (
      <aside className="grid min-w-0 gap-6" aria-label="About the business check">
        <section className="dash-surface p-5 sm:p-6" aria-labelledby="setup-docs-title">
          <p className="flex items-center gap-2 text-[13.5px] font-bold text-[var(--mint-jade-text)]">
            <FileText aria-hidden="true" className="h-4 w-4" />
            What we need from you
          </p>
          <h2 id="setup-docs-title" className="mt-2 text-[18px] font-extrabold tracking-[-0.02em] text-[var(--ink-outline)]">Business check documents</h2>
          <ul className="mt-3 divide-y divide-[var(--mint-slab)] border-t border-[var(--mint-slab)]">
            {DOCUMENTS.map((d) => (
              <li key={d.title} className="py-3">
                <p className="text-[14.5px] font-bold text-[var(--ink-text)]">{d.title}</p>
                <p className="mt-0.5 text-[13px] leading-5 text-[var(--ink-sub)]">{d.detail}</p>
              </li>
            ))}
          </ul>
          <p className="mt-3 flex items-start gap-2 border-t border-[var(--mint-slab)] pt-3 text-[13.5px] leading-5 text-[var(--ink-sub)]">
            <ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[var(--mint-jade-text)]" />
            We never ask for documents by email or WhatsApp. Give them only inside Splashz.
          </p>
        </section>

          <section className="jade-balance rounded-[20px] border-2 border-[var(--ink-outline)] p-5 text-white sm:p-6" aria-labelledby="setup-wait-title">
            <p id="setup-wait-title" className="flex items-center gap-2 text-[13.5px] font-bold text-[var(--mint-bright)]">
              <Sparkles aria-hidden="true" className="h-4 w-4" />
              While you wait
            </p>
            <p className="mt-2 text-[15.5px] leading-6 text-white">
              You can add recipients, invite your team and ask Zeke anything now. Money moves once Splashz signs off your business check.
            </p>
            <dl className="mt-4 grid gap-0 text-[14px]">
              <div className="flex items-center justify-between gap-3 border-t border-white/20 py-3">
                <dt className="text-white/85">Business check</dt>
                <dd className="text-right font-bold text-white">{KYB_WORDS[state.kyb.state]}</dd>
              </div>
            </dl>
            {state.kyb.reason ? <p className="border-t border-white/20 pt-3 text-[13.5px] leading-5 text-white/90">{state.kyb.reason}</p> : null}
          </section>
      </aside>
      ) : null}
    </div>
  );
}

const FIELD =
  'min-h-12 rounded-xl border-[1.5px] border-[var(--ink-faint)] bg-white px-3.5 text-[15px] font-medium text-[var(--ink-text)] shadow-[-3px_3px_0_var(--mint-well)] focus:border-[var(--mint-jade)] focus:outline-none focus:ring-4 focus:ring-[var(--mint-jade)]/20';

/** What the business check asks for. Copy from the design; statuses are not shown because the check's provider owns them. */
const DOCUMENTS = [
  { title: 'Company registration', detail: 'For example your SSM profile in Malaysia' },
  { title: 'Directors and beneficial owners', detail: 'Names, roles and how much each owns' },
  { title: 'Proof of business address', detail: 'A recent bill or bank statement' },
  { title: 'ID card or passport for each director and owner', detail: 'Checked by Splashz staff' },
  { title: 'What you will pay, and where', detail: 'Expected monthly volume and the countries you pay' },
  { title: 'Source of funds', detail: 'You declare where the money comes from each time you add money' },
] as const;

const KYB_WORDS: Record<OnboardingState['kyb']['state'], string> = {
  REGISTERED: 'Not started',
  KYB_SUBMITTED: 'Being checked',
  KYB_PROVIDER_APPROVED: 'Provider checks passed',
  KYB_ADMIN_APPROVED: 'Approved',
  ACTIVE: 'Signed off',
  REJECTED: 'Declined',
  SUSPENDED: 'Paused',
};

/** One required step's row: the next one is tinted, and one already done takes less room than one still to do. */
function StepCard({ id, compact, next, children }: { id: string; compact: boolean; next: boolean; children: ReactNode }) {
  return (
    <section
      id={id}
      className={`flex scroll-mt-24 flex-col gap-3 sm:flex-row sm:items-start sm:gap-4 ${compact ? 'py-3.5' : 'py-5'} ${
        next ? '-mx-3 rounded-2xl bg-[var(--mint-well)] px-3' : ''
      }`}
    >
      {children}
    </section>
  );
}

function StepDot({ n, done, pending }: { n: number; done: boolean; pending?: boolean }) {
  if (done) {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-[var(--ink-outline)] bg-[var(--mint-jade-text)] text-white" aria-hidden="true">
        <Check className="h-4 w-4" strokeWidth={3} />
      </span>
    );
  }
  if (pending) {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-[var(--ink-outline)] bg-[var(--gold-base)] text-[var(--ink-outline)]" aria-hidden="true">
        <Clock3 className="h-4 w-4" />
      </span>
    );
  }
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-dashed border-[var(--ink-faint)] text-[13px] font-bold text-[var(--ink-sub)]" aria-hidden="true">
      {n}
    </span>
  );
}

type ChipTone = 'done' | 'wait' | 'turn' | 'mute';
const CHIP: Record<ChipTone, string> = {
  done: 'bg-[var(--ok-bg)] text-[var(--mint-jade-text)]',
  wait: 'bg-[var(--warn-bg)] text-[var(--warn-ink)]',
  turn: 'bg-white text-[var(--ink-text)] border-[1.5px] border-[var(--ink-outline)]',
  mute: 'bg-[var(--surface-soft-row)] text-[var(--ink-sub)]',
};
const DOT: Record<ChipTone, string> = {
  done: 'bg-[var(--mint-jade-text)]',
  wait: 'bg-[var(--warn-ink)]',
  turn: 'bg-[var(--ink-text)]',
  mute: 'bg-[var(--ink-faint)]',
};

function Chip({ tone, children }: { tone: ChipTone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-bold ${CHIP[tone]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${DOT[tone]}`} aria-hidden="true" />
      {children}
    </span>
  );
}

function Legend({ tone, children }: { tone: ChipTone; children: ReactNode }) {
  return (
    <li>
      <Chip tone={tone}>{children}</Chip>
    </li>
  );
}

function Recommended({ title, detail, href, cta, done, status }: { title: string; detail: string; href: string; cta: string; done?: boolean; status?: string }) {
  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <h3 className="text-[16px] font-extrabold leading-6 text-[var(--ink-text)]">{title}</h3>
        <p className="mt-0.5 text-[14px] leading-6 text-[var(--ink-sub)]">{detail}</p>
      </div>
      {status ? <Chip tone={done ? 'done' : 'mute'}>{status}</Chip> : null}
      {done ? null : (
        <Link href={href} className="dash-btn-ghost inline-flex min-h-11 shrink-0 items-center px-4 text-sm">
          {cta}
        </Link>
      )}
    </li>
  );
}
