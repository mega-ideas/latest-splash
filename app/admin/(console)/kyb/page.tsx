import AdminCompanyChecks from '@/components/admin/AdminCompanyChecks';
import AdminKybConsole from '@/components/admin/AdminKybConsole';
import AdminVerifyAccounts from '@/components/admin/AdminVerifyAccounts';
import { ownKybOn } from '@/lib/compliance/own-kyb';
import { listKybCasesForStaff } from '@/lib/server/kyb';

export const dynamic = 'force-dynamic';

export default async function AdminKybPage() {
  const providerCases = await listKybCasesForStaff();
  return (
    <>
      <AdminCompanyChecks />
      <AdminVerifyAccounts />
      {/* The identity provider's queue: shown when it has a case, or when it is the only check there is. */}
      {providerCases.length > 0 || !ownKybOn() ? <AdminKybConsole initialCases={providerCases} /> : null}
    </>
  );
}
