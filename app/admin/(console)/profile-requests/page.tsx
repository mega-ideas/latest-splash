import AdminProfileRequests from '@/components/admin/AdminProfileRequests';
import { listProfileRequestsForStaff } from '@/lib/server/customer-profile';

export const dynamic = 'force-dynamic';

export default async function AdminProfileRequestsPage() {
  return <AdminProfileRequests initialRequests={await listProfileRequestsForStaff()} />;
}
