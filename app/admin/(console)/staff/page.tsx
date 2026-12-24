import AdminStaff from '@/components/admin/AdminStaff';
import { getAdminSession } from '@/lib/server/admin-auth';
import { staffPage } from '@/lib/server/staff-accounts';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

/** Who can sign in to the staff console. Every staff member sees it, so a login nobody expected gets noticed. */
export default async function AdminStaffPage() {
  const session = await getAdminSession();
  if (!session || !process.env.DATABASE_URL) return <AdminStaff initial={null} />;
  const { getDb } = await import('@/lib/db/client');
  return <AdminStaff initial={await staffPage(getDb() as unknown as DrizzleDb, session)} />;
}
