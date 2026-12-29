'use client';

import '@/styles/jade-dashboard.css';
import '@/styles/jade-home.css';
import '@/styles/jade-invoices.css';
import '@/styles/jade-zeke.css';
import '@/styles/jade-treasury.css';
import '@/styles/jade-recipients.css';
import '@/styles/jade-history.css';
import '@/styles/jade-settings.css';
import '@/styles/jade-security.css';
import '@/styles/jade-support.css';
import '@/styles/jade-approvals.css';

import Image from 'next/image';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import FloatingCopilot from '@/components/FloatingCopilot';
import CustomerGuides from '@/components/guide/CustomerGuides';
import { GuideButton } from '@/components/guide/Guide';
import DashboardHeader from '@/components/DashboardHeader';
import { CustodyPhaseContext, ExchangeOpenContext, LaunchScopeContext, SweepSwitchContext } from '@/components/dashboard/CustodyPhaseContext';
import { DeviceProvider, OffPhone, OnPhone } from '@/components/dashboard/Device';
import GovernanceAlertBanner from '@/components/dashboard/GovernanceAlertBanner';
import InvitationBanner from '@/components/team/InvitationBanner';
import PhoneTabBar from '@/components/dashboard/PhoneTabBar';
import { SecurityButton, SecurityPanel } from '@/components/security/SecurityRadar';
import type { CustomerSession } from '@/lib/auth/customer-session';
import type { GovernanceBannerAlert } from '@/lib/server/governance-events';
import type { LaunchScope } from '@/lib/launch-scope-rules';
import { networkChip } from '@/lib/network-label';
import {
  dashboardNav,
  isCurrent,
  pageLock,
  type DashboardNav,
  type NavIcon,
  type NavItem,
  type NavLocks,
  type SetupProgress,
} from '@/lib/dashboard/nav';
import {
  Bot,
  FileText,
  History,
  House,
  Layers,
  ListChecks,
  Lock,
  LogOut,
  Menu,
  Phone,
  Send,
  Settings,
  TrendingUp,
  UserCircle,
  Wallet,
  X,
  type LucideIcon,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';

// ─── Nav ──────────────────────────────────────────────────────────────────────
// The order, the locks and the current-page rule live in lib/dashboard/nav.ts
// (tested as behaviour in tests/dashboard-nav.test.mjs). This file draws them.

const ICONS: Record<NavIcon, LucideIcon> = {
  home: House,
  zeke: Bot,
  transfer: Send,
  batch: Layers,
  invoices: FileText,
  wallet: Wallet,
  treasury: TrendingUp,
  recipients: UserCircle,
  history: History,
  settings: Settings,
  support: Phone,
  setup: ListChecks,
};

type DashboardShellProps = {
  children: ReactNode;
  session: CustomerSession;
  /** KYB gate state, resolved server-side in app/dashboard/layout.tsx. */
  kyb?: { state: string; blocked: boolean; reason: string };
  /** Onboarding locks, resolved by the SAME server layout from the SAME
   *  gates the money routes enforce (lib/server/kyb-gate.ts,
   *  lib/server/onboarding.ts, lib/server/custody-phase.ts). Padlocks here
   *  are presentation; the routes stay the security. Absent (no database on
   *  a dev machine) means nothing is locked, mirroring the gates' own dev
   *  posture. */
  locks?: NavLocks;
  /** Account setup progress (required steps 1-4), from the same layout.
   *  Absent when it could not be read. */
  setup?: SetupProgress;
  /** The operator's sweep switch (`sweepAccountEnabled()`), resolved by the
   *  same layout. Separate from `locks` because it needs no database. */
  sweepOn?: boolean;
  /** The launch scope (lib/server/launch-scope.ts), resolved by the same
   *  layout. Needs no database, so it locks even when `locks` is absent. */
  launchScope?: LaunchScope;
  /** False when the USDC-only launch cannot pay an exchange account (lib/server/launch-scope.ts). */
  exchangeOpen?: boolean;
  /** Active governance alerts for this person (a contract change announced or
   *  in force), resolved by the same layout from their own recorded in-app
   *  deliveries (lib/server/governance-alerts-store.ts). Empty for anyone who
   *  is not a business owner. */
  governanceAlerts?: GovernanceBannerAlert[];
  /** The server's hint that this is a phone (lib/device.ts), read where the layout renders. Only the first paint: the window's width decides after. */
  phoneHint?: boolean;
};

type LinkProps = {
  item: NavItem;
  pathname: string;
  collapsed: boolean;
  locks: NavLocks | undefined;
  scope: LaunchScope | undefined;
  nested?: boolean;
  onNavigate?: () => void;
};

/** One rail link: 44px tall, the current page announced, a padlock said in words. */
function NavLink({ item, pathname, collapsed, locks, scope, nested = false, onNavigate }: LinkProps) {
  const current = isCurrent(item.href, pathname, item.also);
  const lock = pageLock(item.href, locks, scope);
  const Icon = ICONS[item.icon];
  return (
    <Link
      href={lock ? lock.href : item.href}
      aria-current={current ? 'page' : undefined}
      title={lock?.reason ?? (collapsed ? item.label : undefined)}
      onClick={onNavigate}
      className={`jd-link min-h-11 ${collapsed ? 'justify-center' : ''} ${nested ? 'is-nested' : ''} ${lock ? 'is-locked' : ''}`}
    >
      <Icon size={nested ? 16 : 18} aria-hidden="true" strokeWidth={2} />
      {collapsed ? (
        <span className="sr-only">{item.label}</span>
      ) : (
        <>
          <span className="jd-label flex-1">{item.label}</span>
          {lock && <Lock size={13} aria-hidden="true" />}
          {item.badge && <span className="jd-badge">{item.badge}</span>}
        </>
      )}
      {lock && <span className="sr-only">. Locked: {lock.reason}</span>}
    </Link>
  );
}

/** The setup step still to finish, with its progress, until it is complete. */
function SetupCard({
  setup,
  pathname,
  collapsed,
  onNavigate,
}: {
  setup: NonNullable<DashboardNav['setup']>;
  pathname: string;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const current = isCurrent(setup.href, pathname);
  const progress = `${setup.done} of ${setup.total} steps done`;
  return (
    <Link
      href={setup.href}
      aria-current={current ? 'page' : undefined}
      title={collapsed ? `${setup.label}: ${progress}` : undefined}
      onClick={onNavigate}
      className={`jd-link min-h-11 ${collapsed ? 'justify-center' : ''}`}
    >
      <ListChecks size={18} aria-hidden="true" />
      {collapsed ? (
        <span className="sr-only">{setup.label}, {progress}</span>
      ) : (
        <>
          <span className="jd-label flex-1">{setup.label}</span>
          <span className="jd-badge">
            {setup.done}/{setup.total}
            <span className="sr-only"> steps done</span>
          </span>
        </>
      )}
    </Link>
  );
}

/** Where the business check stands, when it has started and money is not open yet. */
const CHECK_WORDS: Record<string, string> = {
  KYB_SUBMITTED: 'Business check in review',
  KYB_PROVIDER_APPROVED: 'Business check in review',
  KYB_ADMIN_APPROVED: 'Approved, account not open yet',
  SUSPENDED: 'Paused by Splashz',
};

/** The business this workspace belongs to, and whether its business check has passed. */
function OrgCard({ session, kyb }: { session: CustomerSession; kyb?: { state: string; blocked: boolean } }) {
  const name = session.organization || 'Your business';
  const chip =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('') || 'S';
  const verified = !kyb || kyb.state === 'ACTIVE';
  return (
    <div className="jd-org">
      <span className="jd-org-chip" aria-hidden="true">{chip}</span>
      <span className="min-w-0">
        <b className="block truncate">{name}</b>
        <small>
          <span aria-hidden="true" className={`jd-dot ${verified ? '' : 'is-wait'}`} />
          {verified ? 'Verified business' : CHECK_WORDS[kyb.state] ?? 'Business check not passed yet'}
        </small>
      </span>
    </div>
  );
}

type ListProps = {
  view: DashboardNav;
  pathname: string;
  collapsed: boolean;
  locks: NavLocks | undefined;
  scope: LaunchScope | undefined;
  onNavigate?: () => void;
};

/** The groups, used by the rail and the phone drawer alike. */
function NavSections({ view, pathname, collapsed, locks, scope, onNavigate, idPrefix }: ListProps & { idPrefix: string }) {
  return (
    <>
      {view.sections.map((section, index) => (
        <div key={section.title ?? 'top'}>
          {section.title && !collapsed ? (
            <p id={`${idPrefix}-group-${index}`} className="jd-group">
              {section.title}
            </p>
          ) : section.title ? (
            <span aria-hidden="true" className="mx-auto mb-2 block h-px w-8 bg-white/15" />
          ) : null}
          <ul className="space-y-1" aria-labelledby={section.title && !collapsed ? `${idPrefix}-group-${index}` : undefined}>
            {section.items.map((item) => (
              <li key={item.href}>
                <NavLink item={item} pathname={pathname} collapsed={collapsed} locks={locks} scope={scope} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

/** Settings (with Account setup under it once setup is complete) and Support. */
function UtilityLinks({ view, pathname, collapsed, locks, scope, onNavigate }: ListProps) {
  return (
    <ul className="space-y-1">
      {view.utility.map((item) => (
        <li key={item.href}>
          <NavLink item={item} pathname={pathname} collapsed={collapsed} locks={locks} scope={scope} onNavigate={onNavigate} />
          {item.children?.length ? (
            <ul className="mt-0.5 space-y-0.5">
              {item.children.map((child) => (
                <li key={child.href}>
                  <NavLink item={child} pathname={pathname} collapsed={collapsed} locks={locks} scope={scope} nested onNavigate={onNavigate} />
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export default function DashboardShell({ children, session, kyb, locks, setup, sweepOn, launchScope, exchangeOpen, governanceAlerts, phoneHint = false }: DashboardShellProps) {
  const [collapsed,  setCollapsed]  = useState(false);
  const router   = useRouter();
  const pathname = usePathname();
  // The phone drawer is open on the page it was opened on. Navigating (a
  // link, back or forward) changes the path and so closes it, with no effect
  // that has to notice.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const mobileOpen = openOn === pathname;
  const setMobileOpen = (open: boolean) => setOpenOn(open ? pathname : null);
  const view = dashboardNav(setup);
  const network = networkChip();
  const drawerRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.replace('/login');
    router.refresh();
  }

  function closeDrawer() {
    setMobileOpen(false);
    toggleRef.current?.focus();
  }

  // The phone menu is a modal dialog: focus moves in, Escape closes it, the
  // page behind does not scroll, and focus returns to the menu button.
  // The drawer only exists below md (768px). Rotating a phone to landscape or
  // widening the window hides it with CSS, so it is closed here too, or the
  // body would stay locked under a desktop layout with nothing to close.
  useEffect(() => {
    if (!mobileOpen) return;
    const wide = window.matchMedia('(min-width: 768px)');
    // The menu button is md:hidden, so the drawer only opens below md.
    if (wide.matches) return;
    closeRef.current?.focus();
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpenOn(null);
        toggleRef.current?.focus();
      }
    }
    function onWide(event: MediaQueryListEvent) {
      if (event.matches) setOpenOn(null);
    }
    document.addEventListener('keydown', onKey);
    wide.addEventListener('change', onWide);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', onKey);
      wide.removeEventListener('change', onWide);
    };
  }, [mobileOpen]);

  /** Keep Tab inside the open drawer. */
  function trapFocus(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab' || !drawerRef.current) return;
    const focusable = drawerRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled])');
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const pageClosed = pageLock(pathname, locks, launchScope);

  return (
    <DeviceProvider phoneHint={phoneHint} modalOpen={mobileOpen}>
    <div className="fintech-dashboard-shell jd flex min-h-screen">
    <CustomerGuides locks={locks} scope={launchScope}>
      <a
        href="#dashboard-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-[var(--ink)] focus:shadow-lg"
      >
        Skip to content
      </a>

      {/* ── Desktop top header ───────────────────────────────── */}
      <DashboardHeader collapsed={collapsed} session={session} onLogout={logout} launchScope={launchScope} />

      {/* ── Desktop sidebar (Jade: 248px, grained teal) ───────── */}
      <aside
        className={`fintech-dashboard-sidebar jd-side hidden flex-col px-4 pb-4 pt-5 transition-all duration-300 md:flex fixed left-0 top-0 z-30 h-screen ${
          collapsed ? 'w-20' : 'w-[248px]'
        }`}
      >
        {/* Logo / collapse toggle */}
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className={`jd-brand mb-4 min-h-11 rounded-xl transition-colors hover:bg-white/10 ${collapsed ? 'mx-auto justify-center p-2' : 'px-2'}`}
          aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          aria-expanded={!collapsed}
          aria-controls="dashboard-rail"
        >
          <Image src="/jade/splash-logo-white.png" alt="" width={30} height={30} className="h-[30px] w-[30px] shrink-0" loading="eager" />
          {!collapsed && <span>Splashz</span>}
        </button>

        {!collapsed && <OrgCard session={session} kyb={kyb} />}

        <nav id="dashboard-rail" aria-label="Dashboard" className="mt-4 flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="flex-1 space-y-4">
            <NavSections view={view} pathname={pathname} collapsed={collapsed} locks={locks} scope={launchScope} idPrefix="rail" />
          </div>

          <div className="pt-3">
            {!collapsed && (
              <div className="jd-hold">
                <ShieldCheck size={16} aria-hidden="true" />
                <p>
                  <b>Splashz never holds your money.</b>{' '}
                  <span className="jd-hold-more">Your owners hold the keys to this wallet.</span>
                  {/* The configured network, never a claim: "Sui mainnet" with
                      the ok dot only on mainnet (lib/network-label.ts). */}
                  <span className="jd-net">
                    <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${network.live ? 'bg-[var(--ok)]' : 'bg-white/60'}`} />
                    {network.label}
                  </span>
                </p>
              </div>
            )}

            {view.setup ? <SetupCard setup={view.setup} pathname={pathname} collapsed={collapsed} /> : null}

            <UtilityLinks view={view} pathname={pathname} collapsed={collapsed} locks={locks} scope={launchScope} />
          </div>
        </nav>
        {/* Log out lives in the account menu of the top bar on desktop (and
            at the foot of the phone drawer). */}
      </aside>

      {/* ── Mobile top header ─────────────────────────────────── */}
      <header className="jd-side fixed left-0 right-0 top-0 z-40 flex h-[60px] items-center justify-between px-4 md:hidden">
        <Link href="/dashboard" className="jd-brand min-h-11 rounded-lg">
          <Image src="/jade/splash-logo-white.png" alt="" width={28} height={28} className="h-7 w-7" loading="eager" />
          <span>
            Splashz
            <span className="sr-only">, Home</span>
          </span>
        </Link>
        <div className="flex items-center gap-1">
          <GuideButton where="phone" />
          <SecurityButton where="phone" />
          <button
            ref={toggleRef}
            type="button"
            onClick={() => setMobileOpen(true)}
            className="grid h-11 w-11 place-items-center rounded-lg text-white hover:bg-white/10"
            aria-label="Open navigation"
            aria-expanded={mobileOpen}
            aria-controls="dashboard-drawer"
            aria-haspopup="dialog"
          >
            <Menu size={24} aria-hidden="true" />
          </button>
        </div>
      </header>
      <SecurityPanel />

      {/* ── Phone drawer ──────────────────────────────────────── */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className="absolute inset-0 bg-[var(--jd-ink)]/55 backdrop-blur-[2px]"
            onClick={closeDrawer}
          />
          <div
            id="dashboard-drawer"
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            onKeyDown={trapFocus}
            className="fintech-dashboard-sidebar jd-side absolute inset-y-0 left-0 flex w-[min(20rem,86vw)] flex-col shadow-2xl"
          >
            <div className="flex h-[60px] shrink-0 items-center justify-between px-4">
              <span className="jd-brand">
                <Image src="/jade/splash-logo-white.png" alt="" width={26} height={26} className="h-[26px] w-[26px]" />
                Splashz
              </span>
              <button
                ref={closeRef}
                type="button"
                onClick={closeDrawer}
                className="grid h-11 w-11 place-items-center rounded-lg text-white hover:bg-white/10"
                aria-label="Close navigation"
              >
                <X size={24} aria-hidden="true" />
              </button>
            </div>
            <nav aria-label="Dashboard" className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4">
              <OrgCard session={session} kyb={kyb} />
              <div className="mt-4 space-y-4">
                <NavSections view={view} pathname={pathname} collapsed={false} locks={locks} scope={launchScope} onNavigate={() => setMobileOpen(false)} idPrefix="drawer" />
              </div>
              <div className="mt-5">
                {view.setup ? <SetupCard setup={view.setup} pathname={pathname} collapsed={false} onNavigate={() => setMobileOpen(false)} /> : null}
                <UtilityLinks view={view} pathname={pathname} collapsed={false} locks={locks} scope={launchScope} onNavigate={() => setMobileOpen(false)} />
              </div>
              <button
                type="button"
                onClick={() => { setMobileOpen(false); logout(); }}
                className="jd-link mt-3 min-h-11 w-full border-t border-white/10"
              >
                <LogOut size={18} aria-hidden="true" />
                <span className="font-medium">Log out</span>
              </button>
            </nav>
          </div>
        </div>
      )}

      {/* ── Main content ──────────────────────────────────────── */}
      {/* Mobile top pad = 60 px (mobile header); desktop = 76 px (desktop header + gap) */}
      <main
        inert={mobileOpen}
        id="dashboard-content"
        tabIndex={-1}
        className={`fintech-dashboard-main relative z-0 min-w-0 flex-1 overflow-x-hidden outline-none transition-all duration-300 p-4 pt-[76px] pb-[calc(env(safe-area-inset-bottom)+5rem)] md:px-8 md:pb-10 md:pt-[96px] ${
          collapsed ? 'md:ml-20' : 'md:ml-[248px]'
        }`}
      >
        {/* Above the KYB banner and above any page lock: it asks every owner
            to act before a date, whatever else the workspace is waiting on. */}
        <GovernanceAlertBanner alerts={governanceAlerts ?? []} />
        {/* An invitation sent to this signed-in person's verified email: accept, or decline. */}
        <InvitationBanner />
        {kyb?.blocked ? (
          <div role="status" className="jd-banner">
            <span className="jd-banner-icon" aria-hidden="true">
              <ShieldAlert size={18} strokeWidth={2.2} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="jd-banner-title">You cannot send money yet</p>
              <p className="jd-banner-body">{kyb.reason}</p>
            </div>
            {kyb.state === 'KYB_ADMIN_APPROVED' ? (
              <Link href="/dashboard/wallet" className="jd-btn jd-btn-dark">Open Wallet</Link>
            ) : (
              <Link href="/settings/kyb" className="jd-btn jd-btn-dark">Verification</Link>
            )}
          </div>
        ) : null}
        {pageClosed ? (
          <section className="dash-surface mx-auto mt-10 max-w-lg p-8 text-center">
            <Lock aria-hidden="true" className="mx-auto h-8 w-8 text-[var(--slate)]" />
            <h2 className="mt-4 text-lg font-bold text-[var(--ink)]">Not open yet</h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--slate)]">{pageClosed.reason}</p>
            <Link
              href={pageClosed.href}
              className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[var(--ink)] px-5 text-sm font-semibold text-white transition hover:bg-[var(--slate)]"
            >
              {pageClosed.action}
            </Link>
          </section>
        ) : (
          // The same custodyOn the layout resolves, for pages that cannot
          // import the server gate (StepDelivery's fund-holding tiers), and
          // the sweep switch the transfer routes also enforce.
          <SweepSwitchContext value={sweepOn ?? false}>
            <CustodyPhaseContext value={locks?.custodyOn ?? false}>
              <LaunchScopeContext value={launchScope ?? 'full'}><ExchangeOpenContext value={exchangeOpen ?? true}>{children}</ExchangeOpenContext></LaunchScopeContext>
            </CustodyPhaseContext>
          </SweepSwitchContext>
        )}
      </main>

      {/* ── Phone bottom bar (v2 brief 5.10) ───────────────────── */}
      <OnPhone>
        <div inert={mobileOpen} className="md:hidden">
          <PhoneTabBar />
        </div>
      </OnPhone>

      {/* ── Floating AI Copilot widget ────────────────────────── */}
      {/* Outside the phone drawer, so inert and hidden while it is open: it
          used to sit above the scrim, clickable beside Log out. On a phone
          Zeke is a tab, and the widget would cover the little content there is. */}
      <OffPhone>
        <div inert={mobileOpen} className={mobileOpen ? 'hidden' : undefined}>
          <FloatingCopilot />
        </div>
      </OffPhone>
    </CustomerGuides>
    </div>
    </DeviceProvider>
  );
}
