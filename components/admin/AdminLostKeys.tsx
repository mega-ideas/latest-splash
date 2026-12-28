'use client';

import { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, CircleAlert, Clock3, Inbox, Loader2, RefreshCcw, XCircle } from 'lucide-react';

import AdminPageHead from '@/components/admin/AdminPageHead';
import { DECLINE_REASON_MIN, REASON_MAX } from '@/lib/limits/rules';
import { stampWords } from '@/lib/schedule/rules';
import type { LostKeyStaffWire } from '@/lib/server/lost-key';
import { CHECK_METHODS } from '@/lib/wallet/lost-key-words';

type Queue = { open: LostKeyStaffWire[]; closed: LostKeyStaffWire[] };
type Choice = 'approve' | 'refuse';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--jd-teal)]';
const FIELD = 'mt-1.5 w-full rounded-lg border border-[var(--jd-sub)] bg-white px-3 py-2 text-base leading-6 text-[var(--jd-ink)] focus:border-[var(--jd-teal)] focus:outline-none focus:ring-2 focus:ring-[var(--jd-shadow)] sm:text-sm';

/**
 * Owners who told us they lost the key they sign with. Staff do one thing: make
 * sure who is asking, and write down how. Another owner or the backup key still
 * has to say yes after that, and only the business's own keys change the wallet.
 */
export default function AdminLostKeys({ initial, allowed, problem }: { initial: Queue; allowed: boolean; problem: string | null }) {
  const [queue, setQueue] = useState(initial);
  const [error, setError] = useState<string | null>(problem);
  const [done, setDone] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/lost-keys', { cache: 'no-store' });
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
        title="Lost keys"
        aside={allowed ? (
          <button type="button" onClick={() => void refresh()} className="dash-btn dash-btn-ghost ja-btn-sm">
            <RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
        ) : null}
      >
        Owners who cannot sign any more. Make sure who is asking, on a number we already had. Then another owner or their backup key says yes. You open no wallet and move no money here.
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
          <p className="mt-1 text-sm text-[var(--jd-ink)]">Checking who is behind a lost key is their decision, so support staff do not see it.</p>
        </div>
      ) : queue.open.length === 0 ? (
        <div className="ja-empty px-6 py-10 text-center">
          <Inbox className="mx-auto h-8 w-8 text-[var(--jd-teal)]" aria-hidden="true" />
          <p className="mt-3 text-sm font-bold text-[var(--jd-ink)]">Nobody has lost a key</p>
          <p className="mt-1 text-sm text-[var(--jd-ink)]">When an owner says so, their request appears here and you get an email.</p>
        </div>
      ) : (
        <ul className="space-y-4" aria-label="Lost key requests">
          {queue.open.map((r) => <li key={r.id}><RequestCard r={r} onDecided={decided} /></li>)}
        </ul>
      )}

      {allowed && queue.closed.length > 0 ? (
        <section aria-labelledby="closed-lost-keys">
          <h2 id="closed-lost-keys" className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Closed lately</h2>
          <ul className="mt-3 divide-y divide-[var(--jd-line)] dash-surface">
            {queue.closed.map((r) => (
              <li key={r.id} className="space-y-1 px-4 py-3 text-[13px] leading-5 text-[var(--jd-ink)]">
                <p className="flex flex-wrap items-center gap-2">
                  <State status={r.status} />
                  <span className="font-bold">{r.who.name}</span>
                  <span>{r.org.name}</span>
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

/** "video_call: what I saw" as staff read it. */
function howWords(how: string): string {
  const method = CHECK_METHODS.find((m) => how.startsWith(`${m.code}: `));
  return method ? `${method.label}. ${how.slice(method.code.length + 2)}` : how;
}

const STATE: Record<LostKeyStaffWire['status'], [string, string, typeof Clock3]> = {
  checking: ['bg-[var(--gold-tint)] text-[var(--gold-ink)]', 'Waiting for you', Clock3],
  approving: ['bg-[var(--pending-bg)] text-[var(--ink)]', 'Waiting for another owner or the backup key', Clock3],
  ready: ['bg-[var(--pending-bg)] text-[var(--ink)]', 'Making a new key', Clock3],
  changing: ['bg-[var(--pending-bg)] text-[var(--ink)]', 'Their keys are signing it in', Clock3],
  done: ['bg-[var(--info-bg)] text-[var(--ink)]', 'New key in', BadgeCheck],
  refused: ['bg-[var(--error-bg)] text-[var(--error)]', 'Refused', XCircle],
  cancelled: ['bg-[var(--pending-bg)] text-[var(--ink)]', 'Taken back', XCircle],
};

function State({ status }: { status: LostKeyStaffWire['status'] }) {
  const [cls, label, Icon] = STATE[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-bold ${cls}`}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {label}
    </span>
  );
}

function RequestCard({ r, onDecided }: { r: LostKeyStaffWire; onDecided: (words: string | null) => Promise<void> }) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [method, setMethod] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [here, setHere] = useState<string | null>(null);
  const name = `lost-${r.id}`;
  const short = reason.replace(/\s+/g, ' ').trim().length < DECLINE_REASON_MIN;
  const choices: Choice[] = r.status === 'checking' ? ['approve', 'refuse'] : ['refuse'];

  async function send() {
    if (!choice) return;
    setBusy(true);
    setHere(null);
    try {
      const response = await fetch(`/api/admin/lost-keys/${encodeURIComponent(r.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: choice, method: method || null, reason }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) setHere(body.error ?? 'The decision was not saved. Nothing was changed.');
      await onDecided(!response.ok ? null : choice === 'approve' ? `Saved. Another owner of ${r.org.name}, or their backup key, has to say yes now.` : `Closed. The key of ${r.who.name} is as it was before, and the owners were told.`);
    } catch {
      setHere('Could not reach Splashz. Refresh the list to see where this stands.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="overflow-hidden dash-surface" aria-labelledby={name}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--jd-line)] bg-[var(--jd-mint-bg)] px-5 py-3">
        <div>
          <h3 id={name} className="text-base font-black text-[var(--jd-ink)]">{r.who.name}, {r.org.name}</h3>
          <p className="text-[13px] text-[var(--jd-ink)]">Asked {stampWords(Date.parse(r.createdAt))}</p>
        </div>
        <State status={r.status} />
      </div>

      <div className="space-y-4 px-5 py-4">
        <dl className="grid gap-x-6 gap-y-4 rounded-xl bg-[var(--jd-mint-bg)] p-4 text-[13px] leading-5 text-[var(--jd-ink)] sm:grid-cols-2">
          <Fact label="What happened">
            {r.why}
            {r.note ? <span className="mt-0.5 block break-words">“{r.note}”</span> : null}
          </Fact>
          <Fact label="Their email"><span className="break-all">{r.who.email}</span></Fact>
          <Fact label="Other owners you can ask">
            {r.otherOwners.length === 0 ? 'None. They are the only owner, so take more care.' : r.otherOwners.map((o) => <span key={o.email} className="block break-words">{o.name}, {o.email}</span>)}
          </Fact>
          <Fact label="Who keeps their backup key">{r.holder ? `${r.holder.name}, ${r.holder.role}` : 'Nobody'}</Fact>
        </dl>
        {r.checked ? (
          <div className="border-l-4 border-[var(--jd-teal)] pl-4 text-[13px] leading-5 text-[var(--jd-ink)]">
            <p className="font-bold">Checked by {r.checked.by}, {stampWords(Date.parse(r.checked.at))}</p>
            <p className="break-words">{howWords(r.checked.how)}</p>
          </div>
        ) : (
          <p className="text-sm leading-6 text-[var(--jd-ink)]">Never use a number or a link from this request or from a new email. Call the number on their company file, and look at their ID while they hold it.</p>
        )}
      </div>

      <div className="space-y-3 border-t border-[var(--jd-line)] px-5 py-4">
        <div role="group" aria-label={`Decision for ${r.who.name}`} className="flex flex-wrap gap-2">
          {choices.map((value) => (
            <button key={value} type="button" aria-pressed={choice === value} onClick={() => setChoice(choice === value ? null : value)} className={`min-h-11 rounded-lg border px-4 text-[13px] font-bold ${FOCUS} ${choice === value ? 'border-[var(--jd-teal)] bg-[var(--jd-teal-deep)] text-white' : 'border-[var(--jd-line)] bg-white text-[var(--jd-ink)] hover:bg-[var(--jd-mint-bg)]'}`}>
              {value === 'approve' ? 'It is them' : r.status === 'checking' ? 'I am not sure' : 'Stop this request'}
            </button>
          ))}
        </div>
        {choice ? (
          <>
            {choice === 'approve' ? (
              <div>
                <label htmlFor={`${name}-method`} className="text-[13px] font-bold text-[var(--jd-ink)]">How did you make sure?</label>
                <select id={`${name}-method`} value={method} onChange={(e) => setMethod(e.target.value)} className={`${FIELD} min-h-11`}>
                  <option value="">Choose one</option>
                  {CHECK_METHODS.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
                </select>
              </div>
            ) : null}
            <div>
              <label htmlFor={`${name}-reason`} className="text-[13px] font-bold text-[var(--jd-ink)]">{choice === 'approve' ? 'What did you see?' : 'What did not fit?'}</label>
              <textarea id={`${name}-reason`} aria-describedby={`${name}-help`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={REASON_MAX} className={`${FIELD} min-h-24`} />
              <p id={`${name}-help`} className="mt-1 text-[13px] text-[var(--jd-sub)]">At least {DECLINE_REASON_MIN} characters. Kept on record with your login. The business never sees it.</p>
            </div>
            <div className="flex justify-end">
              <button type="button" disabled={busy || short || (choice === 'approve' && !method)} onClick={() => void send()} className={`dash-btn ja-btn-sm ${choice === 'approve' ? '' : 'ja-btn-danger'}`}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                {choice === 'approve' ? 'Save: it is them' : 'Close the request'}
              </button>
            </div>
          </>
        ) : null}
        {here ? (
          <p role="alert" className="flex items-start gap-2 rounded-lg bg-[var(--error-bg)] px-3 py-2 text-[13px] font-semibold text-[var(--error)]">
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{here}</span>
          </p>
        ) : null}
      </div>
    </article>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="font-bold text-[var(--jd-sub)]">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}
