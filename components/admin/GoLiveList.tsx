'use client';

import { useState } from 'react';
import { CircleCheck, CircleDashed, CircleHelp, ClipboardCopy } from 'lucide-react';

import type { GoLiveList as List, GoLiveRow, GoLiveState } from '@/lib/server/go-live-list';

/** What is left before real money, for Sky and Sebastian to read together: who does it, what stays closed without it, what to do. */

const STATE: Record<GoLiveState, { word: string; Icon: typeof CircleCheck; icon: string; chip: string }> = {
  done: { word: 'Done', Icon: CircleCheck, icon: 'text-[var(--ok)]', chip: 'bg-[var(--ok-bg)]' },
  todo: { word: 'Not yet', Icon: CircleDashed, icon: 'text-[var(--pending)]', chip: 'bg-[var(--pending-bg)]' },
  ask: { word: 'Ask', Icon: CircleHelp, icon: 'text-[var(--jd-ink)]', chip: 'bg-[var(--jd-mint-bg)]' },
};

const WHO = ['Everybody', 'Sky', 'Sebastian'] as const;
type Who = (typeof WHO)[number];
const isFor = (row: GoLiveRow, who: Who) => who === 'Everybody' || row.who.includes(who);

function Row({ row }: { row: GoLiveRow }) {
  const { word, Icon, icon, chip } = STATE[row.state];
  return (
    <li className="ja-live-row">
      <span className={`inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-1 text-[14px] font-bold text-[var(--jd-ink)] ${chip}`}>
        <Icon className={`h-4 w-4 ${icon}`} aria-hidden="true" />
        {word}
      </span>
      <div className="min-w-0">
        <h3 className="text-[17px] font-extrabold leading-snug text-[var(--jd-ink)]">{row.title}</h3>
        <dl className="ja-live-why">
          <div><dt>Without it</dt><dd>{row.without}</dd></div>
          {row.state === 'done' ? null : <div><dt>What to do</dt><dd>{row.todo}</dd></div>}
        </dl>
      </div>
      <p className="ja-live-who">{row.who}</p>
    </li>
  );
}

export default function GoLiveList({ list, text }: { list: List; text: string }) {
  const [who, setWho] = useState<Who>('Everybody');
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');
  const groups = list.must.map((group) => ({ ...group, items: group.items.filter((row) => isFor(row, who)) })).filter((group) => group.items.length > 0);
  const later = list.later.items.filter((row) => isFor(row, who));

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  };

  return (
    <section id="go-live-must" aria-label="What we still need" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Show the lines of" className="flex flex-wrap gap-2">
          {WHO.map((name) => (
            <button key={name} type="button" onClick={() => setWho(name)} aria-pressed={who === name} className="ja-live-tab">{name}</button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <p role="status" className="text-[14px] font-bold text-[var(--jd-ink)]">{copied === 'yes' ? 'Copied. Paste it in your chat.' : copied === 'failed' ? 'This browser did not let us copy.' : ''}</p>
          <button type="button" onClick={() => void copy()} className="dash-btn dash-btn-ghost ja-btn-sm inline-flex items-center gap-2">
            <ClipboardCopy className="h-4 w-4" aria-hidden="true" />
            Copy the list
          </button>
        </div>
      </div>
      {groups.map((group) => (
        <section key={group.id} aria-labelledby={`go-live-${group.id}`} className="dash-surface p-5 md:p-6">
          <h2 id={`go-live-${group.id}`} className="text-[21px] font-black tracking-tight text-[var(--jd-ink)]">{group.title}</h2>
          <p className="mt-1 text-[15px] leading-6 text-[var(--jd-text)]">{group.lead}</p>
          <ul className="mt-3 divide-y divide-[var(--jd-line)]">{group.items.map((row) => <Row key={row.id} row={row} />)}</ul>
        </section>
      ))}
      {later.length > 0 ? (
        <details className="dash-surface ja-live-fold">
          <summary>{list.later.title}<small>{list.later.lead}</small></summary>
          <ul className="divide-y divide-[var(--jd-line)]">{later.map((row) => <Row key={row.id} row={row} />)}</ul>
        </details>
      ) : null}
    </section>
  );
}
