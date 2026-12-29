import '@/styles/jade-dashboard.css';
import '@/styles/jade-admin.css';

import Image from 'next/image';
import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

import AdminLogoutButton from '@/components/admin/AdminLogoutButton';
import { AdminPhoneNav, AdminRailNav } from '@/components/admin/AdminNav';
import { StaffHereBar, StaffHereProvider } from '@/components/admin/StaffHere';
import StaffGuides from '@/components/guide/StaffGuides';
import { adminConsolePath } from '@/lib/admin-routing';
import { getAdminSession, type AdminSession } from '@/lib/server/admin-auth';
import { peopleHere } from '@/lib/server/staff-log';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

const ROLE_WORDS: Record<string, string> = { compliance: 'Compliance', operations: 'Operations', support: 'Support' };

/** Who has the console open now. The strip asks again by itself, so a page never waits or fails for it. */
async function peopleNow(session: AdminSession) {
  if (!process.env.DATABASE_URL) return [];
  try {
    const { getDb } = await import('@/lib/db/client');
    return await peopleHere(getDb() as unknown as DrizzleDb, session);
  } catch {
    return [];
  }
}

/** The staff console in the Jade frame the customer dashboard uses (styles/jade-dashboard.css, styles/jade-admin.css). */
export default async function AdminConsoleLayout({ children }: { children: ReactNode }) {
  const session = await getAdminSession();
  const headerStore = await headers();
  const hostname = headerStore.get('host');

  if (!session) {
    redirect(adminConsolePath('/login', hostname));
  }

  return (
    <div className="fintech-admin-shell jd min-h-screen">
    <StaffGuides hostname={hostname}>
    <StaffHereProvider hostname={hostname} first={await peopleNow(session)} now={new Date().getTime()}>
      <a
        href="#staff-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-[var(--jd-ink)]"
      >
        Skip to content
      </a>

      <aside className="fintech-admin-sidebar jd-side fixed left-0 top-0 z-30 hidden h-screen w-[248px] flex-col overflow-y-auto px-4 pb-4 pt-5 lg:flex">
        <Link href={adminConsolePath('/', hostname)} className="jd-brand min-h-11 shrink-0 rounded-xl px-2">
          <Image src="/jade/splash-logo-white.png" alt="" width={30} height={30} className="h-[30px] w-[30px] shrink-0" loading="eager" />
          <span>Splashz <span className="ja-staff">Staff</span></span>
        </Link>

        <AdminRailNav hostname={hostname} />

        <div className="ja-person mt-4 shrink-0">
          <span className="jd-org-chip" aria-hidden="true">{session.name.trim().charAt(0).toUpperCase() || 'S'}</span>
          <span className="min-w-0">
            <b className="block truncate">{session.name}</b>
            <small className="block truncate" title={session.email}>{session.email}</small>
            <small>{ROLE_WORDS[session.role] ?? session.role}</small>
          </span>
        </div>
        <AdminLogoutButton />
      </aside>

      {/* Phone and tablet: the brand and Log out on one row, the sections in a
          row of their own that scrolls inside itself. All the links beside the
          logo were wider than a 390px screen and pushed the page sideways. */}
      <header className="jd-side sticky top-0 z-30 lg:hidden">
        <div className="flex items-center justify-between gap-3 px-4 pt-2">
          <Link href={adminConsolePath('/', hostname)} className="jd-brand min-h-11">
            <Image src="/jade/splash-logo-white.png" alt="" width={28} height={28} className="h-7 w-7" loading="eager" />
            <span>Splashz <span className="ja-staff">Staff</span></span>
          </Link>
          <AdminLogoutButton />
        </div>
        <AdminPhoneNav hostname={hostname} />
      </header>

      <main id="staff-content" className="fintech-admin-main min-h-screen p-4 pt-6 lg:ml-[248px] lg:p-8">
        <StaffHereBar />
        {children}
      </main>
    </StaffHereProvider>
    </StaffGuides>
    </div>
  );
}
