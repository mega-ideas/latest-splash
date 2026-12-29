'use client';

import { createContext, useCallback, useContext, useEffect, useEffectEvent, useMemo, useState, type ReactNode } from 'react';
import { History } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { staffPageName } from '@/components/admin/AdminNav';
import { adminConsolePath } from '@/lib/admin-routing';
import { staffPage } from '@/lib/guide/pages';
import { stampWords } from '@/lib/schedule/rules';
import { HERE_EVERY_MS, agoWords, partOfPage, type StaffHerePerson, type StaffHereWire } from '@/lib/staff/log';

/**
 * Who is signed in to the staff console now, and who changed this page last (Sky, 29 Dec 2026: "we can see whoever is logging now,
 * so everyone can see"). One question every twenty seconds answers both, for every page.
 */
/** `page` is the one the last change belongs to: null until the first answer. */
type Known = { answer: StaffHereWire; page: string | null; now: number; linkTo: (href: string) => string };
const Ctx = createContext<Known>({ answer: { people: [], last: null }, page: null, now: 0, linkTo: (href) => href });

/** Who is here, for a page that shows the staff by name. */
export const useStaffHere = (): Known => useContext(Ctx);

/** `first`: who was here when the server made the page, so the strip is never empty while the first answer is on its way. */
export function StaffHereProvider({ hostname, first, now, children }: { hostname: string | null; first: StaffHerePerson[]; now: number; children: ReactNode }) {
  const page = staffPage(usePathname());
  const [known, setKnown] = useState<{ answer: StaffHereWire; page: string | null; now: number }>({ answer: { people: first, last: null }, page: null, now });

  const ask = useEffectEvent(async (signal: AbortSignal) => {
    try {
      const response = await fetch('/api/admin/here', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page }), signal });
      // Signed out, or the server is away: the last answer stays, and the page itself says what is wrong.
      if (response.ok) setKnown({ answer: (await response.json()) as StaffHereWire, page, now: Date.now() });
    } catch {
      /* The next question is twenty seconds away. */
    }
  });

  useEffect(() => {
    const stop = new AbortController();
    const again = () => void ask(stop.signal);
    again();
    const timer = window.setInterval(again, HERE_EVERY_MS);
    const back = () => { if (document.visibilityState === 'visible') again(); };
    document.addEventListener('visibilitychange', back);
    return () => { stop.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', back); };
  }, [page]);

  const linkTo = useCallback((href: string) => adminConsolePath(href.replace('/admin', '') || '/', hostname), [hostname]);
  const value = useMemo<Known>(() => ({ ...known, linkTo }), [known, linkTo]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Two letters: Sky, Sebastian and the shared login all begin with the same one. */
const letters = (name: string): string => name.replace(/^The /, '').trim().slice(0, 2).replace(/^./, (c) => c.toUpperCase()) || 'S';

function Person({ p, myPage }: { p: StaffHerePerson; myPage: string }) {
  const together = !p.me && p.page === myPage;
  return (
    <li className="ja-here-one" data-together={together || undefined}>
      <span className="ja-here-chip" aria-hidden="true">{letters(p.name)}</span>
      <span><b>{p.name}</b>{p.me ? ' (you)' : together ? ' is on this page too' : p.page ? `, on ${staffPageName(p.page)}` : ''}</span>
    </li>
  );
}

/** The strip above every page: everybody who is signed in now, and where they are. */
export function StaffHereBar() {
  const { answer, linkTo } = useStaffHere();
  const page = staffPage(usePathname());
  const here = answer.people.filter((p) => p.here);
  return (
    <section aria-label="Signed in now" className="ja-here">
      <p>Signed in now</p>
      <ul>{here.map((p) => <Person key={p.key} p={p} myPage={page} />)}</ul>
      <Link href={linkTo('/admin/log')} className="ja-here-log"><History size={16} aria-hidden="true" />Staff log</Link>
    </section>
  );
}

/** Under a page's title: the last change made there, by whom and when. */
export function LastChange() {
  const { answer, page: answered, now, linkTo } = useStaffHere();
  const page = staffPage(usePathname());
  const part = partOfPage(page);
  // A page where staff change nothing has no last change to show.
  if (!part && page !== '/admin') return null;
  const last = answered === page ? answer.last : undefined;
  const at = last ? Date.parse(last.at) : 0;
  return (
    <p className="ja-last">
      <History size={16} aria-hidden="true" />
      {last === undefined ? null : last === null ? <span>The log has no change on this page yet.</span> : (
        <span>
          <b>Last change:</b> {last.words}, <time dateTime={last.at} title={stampWords(at)}>{agoWords(at, now) ?? stampWords(at)}</time>.{' '}
          <Link href={linkTo(part ? `/admin/log?part=${part}` : '/admin/log')}>See all</Link>
        </span>
      )}
    </p>
  );
}
