import AdminLostCodes from '@/components/admin/AdminLostCodes';
import { getAdminSession } from '@/lib/server/admin-auth';
import { canCheckLostCodes, listCodeResetsForStaff } from '@/lib/server/code-resets';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

/**
 * People who cannot answer the code at sign-in any more. Compliance and
 * operations staff make sure who is asking; support does not see it.
 * Cross-tenant, through the *ForStaff service function.
 */
export default async function AdminLostCodesPage() {
  const session = await getAdminSession();
  const empty = { open: [], closed: [] };
  if (!session || !canCheckLostCodes(session.role)) return <AdminLostCodes initial={empty} allowed={false} problem={null} />;
  if (!process.env.DATABASE_URL) return <AdminLostCodes initial={empty} allowed problem="No database is connected here, so there are no requests to show." />;
  const { getDb } = await import('@/lib/db/client');
  const result = await listCodeResetsForStaff(getDb() as unknown as DrizzleDb, { email: session.email, role: session.role });
  if (!result.ok) return <AdminLostCodes initial={empty} allowed problem={result.error} />;
  return <AdminLostCodes initial={{ open: result.open, closed: result.closed }} allowed problem={null} />;
}
