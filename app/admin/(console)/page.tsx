import type { ReactNode } from 'react';
import Link from 'next/link';
import { headers } from 'next/headers';
import { ArrowRight } from 'lucide-react';

import AdminPageHead, { AdminFigures } from '@/components/admin/AdminPageHead';
import { adminConsolePath } from '@/lib/admin-routing';
import { faucetUrl, suiVisionAccountUrl } from '@/lib/explorer';
import { listCompanyChecks } from '@/lib/server/company-check';
import { liveCompanyCheck } from '@/lib/server/company-check-deps';
import { listKybCasesForStaff } from '@/lib/server/kyb';
import { listSupportTicketsForStaff } from '@/lib/server/support';
import { getOperatorWalletInfo } from '@/lib/server/sui-settlement';

export const dynamic = 'force-dynamic';

export default async function AdminOverviewPage() {
  const headerStore = await headers();
  const hostname = headerStore.get('host');
  const kybCases = await listKybCasesForStaff();
  const check = await liveCompanyCheck();
  const companyCases = check ? (await listCompanyChecks(check.db)).filter((item) => item.status === 'submitted') : [];
  const tickets = await listSupportTicketsForStaff();
  const wallet = await getOperatorWalletInfo().catch(() => null);
  // Our own company check first, then the identity provider's queue.
  const pendingKyb = [
    ...companyCases.map((item) => ({ id: item.id, name: item.companyName, detail: item.country, state: 'Sent, waiting for you' })),
    ...kybCases
      .filter((item) => item.state === 'SUBMITTED' || item.state === 'IN_REVIEW' || item.state === 'NEEDS_INFORMATION')
      .map((item) => ({ id: item.id, name: item.businessName, detail: item.registrationNumber, state: words(item.state) })),
  ];
  const openTickets = tickets.filter((ticket) => ticket.status === 'OPEN' || ticket.status === 'IN_REVIEW');
  const complaints = tickets.filter((ticket) => ticket.type === 'complaint' && ticket.status !== 'CLOSED');

  return (
    <div className="space-y-6">
      <AdminPageHead
        title="Overview"
        aside={<AdminFigures items={[{ label: 'Companies waiting', value: pendingKyb.length }, { label: 'Open tickets', value: openTickets.length }, { label: 'Complaints', value: complaints.length }]} />}
      >
        What is waiting for a person right now.
      </AdminPageHead>

      <section className="grid items-start gap-6 lg:grid-cols-2">
        <Queue title="Businesses to check" href={adminConsolePath('/kyb', hostname)} link="Open KYB review" count={pendingKyb.length} empty="No business is waiting for its check.">
          {pendingKyb.slice(0, 5).map((item) => (
            <Waiting key={item.id} name={item.name} detail={item.detail} state={item.state} />
          ))}
        </Queue>
        <Queue title="Customer messages" href={adminConsolePath('/support', hostname)} link="Open support" count={openTickets.length} empty="No customer is waiting for a reply.">
          {openTickets.slice(0, 5).map((ticket) => (
            <Waiting key={ticket.id} name={ticket.subject} detail={words(ticket.type)} state={words(ticket.priority)} />
          ))}
        </Queue>
      </section>

      {wallet ? <OperatorWallet wallet={wallet} /> : null}
    </div>
  );
}

/** A stored word as a person would write it: NEEDS_INFORMATION, feature_request. */
function words(value: string) {
  const text = value.replaceAll('_', ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Queue({ title, href, link, count, empty, children }: { title: string; href: string; link: string; count: number; empty: string; children: ReactNode }) {
  return (
    <div className="dash-surface overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-3 pt-4">
        <h2 className="text-[19px] font-black tracking-tight text-[var(--jd-ink)]">{title}</h2>
        <Link href={href} className="inline-flex min-h-11 items-center gap-1.5 text-[15px] font-bold text-[var(--jd-teal)] underline-offset-4 hover:underline">
          {link} <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
      {count === 0 ? <p className="border-t border-[var(--jd-line)] px-5 py-6 text-[15px] text-[var(--jd-sub)]">{empty}</p> : <ul className="divide-y divide-[var(--jd-line)] border-t border-[var(--jd-line)]">{children}</ul>}
    </div>
  );
}

function Waiting({ name, detail, state }: { name: string; detail: string; state: string }) {
  return (
    <li className="flex items-center justify-between gap-4 px-5 py-3">
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-bold text-[var(--jd-ink)]">{name}</span>
        <span className="block truncate text-[14px] text-[var(--jd-sub)]">{detail}</span>
      </span>
      <span className="jd-pill jd-pill-wait shrink-0">{state}</span>
    </li>
  );
}

function OperatorWallet({ wallet }: { wallet: NonNullable<Awaited<ReturnType<typeof getOperatorWalletInfo>>> }) {
  const mist = BigInt(wallet.totalMist);
  const [pill, level] = mist < 100_000_000n ? ['jd-pill-bad', 'Nearly empty'] : mist < 1_000_000_000n ? ['jd-pill-wait', 'Running low'] : ['jd-pill-ok', 'Enough for now'];
  const faucet = faucetUrl(wallet.address);
  return (
    <section aria-labelledby="operator-wallet" className="dash-surface flex flex-wrap items-center justify-between gap-x-8 gap-y-4 p-5">
      <div className="min-w-0 flex-1 basis-80">
        <h2 id="operator-wallet" className="flex flex-wrap items-center gap-3 text-[19px] font-black tracking-tight text-[var(--jd-ink)]">
          Operator wallet <span className={`jd-pill ${pill}`}>{level}</span>
        </h2>
        <p className="mt-1 text-[15px] text-[var(--jd-sub)]">The server pays Sui network fees and funds settlements from this address.</p>
        <p className="mt-2 break-all font-mono text-[13px] text-[var(--jd-text)]">{wallet.address}</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <p className="dash-num text-[26px] font-black tracking-tight text-[var(--jd-ink)]">{wallet.totalSui} SUI</p>
        <a href={suiVisionAccountUrl(wallet.address)} target="_blank" rel="noopener noreferrer" className="dash-btn dash-btn-ghost ja-btn-sm">View on SuiVision</a>
        {faucet ? <a href={faucet} target="_blank" rel="noopener noreferrer" className="dash-btn ja-btn-sm">Get test SUI</a> : null}
      </div>
    </section>
  );
}
