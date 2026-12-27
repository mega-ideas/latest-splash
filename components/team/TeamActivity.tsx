'use client';

import LocalTime from '@/components/LocalTime';
import type { TeamActivityWire } from '@/lib/team/view';
import '@/styles/jade-team.css';

const SHOWN = 6;

/**
 * Who changed the team, newest first: every person added, role changed or
 * removed, every Finance lead appointment and every Add funds or Withdraw
 * grant. These are lines of the business's own audit trail, which nobody can
 * rewrite. The latest few show; the rest fold under one control.
 */
export default function TeamActivity({ activity }: { activity: TeamActivityWire[] }) {
  if (activity.length === 0) {
    return <p className="text-[15px] leading-6 jd-tm-sub">Nothing has changed yet. Each time someone is added, moved or removed, or given Add funds or Withdraw, it is written here.</p>;
  }
  const line = (a: TeamActivityWire) => (
    <li key={a.id} className="flex flex-col gap-0.5 py-2 text-[15px] jd-tm-text sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <span>{a.summary}</span>
      <span className="shrink-0 text-[15px] tabular-nums jd-tm-sub"><LocalTime value={a.createdAt} format="datetime" /></span>
    </li>
  );
  return (
    <div className="jd-tm">
      <ul className="divide-y jd-tm-divide" aria-label="Recent team changes">{activity.slice(0, SHOWN).map(line)}</ul>
      {activity.length > SHOWN ? (
        <details className="group mt-1">
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-[15px] font-semibold jd-tm-link underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2">
            Show {activity.length - SHOWN} earlier
          </summary>
          <ul className="divide-y jd-tm-divide" aria-label="Earlier team changes">{activity.slice(SHOWN).map(line)}</ul>
        </details>
      ) : null}
    </div>
  );
}
