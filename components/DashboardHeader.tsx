'use client';

import type { LaunchScope } from '@/lib/launch-scope-rules';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Bell, Camera, ChevronDown, LogOut, Plus, Search, Settings, UserRound, X } from 'lucide-react';

import LocalTime from '@/components/LocalTime';
import { GuideButton } from '@/components/guide/Guide';
import { SecurityButton } from '@/components/security/SecurityRadar';
import type { CustomerSession } from '@/lib/auth/customer-session';
import type { CustomerWorkspaceRole } from '@/lib/auth/customer-session';

/** The names lib/team/view.ts ROLE_NAME uses, kept here so the bar does not bundle the team module. */
const ROLE_NAME: Record<CustomerWorkspaceRole, string> = { viewer: 'Viewer', maker: 'Staff', checker: 'Approver', admin: 'Owner' };

/*
 * The Jade top bar (handoff 19 Dec 2026, BRIEF "Dashboard shell"): search,
 * the security radar, the Approvals count, notifications, New payment and the account menu, on
 * the peach grain. Every figure here is read from the server: the count from
 * /api/home (the same approval queue /queue reads), the notices from
 * /api/approvals/waiting (this person's own, last 7 days).
 */

interface DashboardHeaderProps {
  collapsed: boolean;
  session: CustomerSession;
  onLogout: () => void | Promise<void>;
  /** The launch scope; the header sits outside the pages' context, so the shell hands it over. */
  launchScope?: LaunchScope;
}

type Notice = { id: string; title: string; body: string; linkPath: string; createdAt: string };

/** Where search can take you: the pages, by the words people use for them. */
const DESTINATIONS: Array<{ label: string; href: string; words: string }> = [
  { label: 'Home', href: '/dashboard', words: 'home overview balance' },
  { label: 'Payments', href: '/dashboard/transfer', words: 'pay send transfer payment payments new' },
  { label: 'Batch payouts', href: '/dashboard/batch', words: 'batch payroll sheet many bulk' },
  { label: 'Invoices', href: '/dashboard/invoices', words: 'invoice bill get paid request' },
  { label: 'Wallet', href: '/dashboard/wallet', words: 'wallet add funds money top up withdraw address tron usdt' },
  { label: 'Treasury', href: '/dashboard/treasury', words: 'treasury vault earn yield idle' },
  { label: 'Recipients', href: '/dashboard/recipients', words: 'recipient payee supplier contact' },
  { label: 'History', href: '/dashboard/history', words: 'history receipt past export statement' },
  { label: 'Approvals', href: '/queue', words: 'approve approval sign waiting' },
  { label: 'Zeke', href: '/dashboard/zeke', words: 'zeke assistant ai draft help' },
  { label: 'Account setup', href: '/dashboard/setup', words: 'setup verify business check kyb onboarding' },
  { label: 'Settings', href: '/dashboard/settings', words: 'settings team rules limits freeze notifications' },
  { label: 'Security', href: '/dashboard/settings/security', words: 'security safe passkey backup key google apple sign lost phone' },
  { label: 'Support', href: '/dashboard/customer-service', words: 'support help contact' },
];

/** Where search can take you in this launch: a USDC-only one has no batch payouts and no Treasury. */
function destinationsFor(scope: LaunchScope | undefined) {
  if (scope !== 'stablecoin') return DESTINATIONS;
  return DESTINATIONS.filter((d) => d.href !== '/dashboard/batch' && d.href !== '/dashboard/treasury');
}

function initialsFor(session: CustomerSession) {
  const source = session.name || session.organization || session.email;
  return (
    source
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('') || 'S'
  );
}

export default function DashboardHeader({ collapsed, session, onLogout, launchScope }: DashboardHeaderProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [profileOpen, setProfileOpen] = useState(false);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [approvals, setApprovals] = useState<number | null>(null);
  const [notices, setNotices] = useState<Notice[] | null>(null);
  const [bellOpen, setBellOpen] = useState(false);
  const [seen, setSeen] = useState<string | null>(null);
  // The drawer is drawn in the shell root, not in this bar: the bar starts
  // right of the sidebar, so a scrim inside it left the sidebar uncovered.
  const [drawerHost, setDrawerHost] = useState<HTMLElement | null>(null);

  const profileRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  const closeBellRef = useRef<HTMLButtonElement>(null);
  const initials = initialsFor(session);

  /* The count and the notices, read again on every page change. */
  useEffect(() => {
    let live = true;
    fetch('/api/home', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (live && j?.needsApproval && typeof j.needsApproval.count === 'number') setApprovals(j.needsApproval.count);
      })
      .catch(() => {});
    fetch('/api/approvals/waiting', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (live && Array.isArray(j?.notices)) setNotices(j.notices);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pathname]);

  /* Close menus on an outside click. */
  useEffect(() => {
    function onMouseDown(e: MouseEvent) {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setSearchOpen(false);
    }
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  /* "/" jumps to search from anywhere that is not already a text field. */
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        inputRef.current?.focus();
        setSearchOpen(true);
      }
      if (e.key === 'Escape' && bellOpen) {
        setBellOpen(false);
        bellRef.current?.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [bellOpen]);

  useEffect(() => {
    if (bellOpen) closeBellRef.current?.focus();
  }, [bellOpen]);

  useEffect(() => {
    return () => {
      if (avatar) URL.revokeObjectURL(avatar);
    };
  }, [avatar]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const destinations = destinationsFor(launchScope);
    const pages = q
      ? destinations.filter((d) => d.label.toLowerCase().includes(q) || d.words.split(' ').some((w) => w.startsWith(q)))
      : destinations.slice(0, 6);
    const items = pages.slice(0, 6).map((d) => ({ label: d.label, href: d.href, hint: 'Page' }));
    if (q) items.push({ label: `Payments and receipts matching "${query.trim()}"`, href: `/dashboard/history?q=${encodeURIComponent(query.trim())}`, hint: 'History' });
    return items;
  }, [query, launchScope]);

  function go(href: string) {
    setSearchOpen(false);
    setQuery('');
    inputRef.current?.blur();
    router.push(href);
  }

  function onSearchKey(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSearchOpen(true);
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && results[active]) {
      e.preventDefault();
      go(results[active].href);
    } else if (e.key === 'Escape') {
      setSearchOpen(false);
      inputRef.current?.blur();
    }
  }

  function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const nextAvatar = URL.createObjectURL(file);
    setAvatar((current) => {
      if (current) URL.revokeObjectURL(current);
      return nextAvatar;
    });
    setProfileOpen(false);
  }

  const newest = notices?.[0]?.id ?? null;
  const unread = newest !== null && newest !== seen;

  return (
    <header
      className={`fintech-dashboard-header jd-top fixed right-0 top-0 ${bellOpen ? 'z-[60]' : 'z-20'} hidden h-[68px] items-center justify-between gap-4 px-6 md:flex transition-[left] duration-300 ${
        collapsed ? 'left-20' : 'left-[248px]'
      }`}
    >
      {/* ── Search ─────────────────────────────────────────── */}
      <div ref={searchRef} className="relative w-full max-w-[440px]">
        <div className="jd-search">
          <Search size={18} aria-hidden="true" className="shrink-0 text-[var(--jd-ink)]" />
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-label="Search payments, recipients, receipts"
            aria-expanded={searchOpen}
            aria-controls="jd-search-results"
            aria-activedescendant={searchOpen && results[active] ? `jd-sr-${active}` : undefined}
            placeholder="Search payments, recipients, receipts"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
              setSearchOpen(true);
            }}
            onFocus={() => setSearchOpen(true)}
            onKeyDown={onSearchKey}
          />
          <kbd className="jd-kbd" aria-hidden="true">/</kbd>
        </div>
        {searchOpen && results.length > 0 && (
          <div id="jd-search-results" role="listbox" aria-label="Search results" className="jd-results">
            {results.map((r, i) => (
              <button
                key={r.href}
                id={`jd-sr-${i}`}
                type="button"
                role="option"
                aria-selected={i === active}
                data-active={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => go(r.href)}
              >
                {r.label}
                <small>{r.hint}</small>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── Right controls ─────────────────────────────────── */}
      <div className="flex items-center gap-3">
        <GuideButton />
        <SecurityButton />

        <Link href="/queue" className={`jd-btn ${pathname === '/queue' ? 'jd-btn-mint' : 'jd-btn-white'}`} aria-current={pathname === '/queue' ? 'page' : undefined}>
          Approvals
          {approvals !== null && (
            <span className="jd-count">
              {approvals > 99 ? '99+' : approvals}
              <span className="sr-only"> waiting for you</span>
            </span>
          )}
        </Link>

        <button
          ref={bellRef}
          type="button"
          onClick={() => {
            setDrawerHost(bellRef.current?.closest<HTMLElement>('.jd') ?? document.body);
            setBellOpen(true);
            setSeen(newest);
          }}
          className="jd-btn jd-btn-white jd-btn-icon relative"
          aria-label={unread ? 'Notifications, new' : 'Notifications'}
          aria-haspopup="dialog"
          aria-expanded={bellOpen}
        >
          <Bell size={18} aria-hidden="true" />
          {unread && <span className="jd-bell-dot" aria-hidden="true" />}
        </button>

        <Link href="/dashboard/transfer" className="jd-btn jd-btn-dark">
          <Plus size={18} aria-hidden="true" />
          New payment
        </Link>

        <span aria-hidden="true" className="mx-1 h-9 w-px bg-[var(--jd-ink)]/25" />

        {/* Account menu */}
        <div ref={profileRef} className="relative">
          <button
            type="button"
            onClick={() => setProfileOpen((v) => !v)}
            className="jd-me"
            aria-haspopup="menu"
            aria-expanded={profileOpen}
          >
            <span className="jd-avatar">
              {avatar ? <Image src={avatar} alt="" width={40} height={40} unoptimized className="h-full w-full object-cover" /> : initials}
            </span>
            <span className="hidden lg:block">
              <b>{session.name}</b>
              <small>{session.userRole ? ROLE_NAME[session.userRole] : 'Member'}</small>
            </span>
            <ChevronDown size={16} aria-hidden="true" className={`text-[var(--jd-ink)] transition-transform duration-200 ${profileOpen ? 'rotate-180' : ''}`} />
          </button>

          {profileOpen && (
            <div className="jd-menu" role="menu">
              <div className="border-b border-[var(--jd-line)] px-4 py-3">
                <div className="text-sm font-bold text-[var(--jd-ink)]">{session.organization}</div>
                <div className="truncate text-[13px] text-[var(--jd-sub)]">{session.email}</div>
              </div>
              <div className="p-1.5">
                <Link href="/dashboard/profile" onClick={() => setProfileOpen(false)} className="jd-menu-item rounded-lg" role="menuitem">
                  <UserRound size={16} aria-hidden="true" />
                  My profile
                </Link>
                <button type="button" onClick={() => fileInputRef.current?.click()} className="jd-menu-item rounded-lg" role="menuitem">
                  <Camera size={16} aria-hidden="true" />
                  Change profile photo
                </button>
                <Link href="/dashboard/settings" onClick={() => setProfileOpen(false)} className="jd-menu-item rounded-lg" role="menuitem">
                  <Settings size={16} aria-hidden="true" />
                  Account settings
                </Link>
              </div>
              <div className="border-t border-[var(--jd-line)] p-1.5">
                <button type="button" onClick={onLogout} className="jd-menu-item rounded-lg" role="menuitem">
                  <LogOut size={16} aria-hidden="true" />
                  Log out
                </button>
              </div>
            </div>
          )}
        </div>

        <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} />
      </div>
      {bellOpen && drawerHost && createPortal(
        <>
          <button type="button" tabIndex={-1} aria-hidden="true" className="jd-scrim" onClick={() => setBellOpen(false)} />
          <div className="jd-drawer" role="dialog" aria-modal="true" aria-labelledby="jd-notices-h">
            <div className="flex items-center justify-between border-b-2 border-[var(--jd-ink)] px-5 py-4">
              <h2 id="jd-notices-h" className="text-lg font-extrabold text-[var(--jd-ink)]">
                Notifications
              </h2>
              <button
                ref={closeBellRef}
                type="button"
                onClick={() => {
                  setBellOpen(false);
                  bellRef.current?.focus();
                }}
                className="grid h-11 w-11 place-items-center rounded-lg text-[var(--jd-ink)] hover:bg-[var(--jd-mint-bg)]"
                aria-label="Close notifications"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              {notices === null ? (
                <p className="px-5 py-6 text-sm text-[var(--jd-sub)]">Notifications could not be read just now. Your approvals are still on the Approvals page.</p>
              ) : notices.length === 0 ? (
                <p className="px-5 py-6 text-sm text-[var(--jd-sub)]">Nothing new in the last 7 days. Reminders about payments waiting for approval show here.</p>
              ) : (
                notices.map((n) => (
                  <Link key={n.id} href={n.linkPath} onClick={() => setBellOpen(false)} className="jd-notice">
                    <b>{n.title}</b>
                    <p>{n.body}</p>
                    <span className="jd-notice-time"><LocalTime value={n.createdAt} format="datetime" locale="en-GB" options={{ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }} /></span>
                  </Link>
                ))
              )}
            </div>
            <div className="border-t-2 border-[var(--jd-ink)] px-5 py-4">
              <Link href="/queue" onClick={() => setBellOpen(false)} className="jd-btn jd-btn-white w-full">
                Open Approvals
                <ArrowRight size={18} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </>,
        drawerHost,
      )}
    </header>
  );
}
