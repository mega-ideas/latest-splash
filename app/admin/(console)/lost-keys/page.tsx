import AdminLostKeys from '@/components/admin/AdminLostKeys';
import { getAdminSession } from '@/lib/server/admin-auth';
import { canCheckLostKeys, listLostKeysForStaff } from '@/lib/server/lost-key';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

/**
 * Owners who lost the key they sign with. Compliance and operations staff make
 * sure who is asking; support does not see it. Cross-tenant, through the
 * *ForStaff service function.
 */
export default async function AdminLostKeysPage() {
  const session = await getAdminSession();
  const empty = { open: [], closed: [] };
  if (!session || !canCheckLostKeys(session.role)) return <AdminLostKeys initial={empty} allowed={false} problem={null} />;
  if (!process.env.DATABASE_URL) return <AdminLostKeys initial={empty} allowed problem="No database is connected here, so there are no requests to show." />;
  const { getDb } = await import('@/lib/db/client');
  const result = await listLostKeysForStaff(getDb() as unknown as DrizzleDb, { email: session.email, role: session.role });
  if (!result.ok) return <AdminLostKeys initial={empty} allowed problem={result.error} />;
  return <AdminLostKeys initial={{ open: result.open, closed: result.closed }} allowed problem={null} />;
}
