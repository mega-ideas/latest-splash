'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Check, ChevronDown, Download, FileSpreadsheet, FileText, RefreshCw, Search } from 'lucide-react';

import LocalTime from '@/components/LocalTime';
import { GuideMark } from '@/components/guide/Guide';
import RunWindow from '@/components/schedule/RunWindow';
import { call, errorText } from '@/components/transfer/api';
import { Loading, Note, Pill } from '@/components/wallet/parts';
import { formatUsdc } from '@/lib/fees/copy';
import { friendlyError, SIGN_IN_HREF, SIGNED_OUT_TEXT } from '@/lib/ui/friendly-error';
import { buildHistory, failureNote, filterHistory, historyCsv, mergeLists, statTones, summaryOf, type BatchRow, type DepositRow, type Direction, type EarlierRow, type Group, type HistoryEntry, type Lists, type ScheduledRunRow, type TransferRow, type WithdrawalRow } from '@/lib/history-page/entries';

const FILTERS: Array<{ id: Group | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'paid', label: 'Paid' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'failed', label: 'Failed' },
  { id: 'not_paid', label: 'Not paid' },
];

/** Money out, money in, or both. */
const WAYS: Array<[Direction | 'all', string]> = [
  ['all', 'In and out'],
  ['out', 'Money out'],
  ['in', 'Money in'],
];

/** What an export can hold: everything, or one of the groups the list filters by. */
const INCLUDE: Array<[Group | 'all', string]> = [
  ['all', 'Everything'],
  ['paid', 'Paid only'],
  ['in_progress', 'In progress only'],
  ['failed', 'Failed only'],
  ['not_paid', 'Not paid only'],
];

const PAGE = 40;
const REFRESH_MS = 15_000;

type View = 'list' | 'export' | 'done';
type Made = { name: string; rows: HistoryEntry[] };

/**
 * History (v2 brief 5.9, Jade handoff 19 Dec 2026), receipts first: every
 * payment, batch and withdrawal of the signed-in person's business, and the
 * money that arrived in its wallet, newest first, each with the receipt to open once there is one. What a row says
 * (Paid, On its way, Waiting for an owner) is worded in
 * lib/history-page/entries.ts; this page only lists, and exports the same
 * rows as a CSV for an accountant. It refreshes only while something is in
 * progress.
 */
export default function HistoryPage({ initialQuery = '' }: { initialQuery?: string }) {
  const [lists, setLists] = useState<Lists | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [failed, setFailed] = useState<string>('');
  const [scheduledNote, setScheduledNote] = useState<string>('');
  const [group, setGroup] = useState<Group | 'all'>('all');
  const [way, setWay] = useState<Direction | 'all'>('all');
  const [moneyInNote, setMoneyInNote] = useState<string>('');
  // The top bar's search lands here as ?q= (components/DashboardHeader.tsx).
  const [query, setQuery] = useState(initialQuery);
  const [shown, setShown] = useState(PAGE);
  const [refreshing, setRefreshing] = useState(false);
  const [view, setView] = useState<View>('list');
  const [made, setMade] = useState<Made | null>(null);
  // What the lists held at the last answer, so a refresh that fails in part keeps the rest.
  const loaded = useRef<Lists | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    const [t, b, w, e, s, d] = await Promise.all([
      call<{ transfers?: TransferRow[] }>('/api/wallet/transfers'),
      call<{ batches?: BatchRow[] }>('/api/wallet/batches'),
      call<{ withdrawals?: WithdrawalRow[] }>('/api/wallet/withdrawals'),
      call<{ items?: EarlierRow[] }>('/api/transfers?filter=all'),
      call<{ runs?: ScheduledRunRow[] }>('/api/wallet/schedules/runs'),
      call<{ deposits?: DepositRow[] }>('/api/wallet/funding/deposits'),
    ]);
    setRefreshing(false);
    const previous = loaded.current;
    // Each list is folded in on its own: one that failed keeps what it held before and is named, a viewer's 403 is the business's rule.
    const merged = mergeLists(previous, {
      transfers: { ok: t.ok, status: t.status, items: t.body?.transfers ?? [] },
      batches: { ok: b.ok, status: b.status, items: b.body?.batches ?? [] },
      withdrawals: { ok: w.ok, status: w.status, items: w.body?.withdrawals ?? [] },
      earlier: { ok: e.ok, status: e.status, items: e.body?.items ?? [] },
    });
    // Scheduled runs are folded in beside the four lists. One that cannot be read keeps what it held, and a viewer's 403 is the business's rule.
    const scheduled = s.ok ? (s.body?.runs ?? []) : s.status === 403 ? [] : (previous?.scheduled ?? []);
    // Money in, the same way. A business with no wallet yet (409) has had none arrive.
    const noneToRead = d.status === 403 || d.status === 409;
    const deposits = d.ok ? (d.body?.deposits ?? []) : noneToRead ? [] : (previous?.deposits ?? []);
    const withScheduled = merged.lists ? { ...merged.lists, scheduled, deposits } : null;
    setMoneyInNote(d.ok || noneToRead || merged.lists === null ? '' : 'Money in could not be refreshed, so it may be missing or out of date below.');
    loaded.current = withScheduled;
    setLists(withScheduled);
    setScheduledNote(s.ok || s.status === 403 || merged.lists === null ? '' : 'Scheduled payments could not be refreshed, so they may be missing or out of date below.');
    // With no list at all the error below says so; a sentence about the last time it loaded would be false.
    setFailed(merged.lists === null ? '' : failureNote(merged.failed, merged.missing));
    setProblem(merged.lists === null ? friendlyError(errorText(t, 'Your history could not be loaded.'), t) : null);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is set when the answers arrive
    void load();
  }, [load]);

  const entries = useMemo(() => (lists ? buildHistory(lists) : []), [lists]);
  const sent = useMemo(() => summaryOf(entries, new Date()), [entries]);
  // The counts on the tabs follow the in or out choice beside them.
  const inWay = useMemo(() => filterHistory(entries, { group: 'all', query: '', direction: way }), [entries, way]);
  const summary = useMemo(() => summaryOf(inWay, new Date()), [inWay]);
  const tones = statTones(summary);
  const visible = useMemo(() => filterHistory(entries, { group, query, direction: way }), [entries, group, query, way]);
  const counts = useMemo(() => ({ all: inWay.length, paid: inWay.filter((e) => e.group === 'paid').length, in_progress: summary.inProgress, failed: summary.failed, not_paid: summary.notPaid }), [inWay, summary]);
  // A count is coloured as an alarm only when there is something to look at (lib/history-page/entries.ts statTones).
  const countTone: Record<Group | 'all', string> = { all: '', paid: '', in_progress: tones.inProgress, failed: tones.failed, not_paid: tones.notPaid };

  // Something can still change by itself (on its way, or a failed withdrawal whose USDC is coming back): ask again every so often, but never from a hidden tab.
  const moving = useMemo(() => entries.some((e) => e.mayChange), [entries]);
  useEffect(() => {
    if (!moving) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [moving, load]);

  return (
    <div className="jd-hx mx-auto w-full max-w-6xl space-y-5">
      <HistoryHeader />

      {view === 'export' ? (
        <ExportPanel entries={entries} onBack={() => setView('list')} onMade={(m) => { setMade(m); setView('done'); }} />
      ) : view === 'done' && made ? (
        <ExportReady made={made} onBack={() => setView('list')} />
      ) : (
        <section aria-labelledby="hx-list-h" className="dash-block jd-hx-card">
          <h2 id="hx-list-h" className="sr-only">Payments and receipts</h2>
          <div className="jd-hx-toolbar">
            <div role="group" aria-label="Show" className="jd-hx-tabs">
              {FILTERS.map((f) => {
                const on = group === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setGroup(f.id);
                      setShown(PAGE);
                    }}
                    className="jd-hx-tab min-h-11"
                  >
                    {f.label}
                    <span className={`jd-hx-count ${countTone[f.id]}`}>{counts[f.id]}</span>
                  </button>
                );
              })}
            </div>
            <div role="group" aria-label="Money in or out" className="jd-hx-tabs">
              {WAYS.map(([value, text]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={way === value}
                  onClick={() => {
                    setWay(value);
                    setShown(PAGE);
                  }}
                  className="jd-hx-tab min-h-11"
                >
                  {text}
                </button>
              ))}
            </div>
            <label className="jd-hx-search">
              <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="sr-only">Search history by payee, reference or amount</span>
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setShown(PAGE);
                }}
                placeholder="Search payee, reference, amount"
              />
            </label>
            <div className="jd-hx-actions">
              <button type="button" onClick={() => void load()} disabled={refreshing} aria-label="Refresh history" className="dash-btn dash-btn-ghost jd-hx-btn jd-hx-btn-icon">
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" />
              </button>
              <button type="button" onClick={() => setView('export')} disabled={entries.length === 0} className="dash-btn dash-btn-ghost jd-hx-btn">
                <Download className="h-4 w-4" aria-hidden="true" />
                Export
              </button>
            </div>
          </div>

          {lists ? (
            <p className="jd-hx-chips">
              <span className="jd-hx-chip">Sent this month <b>{formatUsdc(BigInt(sent.sentThisMonthMinor))} USDC</b></span>
              <span className="jd-hx-chip">{sent.total === 1 ? '1 receipt or record' : `${sent.total} receipts and records`}</span>
            </p>
          ) : null}

          {lists?.restricted ? <Note>Only an owner or a staff member can see the business&rsquo;s payments and batches. You can see its withdrawals, but not open their receipts.</Note> : null}
          {/* A live region is read out when its content changes, so it stays on the page and only its sentence comes and goes. */}
          <div role="status" className="empty:hidden">{failed ? <Note tone="warn">{failed}</Note> : null}</div>
          <div role="status" className="empty:hidden">{scheduledNote ? <Note tone="warn">{scheduledNote}</Note> : null}</div>
          <div role="status" className="empty:hidden">{moneyInNote ? <Note tone="warn">{moneyInNote}</Note> : null}</div>
          {failed ? <button type="button" onClick={() => void load()} disabled={refreshing} className="dash-btn dash-btn-ghost jd-hx-btn self-start"><RefreshCw className="h-4 w-4" aria-hidden="true" />Try again</button> : null}

          {problem ? (
            <div className="space-y-3">
              <Note tone="error">{problem}</Note>
              {problem === SIGNED_OUT_TEXT ? (
                <Link href={SIGN_IN_HREF} className="dash-btn jd-hx-btn">Sign in again</Link>
              ) : (
                <button type="button" onClick={() => void load()} className="dash-btn dash-btn-ghost jd-hx-btn"><RefreshCw className="h-4 w-4" aria-hidden="true" />Try again</button>
              )}
            </div>
          ) : !lists ? (
            <div className="jd-hx-empty"><Loading label="Reading your history…" /></div>
          ) : visible.length === 0 && entries.length === 0 && failed ? null : visible.length === 0 ? (
            <div className="jd-hx-empty">
              <span className="jd-hx-empty-icon"><FileText className="h-5 w-5" aria-hidden="true" /></span>
              <p className="jd-hx-empty-title">{entries.length === 0 ? 'Nothing here yet' : 'Nothing matches'}</p>
              <p className="jd-hx-empty-text">{entries.length === 0 ? 'Payments you make and money that arrives are listed here.' : 'Try another filter or a shorter search.'}</p>
              {entries.length === 0 ? (
                <Link href="/dashboard/transfer" className="dash-btn jd-hx-btn mt-4">Make a transfer</Link>
              ) : null}
            </div>
          ) : (
            <>
              <div className="jd-hx-scroll">
                <table className="jd-hx-table" aria-label="Receipts and records">
                  <thead>
                    <tr>
                      <th scope="col">Reference</th>
                      <th scope="col">Who</th>
                      <th scope="col">What</th>
                      <th scope="col" className="is-num">Amount</th>
                      <th scope="col">Status</th>
                      <th scope="col">Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.slice(0, shown).map((entry) => (
                      <Row key={entry.key} entry={entry} />
                    ))}
                  </tbody>
                </table>
              </div>
              {visible.length > shown ? (
                <div className="text-center">
                  <button type="button" onClick={() => setShown((n) => n + PAGE)} className="dash-btn dash-btn-ghost jd-hx-btn">Show more ({visible.length - shown} left)</button>
                </div>
              ) : null}
            </>
          )}
        </section>
      )}
    </div>
  );
}

/** The page's title block (design: Dashboard-History). History sits under Contacts in the sidebar. */
export function HistoryHeader() {
  return (
    <header className="jd-hx-head">
      <h1 className="dash-title">History</h1>
      <p className="dash-page-desc">Money in and out, with a receipt for what you sent.</p>
    </header>
  );
}

/** The year is said only when it is not this one, as the list reads newest first. */
const DAY_MONTH: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
const DAY_MONTH_YEAR: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };

function Row({ entry }: { entry: HistoryEntry }) {
  const thisYear = entry.date.slice(0, 4) === String(new Date().getUTCFullYear());
  return (
    <Fragment>
      <tr className={entry.explain ? 'has-explain' : undefined}>
        <td className="jd-hx-refcell">
          {entry.href ? (
            <Link href={entry.href} aria-label={`Open the receipt for ${entry.title}`} className={entry.reference ? 'jd-hx-ref' : 'jd-hx-ref is-word'}>
              {entry.reference || (entry.kind === 'earlier' ? 'Open the record' : 'Open receipt')}
            </Link>
          ) : (
            <span className="jd-hx-noref">{entry.reference || 'No receipt'}</span>
          )}
        </td>
        <td>
          <b className="jd-hx-who">{entry.title}</b>
          <RunWindow startsAt={entry.startsAt} windowOpen={entry.windowOpen} serverNowMs={entry.serverNowMs} className="jd-hx-window" />
        </td>
        <td>
          <span className="jd-hx-what">{entry.detail}</span>
          {entry.noReceipt ? <span className="jd-hx-sub">{entry.noReceipt}</span> : null}
        </td>
        <td className="is-num">
          <span className="jd-hx-money">{entry.amountText}</span>
        </td>
        <td className={`jd-hx-status is-${entry.status.tone}`}>
          <Pill tone={entry.status.tone}>{entry.status.label}</Pill>
        </td>
        <td className="jd-hx-date">
          <LocalTime value={entry.date} format="date" locale="en-GB" options={thisYear ? DAY_MONTH : DAY_MONTH_YEAR} />
        </td>
      </tr>
      {entry.explain ? (
        <tr className="jd-hx-explain-row">
          <td colSpan={6}>
            <dl className="jd-hx-explain border-[var(--error)] bg-[var(--error-bg)] text-[var(--ink)]">
              <div>
                <dt>What happened</dt>
                <dd>{entry.explain.why}</dd>
              </div>
              <div>
                <dt>What to do next</dt>
                <dd>{entry.explain.next}</dd>
              </div>
            </dl>
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}

/* Export ------------------------------------------------------------------------ */

/** The months the history covers, newest first, as YYYY-MM (the UTC month of each row, as the CSV writes its dates). */
function monthsOf(entries: HistoryEntry[]): string[] {
  return [...new Set(entries.map((e) => e.date.slice(0, 7)).filter((m) => /^\d{4}-\d{2}$/.test(m)))].sort().reverse();
}

const MONTH: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric', timeZone: 'UTC' };

function MonthName({ month }: { month: string }) {
  return <LocalTime value={`${month}-01T00:00:00Z`} format="date" locale="en-GB" options={MONTH} />;
}

function download(csv: string, name: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Moves focus to a view's heading when the view opens, so a screen reader hears where it landed. */
function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}

function ExportPanel({ entries, onBack, onMade }: { entries: HistoryEntry[]; onBack: () => void; onMade: (made: Made) => void }) {
  const months = useMemo(() => monthsOf(entries), [entries]);
  const [period, setPeriod] = useState<string>('all');
  const [include, setInclude] = useState<Group | 'all'>('all');
  const [way, setWay] = useState<Direction | 'all'>('all');
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const heading = useFocusOnMount<HTMLHeadingElement>();

  // The period list closes on a click outside it or on Escape, as a select would.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (picker.current && !picker.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  const rows = useMemo(() => filterHistory(entries, { group: include, query: '', direction: way }).filter((e) => period === 'all' || e.date.slice(0, 7) === period), [entries, period, include, way]);
  const name = `splash-history-${period === 'all' ? new Date().toISOString().slice(0, 10).replaceAll('-', '') : period}.csv`;

  return (
    <section aria-labelledby="hx-export-h" className="dash-block jd-hx-card">
      <button type="button" onClick={onBack} className="jd-hx-back">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        History
      </button>
      <div>
        <div className="flex items-center">
          <h2 id="hx-export-h" ref={heading} tabIndex={-1} className="jd-hx-h2">Export</h2>
          <GuideMark id="history-export" />
        </div>
        <p className="jd-hx-lead">For your accountant or auditor.</p>
      </div>

      <div className="jd-hx-options">
        <div className="jd-hx-option is-on">
          <span className="jd-hx-option-icon"><FileSpreadsheet className="h-5 w-5" aria-hidden="true" /></span>
          <b>CSV for your books</b>
          <span>Money in and out, with each reference and status. Opens in any spreadsheet.</span>
        </div>
      </div>

      <div className="jd-hx-fields">
        <div className="jd-hx-field" ref={picker}>
          <span id="hx-period-l" className="jd-hx-label">Period</span>
          <button type="button" aria-labelledby="hx-period-l hx-period-v" aria-expanded={open} aria-controls="hx-period-list" onClick={() => setOpen((v) => !v)} className="jd-hx-input">
            <span id="hx-period-v">{period === 'all' ? 'All dates' : <MonthName month={period} />}</span>
            <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
          </button>
          {open ? (
            <ul id="hx-period-list" aria-label="Period" className="jd-hx-menu">
              {['all', ...months].map((m) => {
                const on = period === m;
                return (
                  <li key={m}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        setPeriod(m);
                        setOpen(false);
                      }}
                      className="jd-hx-menu-item min-h-11"
                    >
                      {m === 'all' ? 'All dates' : <MonthName month={m} />}
                      {on ? <Check className="ml-auto h-4 w-4" aria-hidden="true" /> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
        <label className="jd-hx-field">
          <span className="jd-hx-label">In or out</span>
          <span className="jd-hx-select">
            <select value={way} onChange={(e) => setWay(e.target.value as Direction | 'all')} className="jd-hx-input">
              {WAYS.map(([value, text]) => (
                <option key={value} value={value}>{text}</option>
              ))}
            </select>
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          </span>
        </label>
        <label className="jd-hx-field">
          <span className="jd-hx-label">Include</span>
          <span className="jd-hx-select">
            <select value={include} onChange={(e) => setInclude(e.target.value as Group | 'all')} className="jd-hx-input">
              {INCLUDE.map(([value, text]) => (
                <option key={value} value={value}>{text}</option>
              ))}
            </select>
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          </span>
        </label>
      </div>
      <p className="jd-hx-sub">{rows.length === 0 ? 'Nothing in this period matches. Pick another period or include more.' : rows.length === 1 ? '1 row will be exported.' : `${rows.length.toLocaleString('en-US')} rows will be exported.`}</p>

      <div className="jd-hx-foot">
        <button type="button" onClick={onBack} className="dash-btn dash-btn-ghost jd-hx-btn">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </button>
        <button type="button" disabled={rows.length === 0} onClick={() => onMade({ name, rows })} className="dash-btn dash-btn-gold jd-hx-btn">
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
          Export
        </button>
      </div>
    </section>
  );
}

function ExportReady({ made, onBack }: { made: Made; onBack: () => void }) {
  const heading = useFocusOnMount<HTMLHeadingElement>();
  return (
    <section aria-labelledby="hx-ready-h" className="dash-block jd-hx-card">
      <span className="jd-hx-done-mark"><Check className="h-7 w-7" strokeWidth={3} aria-hidden="true" /></span>
      <div>
        <h2 id="hx-ready-h" ref={heading} tabIndex={-1} className="jd-hx-h2 is-big">Export ready</h2>
        <p className="jd-hx-lead">{made.name} · {made.rows.length === 1 ? '1 row' : `${made.rows.length.toLocaleString('en-US')} rows`}</p>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <button type="button" onClick={() => download(historyCsv(made.rows), made.name)} className="dash-btn dash-btn-gold jd-hx-btn">
          <Download className="h-4 w-4" aria-hidden="true" />
          Download
        </button>
        <button type="button" onClick={onBack} className="dash-btn dash-btn-ghost jd-hx-btn">Back to History</button>
      </div>
    </section>
  );
}
