'use client';

import { useLaunchScope } from '@/components/dashboard/CustodyPhaseContext';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Check,
  Clock,
  Layers,
  Send,
  ShieldCheck,
  Wallet,
  Plus,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';

import LocalTime from '@/components/LocalTime';
import type { Status } from '@/components/StatusBadge';
import DashPageHeader from '@/components/dashboard/DashPageHeader';
import { usePhone } from '@/components/dashboard/Device';
import PhoneHome from '@/components/home/PhoneHome';
import { Figure, FigureError, FigureSkeleton, PaymentPill } from '@/components/home/parts';
import MarketToday, { type MarketItem, type MarketRead } from '@/components/home/MarketToday';
import TreasurySummary, { type TreasuryOverview, type TreasuryRead } from '@/components/home/TreasurySummary';
import WalletBody from '@/components/home/WalletBody';
import NextUp from '@/components/home/NextUp';
import { readWallet, type WalletState } from '@/components/home/wallet-state';
import { homeNext } from '@/lib/dashboard/home-next';
import { waitingForMe } from '@/lib/dashboard/phone';
import {
  approvalNote,
  formatUsdcMinor,
  ownRequestsNote,
  type HomePaymentRow,
  type HomeSummary,
} from '@/lib/dashboard/home';
import { cn } from '@/lib/utils';

/*
 * Home (v2 brief 5.2), laid out as the Jade handoff (19 Dec 2026,
 * Dashboard-Home): Splash Wallet, Needs approval and Sent this month over
 * Recent payments and Treasury, with quick actions and Zeke's drafts beside.
 *
 * Every figure is read. The settlement-engine container, the roadmap cards,
 * the corridor table of model volumes and test success, "Settlement SLA
 * 400ms", the sine-wave FX ticker, a hard-coded "Batch TOTP authorization ·
 * 12 transfers" and the treasury projection were all deleted: none of them
 * came from this business's records. A figure that cannot be read says so.
 * Treasury is the business wallet's own USDC and USDY (GET
 * /api/treasury/wallet), never the retired custodial ledger.
 */

/** KYB lifecycle, in the words a customer needs rather than the enum. */
const KYB_COPY: Record<string, { value: string; status: Status }> = {
  REGISTERED: { value: 'Not started. Finish business verification to send money.', status: 'pending' },
  KYB_SUBMITTED: { value: 'Submitted. We are reviewing your business.', status: 'pending' },
  KYB_PROVIDER_APPROVED: { value: 'Checks passed. Waiting for Splashz sign-off.', status: 'pending' },
  ACTIVE: { value: 'Approved. Your business is verified.', status: 'verified' },
  REJECTED: { value: 'Not approved. Contact compliance.', status: 'failed' },
  SUSPENDED: { value: 'Suspended. Contact compliance.', status: 'failed' },
};

const QUICK_ACTIONS = [
  { href: '/dashboard/transfer', label: 'Pay someone', help: 'A business on Splashz, a wallet or a bank account', icon: Send },
  { href: '/dashboard/batch', label: 'Batch payout', help: 'Pay many suppliers from one sheet', icon: Layers },
  { href: '/dashboard/wallet', label: 'Open Wallet', help: 'Balances and your wallet address', icon: Wallet },
  { href: '/dashboard/zeke', label: 'Ask Zeke', help: 'Draft a payment or find a receipt', icon: Bot },
] as const;

/** The USDC-only launch opens no batch payout and pays no bank account, so Home offers and names neither. */
const USDC_ACTIONS = QUICK_ACTIONS.filter((a) => a.href !== '/dashboard/batch').map((a) =>
  a.href === '/dashboard/transfer' ? { ...a, help: 'A business on Splashz or a wallet' } : a,
);

/** Two letters for a payee's circle: "Kinabalu Trading Co." is KT. */
function initialsOf(name: string) {
  return (
    name
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '·'
  );
}

/** The page header's badge: verified only once the KYB gate says the business is clear. */
function KybPill({ status }: { status: 'pending' | 'verified' }) {
  return (
    <span className={cn('jd-home-kyb', status === 'verified' ? 'is-verified' : 'is-pending')}>
      <span className="jd-home-kyb-mark" aria-hidden="true">
        {status === 'verified' ? <Check size={11} strokeWidth={3.4} /> : null}
      </span>
      {status === 'verified' ? 'Verified business' : 'Not verified yet'}
    </span>
  );
}

/**
 * One bar per UTC day of this month so far, from the server's per-day totals
 * (lib/dashboard/home.ts), today's in green. They add up to the figure above.
 */
function SentBars({ daily }: { daily: readonly string[] }) {
  const values = daily.map((d) => (/^\d+$/.test(d) ? BigInt(d) : 0n));
  const max = values.reduce((m, v) => (v > m ? v : m), 0n);
  if (max === 0n) return null;
  const busiest = values.indexOf(max) + 1;
  return (
    <div
      role="img"
      aria-label={`Sent each day this month (UTC), ${values.length} ${values.length === 1 ? 'day' : 'days'}. The most was ${formatUsdcMinor(max)} USDC, on day ${busiest}.`}
      className={cn('jd-home-bars', values.length > 16 && 'is-dense')}
    >
      {values.map((v, i) => (
        <span
          key={i}
          className={cn(i === values.length - 1 && 'is-today', v === 0n && 'is-zero')}
          style={{ height: v === 0n ? undefined : `${Math.max(8, Number((v * 100n) / max))}%` }}
        />
      ))}
    </div>
  );
}

export default function DashboardHome() {
  const [summary, setSummary] = useState<HomeSummary | null>(null);
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [wallet, setWallet] = useState<WalletState>({ kind: 'loading' });
  const [kyb, setKyb] = useState<{ state: string; blocked: boolean } | null>(null);
  const [workspace, setWorkspace] = useState<string | null>(null);
  // Wallet requests waiting for this person's passkey: null until read, and when it could not be read.
  const [waiting, setWaiting] = useState<number | null>(null);
  const [treasury, setTreasury] = useState<TreasuryRead>({ kind: 'loading' });
  const [market, setMarket] = useState<MarketRead>({ status: 'loading' });
  // What Zeke prepared that waits for a decision (GET /api/oxwal/desk): null until read, or when it could not be.
  const [zekeDrafts, setZekeDrafts] = useState<number | null>(null);
  const phone = usePhone();
  const usdcOnly = useLaunchScope() === 'stablecoin';
  // The clock the expiry note counts down from. Read when the summary lands,
  // and once a minute after, so "expires in 3 min" does not go stale.
  const [nowMs, setNowMs] = useState<number | null>(null);

  const loadSummary = useCallback(async () => {
    setSummaryFailed(false);
    try {
      const res = await fetch('/api/home', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      setSummary((await res.json()) as HomeSummary);
      setNowMs(Date.now());
    } catch {
      setSummaryFailed(true);
    }
  }, []);

  const loadWallet = useCallback(async () => {
    setWallet({ kind: 'loading' });
    setWallet(await readWallet());
  }, []);

  // The treasury in the business's own wallet. A refusal for this membership
  // is said as such; anything else that fails can be retried.
  const loadTreasury = useCallback(async () => {
    setTreasury({ kind: 'loading' });
    try {
      const res = await fetch('/api/treasury/wallet', { cache: 'no-store' });
      if (res.status === 403) {
        setTreasury({ kind: 'no_access' });
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      setTreasury({ kind: 'ok', overview: (await res.json()) as TreasuryOverview });
    } catch {
      setTreasury({ kind: 'error' });
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is set when it answers
    void loadSummary();
    void loadWallet();
  }, [loadSummary, loadWallet]);

  // Market today: prices from sources Splash already reads, each with its
  // source and time (lib/server/market-today.ts). Desktop only, like Treasury.
  const loadMarket = useCallback(async () => {
    setMarket({ status: 'loading' });
    try {
      const res = await fetch('/api/market/today', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { items?: MarketItem[]; generatedAt?: string };
      if (!Array.isArray(body.items) || typeof body.generatedAt !== 'string') throw new Error('bad body');
      setMarket({ status: 'ready', items: body.items, generatedAt: body.generatedAt });
    } catch {
      setMarket({ status: 'error' });
    }
  }, []);

  useEffect(() => {
    if (phone) return;
    if (usdcOnly) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is set when it answers
    void loadTreasury();
    void loadMarket();
  }, [phone, usdcOnly, loadTreasury, loadMarket]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Compliance standing, read rather than asserted.
  useEffect(() => {
    let active = true;
    void fetch('/api/kyb/state', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { state?: string; blocked?: boolean } | null) => {
        if (!active || !d?.state) return;
        setKyb({ state: d.state, blocked: Boolean(d.blocked) });
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void fetch('/api/wallet/signing-requests', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { requests?: unknown } | null) => {
        if (active) setWaiting(d ? waitingForMe(d.requests) : null);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void fetch('/api/auth/session', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { organization?: string } | null) => {
        if (active && d?.organization) setWorkspace(d.organization);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void fetch('/api/oxwal/desk', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { known?: boolean; drafts?: unknown } | null) => {
        if (active && d?.known && typeof d.drafts === 'number') setZekeDrafts(d.drafts);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const note = summary && nowMs !== null ? approvalNote(summary.needsApproval, nowMs) : null;
  const ownNote = summary ? ownRequestsNote(summary.needsApproval) : null;

  // The soonest approval lapsed while the page was open: fetch the count
  // again rather than keep counting it. Once per summary, so a page clock
  // ahead of the server's cannot loop.
  const refetchedFor = useRef<string | null>(null);
  const stale = Boolean(note?.stale);
  useEffect(() => {
    if (!stale || !summary || refetchedFor.current === summary.generatedAt) return;
    refetchedFor.current = summary.generatedAt;
    void loadSummary();
  }, [stale, summary, loadSummary]);

  const kybCopy = kyb ? KYB_COPY[kyb.state] ?? { value: kyb.state, status: 'pending' as Status } : null;

  const next = homeNext({ kybBlocked: kyb ? kyb.blocked : null, waiting, wallet, payments: summary ? summary.recent.length : null });

  // A phone has its own Home (v2 brief 5.10): the same reads, arranged for a thumb.
  if (phone) {
    return (
      <PhoneHome
        workspace={workspace}
        summary={summary}
        summaryFailed={summaryFailed}
        onRetrySummary={() => void loadSummary()}
        wallet={wallet}
        onRetryWallet={() => void loadWallet()}
        waiting={waiting}
        kyb={kyb && kybCopy ? { blocked: kyb.blocked, text: kybCopy.value } : null}
        approvalNote={note ? { text: note.text, warn: note.warn } : null}
        ownNote={ownNote}
        next={next}
      />
    );
  }

  return (
    <div className="jd-home">
      <DashPageHeader
        className="jd-home-head"
        title="Home"
        description={
          summary ? (
            <>
              {'Figures as of '}
              <LocalTime value={summary.generatedAt} format="time" locale="en-GB" options={{ hour: '2-digit', minute: '2-digit' }} />
            </>
          ) : undefined
        }
        // No badge until /api/kyb/state answers: an unread state is not 'not verified' (the sidebar reads the same gate).
        actions={kyb ? <KybPill status={kyb.blocked ? 'pending' : 'verified'} /> : null}
      />

      {kyb?.blocked && kybCopy ? (
        <div className="dash-block jd-home-slab jd-home-kyb-note" role="status">
          <div className="flex items-start gap-3">
            <ShieldCheck size={18} className="jd-home-warn-icon mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <p className="jd-home-strong">Business verification</p>
              <p className="jd-home-sub text-[13px]">{kybCopy.value}</p>
            </div>
          </div>
          <Link href="/dashboard/setup" className="dash-btn dash-btn-ghost min-h-11 shrink-0">
            Continue setup
          </Link>
        </div>
      ) : null}

      <NextUp next={next} />

      {/* The three figures */}
      <section aria-label="This business at a glance" className="jd-home-glance">
        {/* Splash Wallet */}
        <article className="dash-block jd-wallet-card jd-home-slab jd-home-card" aria-labelledby="home-wallet" aria-busy={wallet.kind === 'loading'}>
          <div className="flex items-center justify-between gap-2">
            <h2 id="home-wallet" className="jd-home-wallet-kicker">
              <Wallet size={15} aria-hidden="true" />
              Splashz Wallet
            </h2>
            <span className="jd-chain-chip jd-home-chain">
              <span className="jd-home-chain-on">on</span>
              <Image src="/jade/logo-sui.png" alt="" width={22} height={22} />
              <b>Sui</b>
            </span>
          </div>
          <WalletBody wallet={wallet} onRetry={() => void loadWallet()} />
          <div className="mt-1 flex flex-wrap gap-2">
            <Link href="/dashboard/wallet" className="dash-btn dash-btn-ghost">
              <Plus size={15} aria-hidden="true" />
              Add funds
            </Link>
            <Link href="/dashboard/transfer" className="dash-btn dash-btn-gold">
              <Send size={15} aria-hidden="true" />
              Pay someone
            </Link>
          </div>
        </article>

        {/* Needs approval */}
        <article className="dash-block jd-home-slab jd-home-card" aria-labelledby="home-approvals" aria-busy={!summary && !summaryFailed}>
          <h2 id="home-approvals" className="jd-home-kicker">
            <Check size={15} strokeWidth={2.4} aria-hidden="true" />
            Needs approval
          </h2>
          {summary ? (
            <>
              <Figure
                value={String(summary.needsApproval.count)}
                unit={summary.needsApproval.count === 1 ? 'payment' : 'payments'}
              />
              {note ? (
                <p className={cn('jd-home-note', note.warn && 'is-warn')}>
                  {note.warn ? <Clock size={14} aria-hidden="true" /> : null}
                  {note.text}
                </p>
              ) : null}
              {ownNote ? <p className="jd-home-note">{ownNote}</p> : null}
              {summary.needsApproval.count > 0 || ownNote ? (
                <Link href="/queue" className="jd-home-link">
                  {summary.needsApproval.count > 0 ? 'Review approvals' : 'See your requests'}
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              ) : null}
            </>
          ) : summaryFailed ? (
            <FigureError onRetry={() => void loadSummary()} />
          ) : (
            <FigureSkeleton />
          )}
        </article>

        {/* Sent this month */}
        <article className="dash-block jd-home-slab jd-home-card" aria-labelledby="home-sent" aria-busy={!summary && !summaryFailed}>
          <h2 id="home-sent" className="jd-home-kicker">
            <Send size={15} aria-hidden="true" />
            Sent this month
          </h2>
          {summary ? (
            <>
              <Figure mid value={formatUsdcMinor(summary.sentThisMonth.usdcMinor)} unit="USDC" />
              <p className="jd-home-note is-quiet">
                {summary.sentThisMonth.payments} settled {summary.sentThisMonth.payments === 1 ? 'payment' : 'payments'} since{' '}
                <LocalTime value={summary.sentThisMonth.since} format="date" locale="en-GB" options={{ day: 'numeric', month: 'short', timeZone: 'UTC' }} /> (UTC)
              </p>
              {summary.sentThisMonth.notCounted > 0 ? (
                <p className="jd-home-note is-quiet is-small">
                  {summary.sentThisMonth.notCounted} paid in another stablecoin {summary.sentThisMonth.notCounted === 1 ? 'is' : 'are'} not counted.
                </p>
              ) : null}
              {summary.sentThisMonth.unreadable > 0 ? (
                <p className="jd-home-note is-quiet is-small">
                  {summary.sentThisMonth.unreadable} with an amount we couldn&rsquo;t read {summary.sentThisMonth.unreadable === 1 ? 'is' : 'are'} not counted.
                </p>
              ) : null}
              {Array.isArray(summary.sentThisMonth.daily) ? <SentBars daily={summary.sentThisMonth.daily} /> : null}
            </>
          ) : summaryFailed ? (
            <FigureError onRetry={() => void loadSummary()} />
          ) : (
            <FigureSkeleton />
          )}
        </article>
      </section>

      <div className="jd-home-split">
        {/* Quick actions and Zeke's drafts: first on a narrow screen, the right column on a desktop. */}
        <div className="jd-home-side">
          <nav aria-labelledby="home-actions" className="dash-block jd-home-slab jd-home-actions">
            <h2 id="home-actions" className="jd-home-h2">Quick actions</h2>
            <ul className="grid grid-cols-2 gap-2.5 lg:grid-cols-1">
              {(usdcOnly ? USDC_ACTIONS : QUICK_ACTIONS).map(({ href, label, help, icon: Icon }) => (
                <li key={href}>
                  <Link href={href} className="jd-home-qa">
                    <span className="jd-home-qa-icon">
                      <Icon size={17} aria-hidden="true" />
                    </span>
                    <span className="min-w-0">
                      <span className="jd-home-strong block">{label}</span>
                      <span className="jd-home-small mt-0.5 hidden sm:block">{help}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          {zekeDrafts !== null && zekeDrafts > 0 ? (
            <aside aria-labelledby="home-zeke" className="jd-home-zeke">
              <Image src="/cinematic/agent-bot-cut.png" alt="" width={70} height={70} className="shrink-0" />
              <span className="flex flex-col gap-1">
                <span id="home-zeke" className="jd-home-strong">
                  Zeke drafted {zekeDrafts} {zekeDrafts === 1 ? 'request' : 'requests'}
                </span>
                <span className="jd-home-zeke-text">A person on your team approves them.</span>
                <Link href="/queue" className="jd-home-link is-tight">See drafts</Link>
              </span>
            </aside>
          ) : null}
        </div>

        <div className="jd-home-main">
          {/* Market today sits where Recent payments was; Recent payments goes under Treasury (Sky, 20 Dec 2026).
              Its prices are for bank payouts and Treasury, which the USDC launch does not have. */}
          {usdcOnly ? null : <MarketToday read={market} onRetry={() => void loadMarket()} />}

          {usdcOnly ? null : <TreasurySummary read={treasury} onRetry={() => void loadTreasury()} />}

          {/* Recent payments */}
          <section aria-labelledby="home-recent" className="dash-block jd-home-slab jd-home-panel">
            <div className="jd-home-panel-head">
              <h2 id="home-recent" className="jd-home-h2">Recent payments</h2>
              <Link href="/dashboard/history" className="jd-home-link">
                View all
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>

            {summary === null ? (
              <p className="jd-home-empty text-center" role="status">
                {summaryFailed ? (
                  <>
                    Couldn&rsquo;t load your payments.{' '}
                    <button type="button" onClick={() => void loadSummary()} className="jd-home-link inline-flex underline decoration-1 underline-offset-2">
                      Try again
                    </button>
                  </>
                ) : (
                  'Loading payments…'
                )}
              </p>
            ) : summary.recent.length === 0 ? (
              <div className="jd-home-empty text-center">
                <p className="jd-home-strong">No payments yet.</p>
                <p className="mt-1">Your first payment and its receipt will appear here.</p>
                <Link href="/dashboard/transfer" className="dash-btn mt-4 min-h-11">
                  Pay someone
                </Link>
              </div>
            ) : (
              <>
                {/* Narrow screens: one row per payment. */}
                <ul className="jd-home-list sm:hidden">
                  {summary.recent.map((row: HomePaymentRow) => (
                    <li key={row.id}>
                      <div className="min-w-0">
                        <p className="jd-home-strong truncate">{row.recipient}</p>
                        <p className="jd-home-small mt-0.5">
                          {row.type} ·{' '}
                          <LocalTime value={row.createdAt} format="date" locale="en-GB" options={{ day: 'numeric', month: 'short' }} />
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="jd-home-money">{row.amount}</p>
                        <div className="mt-1"><PaymentPill status={row.status} /></div>
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Wider screens: the board's table. */}
                <div className="hidden overflow-x-auto sm:block">
                  <table className="jd-table jd-home-table w-full">
                    <thead>
                      <tr>
                        <th scope="col">Recipient</th>
                        <th scope="col">Type</th>
                        <th scope="col">They get</th>
                        <th scope="col">Status</th>
                        <th scope="col" className="hidden text-right md:table-cell">Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.recent.map((row: HomePaymentRow) => (
                        <tr key={row.id}>
                          <td>
                            <span className="flex items-center gap-2.5">
                              <span aria-hidden="true" className="jd-initials jd-home-initials">{initialsOf(row.recipient)}</span>
                              <span className="jd-home-strong">{row.recipient}</span>
                            </span>
                          </td>
                          <td className="jd-home-cell-sub">{row.type}</td>
                          <td className="jd-home-money">{row.amount}</td>
                          <td><PaymentPill status={row.status} /></td>
                          <td className="jd-home-cell-sub hidden text-right md:table-cell">
                            <LocalTime value={row.createdAt} format="date" locale="en-GB" options={{ day: 'numeric', month: 'short' }} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
