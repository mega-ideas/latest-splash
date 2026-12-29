'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { BadgeCheck, CircleAlert, Clock3, Loader2, Mail, UserPlus } from 'lucide-react';

import AdminPageHead from '@/components/admin/AdminPageHead';
import { staffPageName } from '@/components/admin/AdminNav';
import { useStaffHere } from '@/components/admin/StaffHere';
import { stampWords } from '@/lib/schedule/rules';
import { STAFF_LINK_HOURS, STAFF_ROLES, STAFF_ROLE_WORDS, type StaffPageWire, type StaffPersonWire, type StaffRole } from '@/lib/staff/view';
import { agoWords } from '@/lib/staff/log';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--jd-teal)]';
const QUIET = 'dash-btn dash-btn-ghost ja-btn-sm';
const STRONG = 'dash-btn ja-btn-sm';
const DANGER = 'dash-btn ja-btn-sm ja-btn-danger';
const FIELD = 'mt-1.5 min-h-11 w-full rounded-lg border border-[var(--jd-sub)] bg-white px-3 text-base text-[var(--jd-ink)] focus:border-[var(--jd-teal)] focus:outline-none focus:ring-2 focus:ring-[var(--jd-shadow)] sm:text-sm';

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
  const { linkTo } = useStaffHere();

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
      setError('Could not reach Splashz. Reload the page to see where this stands.');
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  if (!page) return <p className="dash-surface px-6 py-8 text-sm text-[var(--jd-ink)]">No database is connected here, so there are no staff logins to show.</p>;
  const waiting = page.people.filter((p) => p.status === 'requested');
  const people = page.people.filter((p) => p.status !== 'requested');
  const change = (p: StaffPersonWire, action: string, words: string) => act(`/api/admin/staff/${encodeURIComponent(p.id)}`, 'PATCH', { action }, words, p.email);

  return (
    <div className="space-y-6">
      <AdminPageHead title="Staff">
        Everyone here can sign in to this console as themselves. Adding a person takes two people: one asks, another approves.
      </AdminPageHead>

      {page.shared ? (
        <div className="rounded-xl border-2 border-[var(--jd-teal)] bg-[var(--jd-mint-bg)] px-4 py-3 text-sm leading-6 text-[var(--jd-ink)]">
          <p className="font-bold">You are using the shared login</p>
          <p>{page.setUp ? 'It was switched on again on the server. Switch it off there once everyone can sign in as themselves.' : 'Add two people below, one for compliance and one for operations. When both have chosen a password, the shared login stops working.'}</p>
        </div>
      ) : null}

      <div role="status">
        {done ? <p className="flex items-start gap-2 rounded-xl border-2 border-[var(--jd-teal)] bg-[var(--jd-mint-bg)] px-4 py-3 text-sm font-semibold text-[var(--jd-ink)]"><BadgeCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{done}</span></p> : null}
      </div>
      {error ? <p role="alert" className="flex items-start gap-2 rounded-xl border border-[var(--error)]/30 bg-[var(--error-bg)] px-4 py-3 text-sm font-semibold text-[var(--error)]"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{error}</span></p> : null}

      {waiting.length > 0 ? (
        <section aria-labelledby="staff-waiting">
          <h2 id="staff-waiting" className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Waiting for a second person</h2>
          <ul className="mt-3 space-y-3">
            {waiting.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-4 dash-surface px-5 py-4">
                <div className="min-w-0">
                  <Person p={p} />
                  <p className="mt-1 text-[13px] text-[var(--jd-ink)]">{p.askedByMe ? 'You asked for this person. Someone else has to approve.' : `${p.askedBy} asked for this person. Check that the address is really theirs.`}</p>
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
        <h2 id="staff-people" className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Who can sign in</h2>
        {people.length === 0 ? (
          <p className="mt-3 ja-empty px-6 py-8 text-center text-sm text-[var(--jd-ink)]">Nobody has their own login yet. Add the first person below.</p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--jd-line)] overflow-hidden dash-surface">
            {people.map((p) => <Row key={p.id} p={p} busy={busy} onChange={change} />)}
          </ul>
        )}
      </section>

      <AddPerson direct={page.shared} busy={busy} onAdd={(name, email, role) => act('/api/admin/staff', 'POST', { name, email, role }, page.shared ? `${name} is added.` : `${name} is waiting for a second person to approve.`, email)} />

      {page.events.length > 0 ? (
        <section aria-labelledby="staff-events">
          <h2 id="staff-events" className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Who was added or removed lately</h2>
          <ul className="mt-3 divide-y divide-[var(--jd-line)] dash-surface">
            {page.events.map((e) => (
              <li key={e.seq} className="flex flex-wrap justify-between gap-x-4 px-4 py-3 text-[13px] leading-5 text-[var(--jd-ink)]">
                <span>{e.words}</span>
                <span className="text-[var(--jd-sub)]">{stampWords(Date.parse(e.at))}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[15px] text-[var(--jd-ink)]">Every other change is in the <Link href={linkTo('/admin/log')} className="font-bold underline underline-offset-4">Staff log</Link>.</p>
        </section>
      ) : null}
    </div>
  );
}

function Person({ p }: { p: StaffPersonWire }) {
  return (
    <>
      <p className="flex flex-wrap items-center gap-2 text-sm font-black text-[var(--jd-ink)]">
        {p.name}{p.me ? ' (you)' : ''}
        <span className="rounded-full bg-[var(--info-bg)] px-2.5 py-1 text-[13px] font-bold text-[var(--ink)]">{STAFF_ROLE_WORDS[p.role]}</span>
        {p.status === 'invited' ? <span className="inline-flex items-center gap-1 rounded-full bg-[var(--gold-tint)] px-2.5 py-1 text-[13px] font-bold text-[var(--gold-ink)]"><Clock3 className="h-3 w-3" aria-hidden="true" />{p.linkEnded ? 'Link ended' : 'No password yet'}</span> : null}
      </p>
      <p className="mt-0.5 break-all text-[13px] text-[var(--jd-ink)]">{p.email}</p>
      {p.status === 'active' ? <Seen id={p.id} /> : null}
    </>
  );
}

/** Whether this person has the console open now, and when they last had. */
function Seen({ id }: { id: string }) {
  const { answer, now } = useStaffHere();
  const seen = answer.people.find((one) => one.key === `staff:${id}`);
  const words = !seen ? 'Not signed in.' : seen.here ? `Signed in now${seen.page ? `, on ${staffPageName(seen.page)}` : ''}.` : `Not signed in. Last here ${agoWords(Date.parse(seen.seenAt), now) ?? `at ${stampWords(Date.parse(seen.seenAt))}`}.`;
  return <p className="mt-0.5 text-[13px] font-semibold text-[var(--jd-ink)]">{words}</p>;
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
    <section aria-labelledby="staff-add" className="dash-surface p-5">
      <h2 id="staff-add" className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">Add a person</h2>
      <p className="mt-1 text-[13px] leading-5 text-[var(--jd-ink)]">They get a link at this address to choose their own password. It works once, for {STAFF_LINK_HOURS} hours. You do not see the link.</p>
      <form onSubmit={add} className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="text-[13px] font-bold text-[var(--jd-ink)]">Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required className={FIELD} /></label>
        <label className="text-[13px] font-bold text-[var(--jd-ink)]">Their own email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} required className={FIELD} /></label>
        <fieldset className="sm:col-span-2">
          <legend className="text-[13px] font-bold text-[var(--jd-ink)]">Role</legend>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {STAFF_ROLES.map((value) => (
              <button key={value} type="button" aria-pressed={role === value} onClick={() => setRole(value)} className={`min-h-11 rounded-lg border px-4 text-[13px] font-bold ${FOCUS} ${role === value ? 'border-[var(--jd-teal)] bg-[var(--jd-teal-deep)] text-white' : 'border-[var(--jd-line)] bg-white text-[var(--jd-ink)] hover:bg-[var(--jd-mint-bg)]'}`}>{STAFF_ROLE_WORDS[value]}</button>
            ))}
          </div>
          <p className="mt-2 text-[13px] text-[var(--jd-sub)]">Very large limits need one person of each role to approve.</p>
        </fieldset>
        <div className="sm:col-span-2"><button type="submit" disabled={busy} className={STRONG}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <UserPlus className="h-4 w-4" aria-hidden="true" />}{direct ? 'Add and send the link' : 'Ask for approval'}</button></div>
      </form>
    </section>
  );
}
