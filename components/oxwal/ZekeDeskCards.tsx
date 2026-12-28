'use client';

import { useLaunchScope } from '@/components/dashboard/CustodyPhaseContext';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Check,
  ChevronRight,
  History,
  Home,
  Layers,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';

import { MEMWAL_NEVER_STORED, MEMWAL_STORED } from '@/lib/agent/memwal-disclosure';
import type { ZekeDeskSnapshot, ZekeRecentState } from '@/lib/agent/zeke-desk';
import { cn } from '@/lib/utils';

/**
 * The Zeke page's cards (design: Dashboard-Zeke, 19 Dec 2026 Jade handoff),
 * plus the ones the phone keeps folded: approvals, What MemWal stores and the
 * quick links. Styles live in styles/jade-zeke.css.
 *
 * Every number on them is the desk snapshot's (lib/agent/zeke-desk.ts). When
 * the snapshot could not be read, a card says what it would show instead of
 * showing 0: "nothing waiting" and "could not look" are different facts.
 * The assistant can be renamed (lib/agent/assistant-name.ts), so its name is
 * passed in, never typed.
 */

/** The Jade card: 2px ink edge, white, the stepped mint shadow. */
export const ZEKE_CARD = 'zk-card';

// ─── What Zeke can do ───────────────────────────────────────────────────────

// True of the tools it has (lib/agent/oxwal.ts): it reads balances, history
// and invoices and prepares proposals; it has no tool that approves or sends.
const CAN_DO: { label: string; answer: 'Yes' | 'Never' }[] = [
  { label: 'Read balances and history', answer: 'Yes' },
  { label: 'Read invoices', answer: 'Yes' },
  { label: 'Draft payments', answer: 'Yes' },
  { label: 'Approve or send money', answer: 'Never' },
];

export function ZekeCanDo({ assistantName }: { assistantName: string }) {
  return (
    <section aria-labelledby="zeke-can-do" className={cn(ZEKE_CARD, 'zk-side-card')}>
      <h2 id="zeke-can-do" className="zk-side-title">
        <Bot className="h-4 w-4" aria-hidden="true" />
        What {assistantName} can do
      </h2>
      <dl className="zk-cando">
        {CAN_DO.map((row) => (
          <div key={row.label} className="zk-cando-row">
            <dt>{row.label}</dt>
            <dd className={cn('zk-pill', row.answer === 'Yes' ? 'zk-pill-ok' : 'zk-pill-bad')}>{row.answer}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// ─── Approvals ──────────────────────────────────────────────────────────────

function closesSoonLine(ms: number | null): string | null {
  if (ms === null || ms <= 0 || ms >= 60 * 60_000) return null;
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return `The soonest closes in ${minutes === 1 ? '1 minute' : `${minutes} minutes`}.`;
}

function waitingInWorkspace(count: number): string {
  return count === 1 ? '1 payment is waiting for approval' : `${count} payments are waiting for approval`;
}

/**
 * "For you" is what this viewer could approve (snapshot.forViewer): under
 * maker-checker a payment they asked for is someone else's to approve, so it
 * is not counted as theirs. The workspace count is said as the workspace's.
 */
export function ZekeApprovals({ snapshot }: { snapshot: ZekeDeskSnapshot | null }) {
  const known = Boolean(snapshot?.known);
  // PENDING_APPROVAL only: a proposal still simulating is not waiting for an approver.
  const inWorkspace = known && snapshot ? (snapshot.awaitingApproval?.count ?? 0) : 0;
  const forViewer = known ? (snapshot?.forViewer ?? null) : null;
  const mine = forViewer?.waiting ?? 0;

  let heading: string;
  let body: string;
  if (!known) {
    heading = 'Your approvals';
    body = 'Open the queue to see what needs your decision.';
  } else if (forViewer && mine > 0) {
    heading = `${mine} waiting for you`;
    body = closesSoonLine(forViewer.soonestCloseMs) ?? 'Each one shows what it pays, from where, and who approves.';
  } else if (inWorkspace === 0) {
    heading = 'Nothing waiting';
    body = 'Payments that need your decision appear here, and in the queue.';
  } else if (forViewer) {
    heading = 'Nothing for you';
    body = `${waitingInWorkspace(inWorkspace)}, for another approver.`;
  } else {
    heading = `${inWorkspace} waiting`;
    body = `${waitingInWorkspace(inWorkspace)} in this workspace.`;
  }

  return (
    <section aria-labelledby="zeke-approvals" className="zk-approvals">
      <p className="zk-approvals-kicker">Approvals</p>
      <h2 id="zeke-approvals">{heading}</h2>
      <p className="zk-approvals-body">{body}</p>
      <Link href="/queue" className="dash-btn dash-btn-gold zk-btn focus-ring">
        Open approvals
      </Link>
    </section>
  );
}

// ─── What MemWal stores ─────────────────────────────────────────────────────

// What is written, from the list tied to its writers (lib/agent/memwal-disclosure.ts).
// The heading says it in plain words; MemWal is the store's internal name.

export function MemWalStores() {
  return (
    <section aria-labelledby="memwal-stores" className="zk-stores">
      <h3 id="memwal-stores" className="zk-stores-title">What gets saved</h3>
      <ul className="zk-stores-list">
        {MEMWAL_STORED.map((item) => (
          <li key={item.label}>
            <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
            {item.label}
          </li>
        ))}
      </ul>
      <div className="zk-never">
        <AlertTriangle className="zk-never-icon h-[18px] w-[18px] shrink-0" aria-hidden="true" />
        <span>
          <b>Never stored</b>
          <span>{MEMWAL_NEVER_STORED.join(', ')}.</span>
        </span>
      </div>
    </section>
  );
}

// ─── Quick links (the phone keeps these folded) ─────────────────────────────

const QUICK_LINKS: { label: string; href: string; icon: LucideIcon }[] = [
  { label: 'Batch payouts', href: '/dashboard/batch', icon: Layers },
  { label: 'Treasury', href: '/dashboard/treasury', icon: TrendingUp },
  { label: 'History and receipts', href: '/dashboard/history', icon: History },
  { label: 'Home', href: '/dashboard', icon: Home },
];

export function ZekeQuickLinks() {
  // Batch payouts and Treasury are not in the USDC-only launch.
  const usdcOnly = useLaunchScope() === 'stablecoin';
  const links = QUICK_LINKS.filter((l) => !(usdcOnly && (l.href === '/dashboard/batch' || l.href === '/dashboard/treasury')));
  return (
    <nav aria-label="Quick links" className="zk-quick">
      {links.map(({ label, href, icon: Icon }) => (
        <Link key={href} href={href} className="zk-quick-link focus-ring">
          <span>
            <Icon className="h-4 w-4" aria-hidden="true" />
            {label}
          </span>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      ))}
    </nav>
  );
}

// ─── Recent with Zeke ───────────────────────────────────────────────────────

const STATE_TONE: Record<ZekeRecentState, string> = {
  waiting: 'is-wait',
  approved: 'is-wait',
  sent: 'is-ok',
  rejected: 'is-off',
  expired: 'is-off',
  failed: 'is-bad',
  draft: 'is-off',
};

/** Where a row goes: what still needs a person goes to the queue, what went to History. */
function hrefFor(state: ZekeRecentState): string | null {
  if (state === 'waiting' || state === 'approved') return '/queue';
  if (state === 'sent') return '/dashboard/history';
  return null;
}

/**
 * What Zeke prepared lately, from the desk snapshot. `panel` is the left
 * column of the desk (design "Recent"), `list` is the phone's card.
 */
export function ZekeRecent({
  snapshot,
  state,
  assistantName,
  variant = 'list',
}: {
  snapshot: ZekeDeskSnapshot | null;
  state: 'loading' | 'ready' | 'unavailable';
  assistantName: string;
  variant?: 'list' | 'panel';
}) {
  const items = snapshot?.known ? snapshot.recent : [];
  return (
    <section aria-labelledby="zeke-recent" className={cn('zk-recent', variant === 'panel' ? 'is-panel' : 'is-list')}>
      <h2 id="zeke-recent" className="zk-recent-title">
        Recent with {assistantName}
      </h2>
      <div className="zk-recent-body">
        {state === 'loading' && (
          <div className="zk-recent-skeleton" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        )}
        {state === 'unavailable' && (
          <p className="zk-recent-empty">
            Recent work could not be read just now. What {assistantName} prepared is still in the approval queue.
          </p>
        )}
        {state === 'ready' && items.length === 0 && (
          <p className="zk-recent-empty">
            Nothing yet. What you ask {assistantName} to prepare appears here, with where it stands.
          </p>
        )}
        {items.length > 0 && (
          <ul className="zk-recent-list">
            {items.map((item) => {
              const href = hrefFor(item.state);
              const row = (
                <>
                  <b>{item.title}</b>
                  <span className="zk-recent-meta">
                    <span>{item.when}</span>
                    <span className={cn('zk-recent-state', STATE_TONE[item.state])}>
                      {item.label}
                      {href && <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
                    </span>
                  </span>
                </>
              );
              return (
                <li key={item.id}>
                  {href ? (
                    <Link href={href} className="zk-recent-item focus-ring">
                      {row}
                    </Link>
                  ) : (
                    <div className="zk-recent-item">{row}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
