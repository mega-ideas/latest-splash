'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, ClipboardCheck, Database, Gauge, HandCoins, Headphones, Inbox, KeyRound, LayoutDashboard, ListChecks, LockKeyholeOpen, Settings2, ShieldQuestionMark, UserRoundCheck, UsersRound } from 'lucide-react';

import { adminConsolePath } from '@/lib/admin-routing';

/**
 * The console's sections, grouped by the question staff come with (Sky, 29 Dec 2026: an account problem belongs under account). The two
 * every day starts with have no title: what waits, and what customers wrote.
 */
const navGroups = [
  {
    title: null,
    items: [
      { label: 'Overview', href: '/admin', icon: LayoutDashboard },
      { label: 'Support', href: '/admin/support', icon: Headphones },
    ],
  },
  {
    title: 'New customers',
    items: [
      { label: 'KYB Review', href: '/admin/kyb', icon: ClipboardCheck },
      { label: 'Access requests', href: '/admin/access-requests', icon: Inbox },
    ],
  },
  {
    title: 'Account problems',
    items: [
      { label: 'Lost codes', href: '/admin/lost-codes', icon: ShieldQuestionMark },
      { label: 'Lost keys', href: '/admin/lost-keys', icon: LockKeyholeOpen },
      { label: 'Profile requests', href: '/admin/profile-requests', icon: UserRoundCheck },
      { label: 'Workspace access', href: '/admin/memberships', icon: KeyRound },
    ],
  },
  {
    title: 'Money',
    items: [
      { label: 'Transactions', href: '/admin/transactions', icon: Activity },
      { label: 'Held money', href: '/admin/deposits', icon: HandCoins },
      { label: 'Limit requests', href: '/admin/limits', icon: Gauge },
      { label: 'Audit batches', href: '/admin/audit-batches', icon: Database },
    ],
  },
  {
    title: 'Splashz',
    items: [
      { label: 'Go-live', href: '/admin/go-live', icon: ListChecks },
      { label: 'Contract config', href: '/admin/contracts', icon: Settings2 },
      { label: 'Staff', href: '/admin/staff', icon: UsersRound },
    ],
  },
];

/** What the menu calls a page. The log has no line of its own there: the strip above every page opens it. */
export const staffPageName = (page: string): string => (page === '/admin/log' ? 'Staff log' : navGroups.flatMap((g) => g.items).find((i) => i.href === page)?.label ?? 'Overview');

/** Where a section lives on this host: under /admin locally, at the root of the admin host. */
const pathOf = (href: string, hostname: string | null) => adminConsolePath(href.replace('/admin', '') || '/', hostname);

/** The section's path as the address bar has it, on either host. */
const isHere = (href: string, pathname: string) => {
  const section = href.replace('/admin', '');
  const here = pathname.replace(/^\/admin(?=\/|$)/, '').replace(/\/$/, '');
  return section ? here === section || here.startsWith(`${section}/`) : here === '';
};

const groupId = (title: string) => `staff-nav-${title.toLowerCase().replace(/\W+/g, '-')}`;

/** The desktop rail. */
export function AdminRailNav({ hostname }: { hostname: string | null }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Staff console" className="mt-5 flex-1 space-y-4">
      {navGroups.map((group) => (
        <div key={group.title ?? 'top'}>
          {group.title ? <p id={groupId(group.title)} className="jd-group">{group.title}</p> : null}
          <ul className="space-y-0.5" aria-labelledby={group.title ? groupId(group.title) : undefined}>
            {group.items.map(({ label, href, icon: Icon }) => (
              <li key={href}>
                <Link href={pathOf(href, hostname)} aria-current={isHere(href, pathname) ? 'page' : undefined} className="jd-link min-h-11">
                  <Icon size={18} aria-hidden="true" />
                  <span className="jd-label">{label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Phone and tablet: one row that scrolls inside itself, opened on the section you are in, with the same groups as the rail. */
export function AdminPhoneNav({ hostname }: { hostname: string | null }) {
  const pathname = usePathname();
  const row = useRef<HTMLElement>(null);

  useEffect(() => {
    const nav = row.current;
    const here = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && here) nav.scrollLeft = here.offsetLeft - (nav.clientWidth - here.clientWidth) / 2;
  }, [pathname]);

  return (
    <nav ref={row} aria-label="Staff console" className="relative flex gap-1.5 overflow-x-auto px-4 pb-3 pt-1 [scrollbar-width:none]">
      {navGroups.map((group) => (
        <div key={group.title ?? 'top'} role="group" aria-label={group.title ?? 'Every day'} className="ja-phone-group">
          <span className="ja-phone-group-name" aria-hidden="true">{group.title ?? 'Every day'}</span>
          {group.items.map(({ label, href, icon: Icon }) => (
            <Link key={href} href={pathOf(href, hostname)} aria-current={isHere(href, pathname) ? 'page' : undefined} className="jd-link min-h-11 shrink-0">
              <Icon size={16} aria-hidden="true" />
              <span className="whitespace-nowrap">{label}</span>
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}
