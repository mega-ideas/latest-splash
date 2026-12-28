import AdminHeldDeposits from '@/components/admin/AdminHeldDeposits';
import { getAdminSession } from '@/lib/server/admin-auth';
import { canReviewDeposits, listHeldDepositsForStaff } from '@/lib/server/deposit-review';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

/**
 * Money that arrived for a business and waits for a person. Compliance and
 * operations staff decide it; support does not see it. Cross-tenant, through
 * the *ForStaff service function.
 */
export default async function AdminHeldDepositsPage() {
  const session = await getAdminSession();
  const empty = { open: [], refused: [], blocked: [], decided: [] };
  if (!session || !canReviewDeposits(session.role)) return <AdminHeldDeposits initial={empty} allowed={false} problem={null} />;
  if (!process.env.DATABASE_URL) return <AdminHeldDeposits initial={empty} allowed problem="No database is connected here, so there is no held money to show." />;
  const { getDb } = await import('@/lib/db/client');
  const result = await listHeldDepositsForStaff(getDb() as unknown as DrizzleDb, { email: session.email, role: session.role });
  if (!result.ok) return <AdminHeldDeposits initial={empty} allowed problem={result.error} />;
  return <AdminHeldDeposits initial={{ open: result.open, refused: result.refused, blocked: result.blocked, decided: result.decided }} allowed problem={null} />;
}
