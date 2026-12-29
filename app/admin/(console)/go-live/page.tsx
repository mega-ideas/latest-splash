import { headers } from 'next/headers';

import GoLiveView from '@/components/admin/GoLiveView';
import { adminConsolePath } from '@/lib/admin-routing';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';
import { goLiveList } from '@/lib/server/go-live-list';
import { runHealthChecks } from '@/lib/server/health-checks';
import { staffSetUp } from '@/lib/server/staff-accounts';

export const dynamic = 'force-dynamic';

/**
 * Go-live: the checks `npm run doctor` prints, run on this server, for staff
 * who have no terminal on it. Same module as doctor and GET /api/health
 * (lib/server/health-checks.ts), so the three cannot disagree. Staff-only by
 * the console layout. Nothing here sends a message or moves money: Twilio is
 * an account lookup, screening a probe of the zero address, prices are reads.
 * Above them, in plain words, everything that is left before real money (lib/admin/go-live-items.ts).
 */
async function staffReady(): Promise<boolean> {
  try {
    const { getDb } = await import('@/lib/db/client');
    return await staffSetUp(getDb() as unknown as DrizzleDb);
  } catch {
    return false; // The database check on the page says why.
  }
}

export default async function GoLivePage() {
  const [report, headerStore, staff] = await Promise.all([runHealthChecks(), headers(), staffReady()]);
  const host = headerStore.get('host');
  return <GoLiveView report={report} list={goLiveList({ env: process.env, checks: report.checks, staffReady: staff }, host)} rerunHref={adminConsolePath('/go-live', host)} />;
}
