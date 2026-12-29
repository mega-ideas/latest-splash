'use client';

import { useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';

import AdminPageHead from '@/components/admin/AdminPageHead';
import { useStaffHere } from '@/components/admin/StaffHere';
import { STAFF_PARTS, pageOfPart, type StaffLogLine, type StaffLogPage, type StaffPart } from '@/lib/staff/log';

const DAY = 86_400_000;
const still = () => () => undefined;
/** The clock of the person who reads. The server does not know it, so the page begins in UTC and changes once it is in their browser. */
const useOwnClock = (): ((ms: number) => Date) => {
  const inBrowser = useSyncExternalStore(still, () => true, () => false);
  return (ms) => new Date(inBrowser ? ms - new Date(ms).getTimezoneOffset() * 60_000 : ms);
};
type Clock = (ms: number) => Date;
const dayOf = (clock: Clock, ms: number): number => Math.floor(clock(ms).getTime() / DAY);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function dayWords(day: number, today: number): string {
  if (day === today) return 'Today';
  if (day === today - 1) return 'Yesterday';
  const d = new Date(day * DAY);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function byDay(lines: StaffLogLine[], clock: Clock): Array<{ day: number; lines: StaffLogLine[] }> {
  const days: Array<{ day: number; lines: StaffLogLine[] }> = [];
  for (const line of lines) {
    const day = dayOf(clock, Date.parse(line.at));
    const last = days.at(-1);
    if (last?.day === day) last.lines.push(line);
    else days.push({ day, lines: [line] });
  }
  return days;
}

type Asked = { who: string | null; part: StaffPart | null };

/** Every change staff made, newest first. Everybody on the staff reads the same log. */
export default function StaffLog({ first, people, start, shared, now }: { first: StaffLogPage | null; people: Array<{ key: string; name: string }>; start: StaffPart | null; shared: boolean; now: number }) {
  const { linkTo } = useStaffHere();
  const [asked, setAsked] = useState<Asked>({ who: null, part: start });
  const [log, setLog] = useState(first);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const turn = useRef(0);
  const clock = useOwnClock();

  /** A new choice starts from the top. "Show older" goes on after the last line. */
  async function read(next: Asked, older: boolean) {
    const mine = ++turn.current;
    const query = new URLSearchParams();
    if (next.who) query.set('who', next.who);
    if (next.part) query.set('part', next.part);
    const last = older ? log?.lines.at(-1)?.seq : undefined;
    if (last) query.set('before', String(last));
    setAsked(next);
    setBusy(true);
    setError(false);
    try {
      const response = await fetch(`/api/admin/log?${query}`, { cache: 'no-store' });
      if (!response.ok) throw new Error('refused');
      const page = (await response.json()) as StaffLogPage;
      // An answer to a choice that has changed since is thrown away.
      if (mine === turn.current) setLog((old) => (older && old ? { lines: [...old.lines, ...page.lines], more: page.more } : page));
    } catch {
      if (mine === turn.current) setError(true);
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  }

  if (!log) return <p className="dash-surface px-6 py-8 text-sm text-[var(--jd-ink)]">No database is connected here, so there is no log to show.</p>;
  const today = dayOf(clock, now);

  return (
    <div className="space-y-6">
      <AdminPageHead title="Staff log">Every change a staff member makes is written here, with their name and the time on your own clock. Nobody can change or delete a line.</AdminPageHead>

      {shared ? (
        <div className="ja-live-top">
          <p>
            <b className="block text-[19px] font-black tracking-tight text-[var(--jd-ink)]">The log cannot show your name</b>
            You use the shared login, so your changes say “The shared login”. With your own login they say your name.
          </p>
          <Link href={linkTo('/admin/staff')} className="dash-btn dash-btn-ghost ja-btn-sm">Go to Staff</Link>
        </div>
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div role="group" aria-label="Whose changes" className="flex flex-wrap gap-2">
          {[{ key: null, name: 'Everybody' }, ...people].map((p) => (
            <button key={p.key ?? 'all'} type="button" aria-pressed={asked.who === p.key} onClick={() => void read({ ...asked, who: p.key }, false)} className="ja-live-tab">{p.name}</button>
          ))}
        </div>
        <label className="ja-log-part">
          Page
          <select value={asked.part ?? ''} onChange={(e) => void read({ ...asked, part: (e.target.value || null) as StaffPart | null }, false)}>
            <option value="">All pages</option>
            {Object.entries(STAFF_PARTS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        </label>
      </div>

      {error ? <p role="alert" className="rounded-xl border border-[var(--error)]/30 bg-[var(--error-bg)] px-4 py-3 text-sm font-semibold text-[var(--error)]">The log could not be read just now. Press your choice again.</p> : null}

      {log.lines.length === 0 ? (
        <p className="ja-empty px-6 py-8 text-center text-[15px] text-[var(--jd-ink)]">No change fits this choice yet. Choose Everybody and All pages to see the rest.</p>
      ) : (
        <div aria-busy={busy} className="ja-log dash-surface">
          {byDay(log.lines, clock).map(({ day, lines }) => (
            <section key={day} aria-labelledby={`log-${day}`}>
              <h2 id={`log-${day}`}>{dayWords(day, today)}</h2>
              <ol>
                {lines.map((line) => {
                  const page = line.part ? pageOfPart(line.part) : null;
                  return (
                    <li key={line.seq}>
                      <time dateTime={line.at}>{clock(Date.parse(line.at)).toISOString().slice(11, 16)}</time>
                      <span>{line.words}</span>
                      {line.part ? page ? <Link href={linkTo(page)}>{STAFF_PARTS[line.part]}</Link> : <small>{STAFF_PARTS[line.part]}</small> : null}
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      )}

      {log.more ? <button type="button" disabled={busy} onClick={() => void read(asked, true)} className="dash-btn dash-btn-ghost ja-btn-sm">{busy ? 'Reading' : 'Show older changes'}</button> : null}
    </div>
  );
}
