'use client';

import { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, CircleAlert, Clock3, Inbox, Loader2, RefreshCcw, XCircle } from 'lucide-react';

import AdminPageHead from '@/components/admin/AdminPageHead';
import { DECLINE_REASON_MIN, REASON_MAX } from '@/lib/limits/rules';
import { stampWords } from '@/lib/schedule/rules';
import type { BlockedDepositWire, DecidedWire, HeldDepositWire } from '@/lib/server/deposit-review';

type Queue = { open: HeldDepositWire[]; refused: HeldDepositWire[]; blocked: BlockedDepositWire[]; decided: DecidedWire[] };
type Choice = 'release' | 'refuse';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--jd-teal)]';

/**
 * Money that arrived for a business and waits for a person, for compliance and
 * operations staff. Each card says why it is held, who paid, what screening
 * said and what the business declared. Releasing lets the business spend it;
 * refusing keeps it held. When a fact is still missing the card says which, and
 * offers no decision. The reason is kept on record and never shown to the
 * business.
 */
export default function AdminHeldDeposits({ initial, allowed, problem }: { initial: Queue; allowed: boolean; problem: string | null }) {
  const [queue, setQueue] = useState(initial);
  const [error, setError] = useState<string | null>(problem);
  const [done, setDone] = useState<string | null>(null);

  // A refresh that fails is said, never swallowed: the list on screen would otherwise look current when it is not.
  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/deposits', { cache: 'no-store' });
      if (!response.ok) throw new Error('refresh failed');
      setQueue((await response.json()) as Queue);
      setError(null);
    } catch {
      setError('The list could not be refreshed, so what is on screen may be out of date. Choose Refresh to try again.');
    }
  }, []);

  // Said at the top of the page: the card it was about leaves the list.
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
        title="Held money"
        aside={allowed ? (
          <button type="button" onClick={() => void refresh()} className="dash-btn dash-btn-ghost ja-btn-sm">
            <RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
        ) : null}
      >
        Money that arrived in a business’s own wallet and waits for a person to check it. Release it and the business can spend it. Refuse it and it stays held. Splashz moves nothing either way.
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
          <p className="mt-1 text-sm text-[var(--jd-ink)]">Releasing held money is a compliance decision, so support staff do not see it or decide it.</p>
        </div>
      ) : queue.open.length === 0 ? (
        <div className="ja-empty px-6 py-10 text-center">
          <Inbox className="mx-auto h-8 w-8 text-[var(--jd-teal)]" aria-hidden="true" />
          <p className="mt-3 text-sm font-bold text-[var(--jd-ink)]">Nothing is waiting for you</p>
          <p className="mt-1 text-sm text-[var(--jd-ink)]">Large top-ups, short deliveries and screenings that need a closer look appear here.</p>
        </div>
      ) : (
        <ul className="space-y-4" aria-label="Held money waiting for a decision">
          {queue.open.map((deposit) => <li key={deposit.id}><DepositCard deposit={deposit} onDecided={decided} /></li>)}
        </ul>
      )}

      {allowed && queue.refused.length > 0 ? (
        <section aria-labelledby="refused-deposits">
          <h2 id="refused-deposits" className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Refused and still held</h2>
          <p className="mt-1 text-[13px] text-[var(--jd-ink)]">If the business sends what was missing, you can still release it.</p>
          <ul className="mt-3 space-y-4">
            {queue.refused.map((deposit) => <li key={deposit.id}><DepositCard deposit={deposit} onDecided={decided} /></li>)}
          </ul>
        </section>
      ) : null}

      {allowed && queue.blocked.length > 0 ? (
        <section aria-labelledby="blocked-deposits">
          <h2 id="blocked-deposits" className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Blocked by screening</h2>
          <p className="mt-1 text-[13px] text-[var(--jd-ink)]">Nobody can release this money here, and the business cannot send it back. Look at it and follow your reporting steps.</p>
          <ul className="mt-3 divide-y divide-[var(--jd-line)] dash-surface">
            {queue.blocked.map((d) => (
              <li key={d.id} className="space-y-1 px-4 py-3 text-[13px] leading-5 text-[var(--jd-ink)]">
                <p className="flex flex-wrap items-center gap-2">
                  <State kind="blocked" />
                  <span className="font-bold tabular-nums">{d.amount}</span>
                  <span>{d.org}</span>
                </p>
                <p className="break-all">From {CHAIN[d.from.chain] ?? d.from.chain}, <span className="font-mono">{d.from.address ?? 'sender not known'}</span></p>
                {d.screening.detail ? <p>{d.screening.detail}</p> : null}
                <p className="break-all text-[var(--jd-sub)]">Arrived {stampWords(Date.parse(d.arrivedAt))}, Sui transaction {d.digest}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {allowed && queue.decided.length > 0 ? (
        <section aria-labelledby="decided-deposits">
          <h2 id="decided-deposits" className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Decided lately</h2>
          <ul className="mt-3 divide-y divide-[var(--jd-line)] dash-surface">
            {queue.decided.map((d) => (
              <li key={d.id} className="space-y-1 px-4 py-3 text-[13px] leading-5 text-[var(--jd-ink)]">
                <p className="flex flex-wrap items-center gap-2">
                  <State kind={d.released ? 'released' : 'refused'} />
                  <span className="font-bold tabular-nums">{d.amount}</span>
                  <span>{d.org}</span>
                </p>
                <p>{d.reason}</p>
                <p className="text-[var(--jd-sub)]">{d.by}, {stampWords(Date.parse(d.at))}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function State({ kind }: { kind: 'ready' | 'missing' | 'released' | 'refused' | 'blocked' }) {
  const [cls, label, Icon] = {
    ready: ['bg-[var(--gold-tint)] text-[var(--gold-ink)]', 'Waiting for you', Clock3],
    missing: ['bg-[var(--pending-bg)] text-[var(--ink)]', 'Not ready yet', Clock3],
    released: ['bg-[var(--info-bg)] text-[var(--ink)]', 'Released', BadgeCheck],
    refused: ['bg-[var(--error-bg)] text-[var(--error)]', 'Refused', XCircle],
    blocked: ['bg-[var(--error-bg)] text-[var(--error)]', 'Blocked', XCircle],
  }[kind] as [string, string, typeof Clock3];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-bold ${cls}`}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {label}
    </span>
  );
}

const CHAIN: Record<string, string> = { SUI: 'Sui', TRON: 'Tron', SOLANA: 'Solana', ETHEREUM: 'Ethereum', BSC: 'BNB Chain', ARBITRUM: 'Arbitrum', ROBINHOOD: 'Robinhood Chain', BASE: 'Base', POLYGON: 'Polygon', AVALANCHE: 'Avalanche' };
const VERDICT: Record<string, string> = { CLEAR: 'Clear', REVIEW: 'Needs a closer look', BLOCK: 'Blocked' };

function DepositCard({ deposit, onDecided }: { deposit: HeldDepositWire; onDecided: (words: string | null) => Promise<void> }) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [here, setHere] = useState<string | null>(null);
  const refused = deposit.seen.includes('review_refused');
  const ready = deposit.missing.length === 0;
  const reasonShort = reason.replace(/\s+/g, ' ').trim().length < DECLINE_REASON_MIN;
  const name = `held-${deposit.id}`;

  async function send() {
    if (!choice) return;
    setBusy(true);
    setHere(null);
    try {
      const response = await fetch(`/api/admin/deposits/${encodeURIComponent(deposit.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: choice, reason, seen: deposit.seen }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) setHere(body.error ?? 'The decision was not saved. Nothing was changed.');
      await onDecided(!response.ok ? null : choice === 'release' ? `Released ${deposit.amount}. ${deposit.org.name} can spend it now.` : `Refused ${deposit.amount}. It stays held, and ${deposit.org.name} sees that it was not released.`);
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
          <h3 id={name} className="text-base font-black text-[var(--jd-ink)]">{deposit.org.name}</h3>
          <p className="text-[13px] text-[var(--jd-ink)]">Arrived {stampWords(Date.parse(deposit.arrivedAt))}</p>
        </div>
        <State kind={refused ? 'refused' : ready ? 'ready' : 'missing'} />
      </div>

      <div className="space-y-4 px-5 py-4">
        <div>
          <p className="text-2xl font-black tabular-nums text-[var(--jd-ink)]">{deposit.amount}</p>
          <h4 className="mt-3 text-[13px] font-black text-[var(--jd-ink)]">Why it is held</h4>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-6 text-[var(--jd-ink)]">{deposit.why.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>

        <dl className="grid gap-x-6 gap-y-4 rounded-xl bg-[var(--jd-mint-bg)] p-4 text-[13px] leading-5 text-[var(--jd-ink)] sm:grid-cols-2">
          <Fact label="Paid from">
            {CHAIN[deposit.from.chain] ?? deposit.from.chain}
            {deposit.from.address ? <span className="mt-0.5 block break-all font-mono text-[13px]">{deposit.from.address}</span> : ', sender not known'}
          </Fact>
          <Fact label="Screening">
            {deposit.screening.verdict ? VERDICT[deposit.screening.verdict] ?? deposit.screening.verdict : 'No answer yet'}
            {deposit.screening.at ? `, ${stampWords(Date.parse(deposit.screening.at))}` : ''}
          </Fact>
          <Fact label="Where the business says it is from">
            {deposit.declared ? deposit.declared.source : 'It made no statement for this one.'}
            {deposit.declared?.note ? <span className="mt-0.5 block">“{deposit.declared.note}”</span> : null}
          </Fact>
          <Fact label="The business">
            {deposit.org.kybWords}{deposit.org.kybTier ? `, tier ${deposit.org.kybTier}` : ''}
            <span className="mt-0.5 block">{deposit.clearedBefore === 0 ? 'No money has cleared before this.' : `${deposit.clearedBefore} earlier ${deposit.clearedBefore === 1 ? 'arrival' : 'arrivals'} cleared.`}</span>
          </Fact>
          <div className="sm:col-span-2">
            <dt className="font-bold text-[var(--jd-sub)]">Sui transaction</dt>
            <dd className="mt-0.5 break-all font-mono text-[13px]">{deposit.digest}</dd>
          </div>
        </dl>

        {deposit.refusal ? (
          <div className="border-l-4 border-[var(--error)] pl-4 text-[13px] leading-5 text-[var(--jd-ink)]">
            <p className="font-bold">Refused by {deposit.refusal.by}, {stampWords(Date.parse(deposit.refusal.at))}</p>
            <p>{deposit.refusal.reason}</p>
          </div>
        ) : null}
      </div>

      {!ready ? (
        <div className="border-t border-[var(--jd-line)] px-5 py-4 text-[13px] leading-5 text-[var(--jd-ink)]">
          <p className="font-bold">Nobody can release this yet</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">{deposit.missing.map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      ) : (
        <div className="space-y-3 border-t border-[var(--jd-line)] px-5 py-4">
          <div role="group" aria-label={`Decision for ${deposit.org.name}`} className="flex flex-wrap gap-2">
            {(refused ? (['release'] as const) : (['release', 'refuse'] as const)).map((value) => (
              <button key={value} type="button" aria-pressed={choice === value} onClick={() => setChoice(value)} className={`min-h-11 rounded-lg border px-4 text-[13px] font-bold ${FOCUS} ${choice === value ? 'border-[var(--jd-teal)] bg-[var(--jd-teal-deep)] text-white' : 'border-[var(--jd-line)] bg-white text-[var(--jd-ink)] hover:bg-[var(--jd-mint-bg)]'}`}>
                {value === 'release' ? (refused ? 'Release it after all' : 'Release') : 'Refuse'}
              </button>
            ))}
          </div>
          {choice ? (
            <>
              <div>
                <label htmlFor={`${name}-reason`} className="text-[13px] font-bold text-[var(--jd-ink)]">{choice === 'release' ? 'What did you check?' : 'Why are you refusing it?'}</label>
                <textarea id={`${name}-reason`} aria-describedby={`${name}-help`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={REASON_MAX} className="mt-1.5 min-h-24 w-full rounded-lg border border-[var(--jd-sub)] bg-white px-3 py-2 text-base leading-6 text-[var(--jd-ink)] focus:border-[var(--jd-teal)] focus:outline-none focus:ring-2 focus:ring-[var(--jd-shadow)] sm:text-sm" />
                <p id={`${name}-help`} className="mt-1 text-[13px] text-[var(--jd-sub)]">At least {DECLINE_REASON_MIN} characters. Kept on record with your login. The business never sees it, so do not tell them the reason either.</p>
              </div>
              <div className="flex justify-end">
                <button type="button" disabled={busy || reasonShort} onClick={() => void send()} className={`dash-btn ja-btn-sm ${choice === 'release' ? '' : 'ja-btn-danger'}`}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                  {busy && choice === 'release' ? 'Screening the payer again' : choice === 'release' ? `Release ${deposit.amount}` : 'Refuse and keep it held'}
                </button>
              </div>
            </>
          ) : null}
        </div>
      )}
      {here ? (
        <p role="alert" className="mx-5 mb-4 flex items-start gap-2 rounded-lg bg-[var(--error-bg)] px-3 py-2 text-[13px] font-semibold text-[var(--error)]">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{here}</span>
        </p>
      ) : null}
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
