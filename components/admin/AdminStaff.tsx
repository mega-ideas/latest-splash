'use client';

import { useCallback, useState } from 'react';
import { BadgeCheck, CircleAlert, Clock3, Loader2, Mail, UserPlus } from 'lucide-react';

import { stampWords } from '@/lib/schedule/rules';
import { STAFF_LINK_HOURS, STAFF_ROLES, STAFF_ROLE_WORDS, staffEventWords, type StaffPageWire, type StaffPersonWire, type StaffRole } from '@/lib/staff/view';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d6370]';
const QUIET = `inline-flex min-h-11 items-center gap-2 rounded-lg border border-[#326273]/30 bg-white px-4 text-[13px] font-bold text-[#1F4452] hover:bg-[#F6F0ED] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const STRONG = `inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#0d6370] px-4 text-[13px] font-black text-white hover:bg-[#1F4452] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const DANGER = `inline-flex min-h-11 items-center gap-2 rounded-lg bg-[var(--error)] px-4 text-[13px] font-black text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const FIELD = 'mt-1.5 min-h-11 w-full rounded-lg border border-[#326273]/60 bg-white px-3 text-base text-[#1F4452] focus:border-[#0d6370] focus:outline-none focus:ring-2 focus:ring-[#0d6370]/25 sm:text-sm';

type Answer = { ok: boolean; sent?: boolean | null; error?: string };

/**
 * Who can sign in to the staff console. Adding a person takes two: one asks,
 * another approves. The new person gets a link at their own address and nobody
 * else sees it.
 */
export default function AdminStaff({ initial }: { initial: StaffPageWire | null }) {
  const [page, setPage] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const act = useCallback(async (url: string, method: 'POST' | 'PATCH', body: unknown, words: string, to: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const answer = (await response.json().catch(() => ({}))) as Answer;
      if (!response.ok) setError(answer.error ?? 'That was not saved. Nothing was changed.');
      else if (answer.sent === false) setError(`Saved, but the email to ${to} could not be sent. Choose “Send a new link” to try again.`);
      else setDone(answer.sent ? `${words} A link is on its way to ${to}.` : words);
      const fresh = await fetch('/api/admin/staff', { cache: 'no-store' });
      if (fresh.ok) setPage((await fresh.json()) as StaffPageWire);
      return response.ok;
    } catch {
      setError('Could not reach Splash. Reload the page to see where this stands.');
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  if (!page) return <p className="rounded-2xl bg-white px-6 py-8 text-sm text-[#1F4452]">No database is connected here, so there are no staff logins to show.</p>;
  const waiting = page.people.filter((p) => p.status === 'requested');
  const people = page.people.filter((p) => p.status !== 'requested');
  const change = (p: StaffPersonWire, action: string, words: string) => act(`/api/admin/staff/${encodeURIComponent(p.id)}`, 'PATCH', { action }, words, p.email);

  return (
    <div className="space-y-6">
      <header className="max-w-2xl">
        <h1 className="text-2xl font-black tracking-tight text-[#1F4452]">Staff</h1>
        <p className="mt-1 text-sm leading-6 text-[#1F4452]">Everyone here can sign in to this console as themselves. Adding a person takes two people: one asks, another approves.</p>
      </header>

      {page.shared ? (
        <div className="rounded-xl border border-[#0d6370]/35 bg-white px-4 py-3 text-sm leading-6 text-[#1F4452]">
          <p className="font-bold">You are using the shared login</p>
          <p>{page.setUp ? 'It was switched on again on the server. Switch it off there once everyone can sign in as themselves.' : 'Add two people below, one for compliance and one for operations. When both have chosen a password, the shared login stops working.'}</p>
        </div>
      ) : null}

      <div role="status">
        {done ? <p className="flex items-start gap-2 rounded-xl border border-[#0d6370]/35 bg-white px-4 py-3 text-sm font-semibold text-[#1F4452]"><BadgeCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{done}</span></p> : null}
      </div>
      {error ? <p role="alert" className="flex items-start gap-2 rounded-xl border border-[var(--error)]/30 bg-[var(--error-bg)] px-4 py-3 text-sm font-semibold text-[var(--error)]"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{error}</span></p> : null}

      {waiting.length > 0 ? (
        <section aria-labelledby="staff-waiting">
          <h2 id="staff-waiting" className="text-base font-black text-[#1F4452]">Waiting for a second person</h2>
          <ul className="mt-3 space-y-3">
            {waiting.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#326273]/20 bg-white px-5 py-4">
                <div className="min-w-0">
                  <Person p={p} />
                  <p className="mt-1 text-[13px] text-[#1F4452]">{p.askedByMe ? 'You asked for this person. Someone else has to approve.' : `${p.askedBy} asked for this person. Check that the address is really theirs.`}</p>
                </div>
                {page.shared ? null : (
                  <div className="flex flex-wrap gap-2">
                    {p.askedByMe ? null : <button type="button" disabled={busy} onClick={() => void change(p, 'approve', `${p.name} is approved.`)} className={STRONG}>Approve</button>}
                    <button type="button" disabled={busy} onClick={() => void change(p, 'decline', p.askedByMe ? 'You withdrew it.' : `${p.name} was not added.`)} className={QUIET}>{p.askedByMe ? 'Withdraw' : 'Say no'}</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="staff-people">
        <h2 id="staff-people" className="text-base font-black text-[#1F4452]">Who can sign in</h2>
        {people.length === 0 ? (
          <p className="mt-3 rounded-2xl border border-dashed border-[#326273]/30 bg-white px-6 py-8 text-center text-sm text-[#1F4452]">Nobody has their own login yet. Add the first person below.</p>
        ) : (
          <ul className="mt-3 divide-y divide-[#326273]/12 overflow-hidden rounded-2xl border border-[#326273]/20 bg-white">
            {people.map((p) => <Row key={p.id} p={p} busy={busy} onChange={change} />)}
          </ul>
        )}
      </section>

      <AddPerson direct={page.shared} busy={busy} onAdd={(name, email, role) => act('/api/admin/staff', 'POST', { name, email, role }, page.shared ? `${name} is added.` : `${name} is waiting for a second person to approve.`, email)} />

      {page.events.length > 0 ? (
        <section aria-labelledby="staff-events">
          <h2 id="staff-events" className="text-base font-black text-[#1F4452]">What changed lately</h2>
          <ul className="mt-3 divide-y divide-[#326273]/12 rounded-xl bg-white">
            {page.events.map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-x-4 px-4 py-3 text-[13px] leading-5 text-[#1F4452]">
                <span>{staffEventWords(e)}</span>
                <span className="text-[#326273]">{stampWords(Date.parse(e.at))}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Person({ p }: { p: StaffPersonWire }) {
  return (
    <>
      <p className="flex flex-wrap items-center gap-2 text-sm font-black text-[#1F4452]">
        {p.name}{p.me ? ' (you)' : ''}
        <span className="rounded-full bg-[var(--info-bg)] px-2.5 py-1 text-[12px] font-bold text-[var(--ink)]">{STAFF_ROLE_WORDS[p.role]}</span>
        {p.status === 'invited' ? <span className="inline-flex items-center gap-1 rounded-full bg-[var(--gold-tint)] px-2.5 py-1 text-[12px] font-bold text-[var(--gold-ink)]"><Clock3 className="h-3 w-3" aria-hidden="true" />{p.linkEnded ? 'Link ended' : 'No password yet'}</span> : null}
      </p>
      <p className="mt-0.5 break-all text-[13px] text-[#1F4452]">{p.email}</p>
    </>
  );
}

function Row({ p, busy, onChange }: { p: StaffPersonWire; busy: boolean; onChange: (p: StaffPersonWire, action: string, words: string) => Promise<boolean> }) {
  const [asking, setAsking] = useState(false);
  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0"><Person p={p} /></div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void onChange(p, 'send_link', 'Done.')} className={QUIET}><Mail className="h-3.5 w-3.5" aria-hidden="true" />{p.me ? 'Change my password' : 'Send a new link'}</button>
          {p.me ? null : <button type="button" disabled={busy} aria-expanded={asking} onClick={() => setAsking(!asking)} className={QUIET}>Remove</button>}
        </div>
      </div>
      {asking ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--error-bg)] px-4 py-3">
          <p className="text-[13px] font-semibold text-[var(--error)]">{p.name} is signed out at once and cannot sign in again.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setAsking(false)} className={QUIET}>Keep</button>
            <button type="button" disabled={busy} onClick={() => void onChange(p, 'remove', `${p.name} is removed.`)} className={DANGER}>Remove {p.name}</button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function AddPerson({ direct, busy, onAdd }: { direct: boolean; busy: boolean; onAdd: (name: string, email: string, role: StaffRole) => Promise<boolean> }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StaffRole>('compliance');

  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await onAdd(name.trim(), email.trim(), role)) {
      setName('');
      setEmail('');
    }
  }

  return (
    <section aria-labelledby="staff-add" className="rounded-2xl border border-[#326273]/20 bg-white p-5">
      <h2 id="staff-add" className="text-base font-black text-[#1F4452]">Add a person</h2>
      <p className="mt-1 text-[13px] leading-5 text-[#1F4452]">They get a link at this address to choose their own password. It works once, for {STAFF_LINK_HOURS} hours. You do not see the link.</p>
      <form onSubmit={add} className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="text-[13px] font-bold text-[#1F4452]">Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required className={FIELD} /></label>
        <label className="text-[13px] font-bold text-[#1F4452]">Their own email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} required className={FIELD} /></label>
        <fieldset className="sm:col-span-2">
          <legend className="text-[13px] font-bold text-[#1F4452]">Role</legend>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {STAFF_ROLES.map((value) => (
              <button key={value} type="button" aria-pressed={role === value} onClick={() => setRole(value)} className={`min-h-11 rounded-lg border px-4 text-[13px] font-bold ${FOCUS} ${role === value ? 'border-[#0d6370] bg-[#0d6370] text-white' : 'border-[#326273]/30 bg-white text-[#1F4452] hover:bg-[#F6F0ED]'}`}>{STAFF_ROLE_WORDS[value]}</button>
            ))}
          </div>
          <p className="mt-2 text-[13px] text-[#326273]">Very large limits need one person of each role to approve.</p>
        </fieldset>
        <div className="sm:col-span-2"><button type="submit" disabled={busy} className={STRONG}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <UserPlus className="h-4 w-4" aria-hidden="true" />}{direct ? 'Add and send the link' : 'Ask for approval'}</button></div>
      </form>
    </section>
  );
}
