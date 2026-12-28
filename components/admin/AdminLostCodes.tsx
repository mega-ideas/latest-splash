'use client';

import { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, CircleAlert, Clock3, Inbox, RefreshCcw, XCircle } from 'lucide-react';

import AdminPageHead from '@/components/admin/AdminPageHead';
import IdentityDecision, { Fact, howWords } from '@/components/admin/IdentityDecision';
import { stampWords } from '@/lib/schedule/rules';
import type { CodeResetStaffWire } from '@/lib/server/code-resets';

type Queue = { open: CodeResetStaffWire[]; closed: CodeResetStaffWire[] };

/**
 * People with no way left to answer the code at sign-in. Staff call them, make sure it is them, and type the number the
 * person reads from their own screen. Nothing here turns codes off or shows one: the person sets new ones a day later.
 */
export default function AdminLostCodes({ initial, allowed, problem }: { initial: Queue; allowed: boolean; problem: string | null }) {
  const [queue, setQueue] = useState(initial);
  const [error, setError] = useState<string | null>(problem);
  const [done, setDone] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/lost-codes', { cache: 'no-store' });
      if (!response.ok) throw new Error('refresh failed');
      setQueue((await response.json()) as Queue);
      setError(null);
    } catch {
      setError('The list could not be refreshed, so what is on screen may be out of date. Choose Refresh to try again.');
    }
  }, []);

  const decided = useCallback(async (words: string | null) => {
    setDone(words);
    await refresh();
  }, [refresh]);

  useEffect(() => {
    if (!allowed) return;
    const interval = window.setInterval(() => { void refresh(); }, 60_000);
    return () => window.clearInterval(interval);
  }, [allowed, refresh]);

  return (
    <div className="space-y-6">
      <AdminPageHead
        title="Lost codes"
        aside={allowed ? (
          <button type="button" onClick={() => void refresh()} className="dash-btn dash-btn-ghost ja-btn-sm">
            <RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
        ) : null}
      >
        People who lost every device and every recovery code, so they cannot sign in. Call them on a number we already had. If it is them, they can set new codes 24 hours later. You never see a code, and their old ones work until then.
      </AdminPageHead>

      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-[var(--error)]/30 bg-[var(--error-bg)] px-4 py-3 text-sm font-semibold text-[var(--error)]">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      <div role="status">
        {done ? (
          <p className="flex items-start gap-2 rounded-xl border-2 border-[var(--jd-teal)] bg-[var(--jd-mint-bg)] px-4 py-3 text-sm font-semibold text-[var(--jd-ink)]">
            <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{done}</span>
          </p>
        ) : null}
      </div>

      {!allowed ? (
        <div className="dash-surface px-6 py-8">
          <p className="text-sm font-bold text-[var(--jd-ink)]">This page is for compliance and operations staff.</p>
          <p className="mt-1 text-sm text-[var(--jd-ink)]">Checking who is behind a request is their decision, so support staff do not see it.</p>
        </div>
      ) : queue.open.length === 0 ? (
        <div className="ja-empty px-6 py-10 text-center">
          <Inbox className="mx-auto h-8 w-8 text-[var(--jd-teal)]" aria-hidden="true" />
          <p className="mt-3 text-sm font-bold text-[var(--jd-ink)]">Nobody is locked out</p>
          <p className="mt-1 text-sm text-[var(--jd-ink)]">When somebody asks for new codes, their request appears here and you get an email.</p>
        </div>
      ) : (
        <ul className="space-y-4" aria-label="Requests for new sign-in codes">
          {queue.open.map((r) => <li key={r.id}><RequestCard r={r} onDecided={decided} /></li>)}
        </ul>
      )}

      {allowed && queue.closed.length > 0 ? (
        <section aria-labelledby="closed-lost-codes">
          <h2 id="closed-lost-codes" className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Closed lately</h2>
          <ul className="mt-3 divide-y divide-[var(--jd-line)] dash-surface">
            {queue.closed.map((r) => (
              <li key={r.id} className="space-y-1 px-4 py-3 text-[13px] leading-5 text-[var(--jd-ink)]">
                <p className="flex flex-wrap items-center gap-2">
                  <State r={r} />
                  <span className="font-bold">{r.who.name}</span>
                  <span>{r.org?.name ?? 'No business yet'}</span>
                </p>
                {r.checked ? <p>{howWords(r.checked.how)}</p> : null}
                <p className="text-[var(--jd-sub)]">{r.checked ? `${r.checked.by}, ${stampWords(Date.parse(r.checked.at))}` : `Asked ${stampWords(Date.parse(r.createdAt))}`}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

const STATE: Record<CodeResetStaffWire['status'], [string, string, typeof Clock3]> = {
  checking: ['bg-[var(--gold-tint)] text-[var(--gold-ink)]', 'Waiting for you', Clock3],
  waiting: ['bg-[var(--pending-bg)] text-[var(--ink)]', 'In the 24 hours', Clock3],
  open: ['bg-[var(--pending-bg)] text-[var(--ink)]', 'They can set new codes now', Clock3],
  done: ['bg-[var(--info-bg)] text-[var(--ink)]', 'New codes set', BadgeCheck],
  refused: ['bg-[var(--error-bg)] text-[var(--error)]', 'Closed by us', XCircle],
  stopped: ['bg-[var(--pending-bg)] text-[var(--ink)]', 'Stopped or ran out', XCircle],
};

function State({ r }: { r: CodeResetStaffWire }) {
  const [cls, label, Icon] = STATE[r.status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-bold ${cls}`}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {label}
    </span>
  );
}

function RequestCard({ r, onDecided }: { r: CodeResetStaffWire; onDecided: (words: string | null) => Promise<void> }) {
  const name = `codes-${r.id}`;
  return (
    <article className="overflow-hidden dash-surface" aria-labelledby={name}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--jd-line)] bg-[var(--jd-mint-bg)] px-5 py-3">
        <div>
          <h3 id={name} className="text-base font-black text-[var(--jd-ink)]">{r.who.name}{r.org ? `, ${r.org.name}` : ''}</h3>
          <p className="text-[13px] text-[var(--jd-ink)]">Asked {stampWords(Date.parse(r.createdAt))}</p>
        </div>
        <State r={r} />
      </div>

      <div className="space-y-4 px-5 py-4">
        <dl className="grid gap-x-6 gap-y-4 rounded-xl bg-[var(--jd-mint-bg)] p-4 text-[13px] leading-5 text-[var(--jd-ink)] sm:grid-cols-2">
          <Fact label="What happened"><span className="break-words">“{r.note}”</span></Fact>
          <Fact label="Asked from">{r.device}{r.asked > 1 ? `. ${r.asked} requests in 30 days, so take more care.` : ''}</Fact>
          <Fact label="Their email"><span className="break-all">{r.who.email}</span>{r.who.owner ? <span className="block">An owner of the business</span> : null}</Fact>
          <Fact label="Other owners you can ask">
            {r.otherOwners.length === 0 ? 'None, so take more care.' : r.otherOwners.map((o) => <span key={o.email} className="block break-words">{o.name}, {o.email}</span>)}
          </Fact>
        </dl>
        {r.lostKeyToo ? <p className="text-sm font-semibold leading-6 text-[var(--jd-ink)]">They lost their key too. One call is enough for both: decide here and on Lost keys.</p> : null}
        {r.checked ? (
          <div className="border-l-4 border-[var(--jd-teal)] pl-4 text-[13px] leading-5 text-[var(--jd-ink)]">
            <p className="font-bold">Checked by {r.checked.by}, {stampWords(Date.parse(r.checked.at))}</p>
            <p className="break-words">{howWords(r.checked.how)}</p>
            {r.status === 'waiting' && r.opensAt ? <p>They can set new codes from {stampWords(Date.parse(r.opensAt))}. Stop it here if anybody says it was not them.</p> : null}
          </div>
        ) : (
          <ol className="list-decimal space-y-1 pl-5 text-sm leading-6 text-[var(--jd-ink)]">
            <li>Call the number on their company file. Never use a number or a link from this request or from a new email.</li>
            <li>Look at their ID while they hold it, and ask what happened.</li>
            <li>Ask them to read the request number from their screen, and type it here. Never ask for a sign-in code.</li>
          </ol>
        )}
      </div>

      <IdentityDecision
        name={name}
        who={r.who.name}
        url={`/api/admin/lost-codes/${encodeURIComponent(r.id)}`}
        undecided={r.status === 'checking'}
        askNumber
        words={{
          approve: `Saved. ${r.who.name} can set new codes in 24 hours, and everybody was told.`,
          refuse: `Closed. The codes of ${r.who.name} are as they were, and they were told.`,
        }}
        onDecided={onDecided}
      />
    </article>
  );
}
