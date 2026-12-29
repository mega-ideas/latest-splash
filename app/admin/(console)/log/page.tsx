import StaffLog from '@/components/admin/StaffLog';
import { getAdminSession } from '@/lib/server/admin-auth';
import { partAsked, readStaffLog, staffLogPeople } from '@/lib/server/staff-log';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';

export const dynamic = 'force-dynamic';

/** Who changed what in the staff console. Every staff member reads all of it. */
export default async function StaffLogPage({ searchParams }: { searchParams: Promise<{ part?: string | string[] }> }) {
  const [session, { part }] = await Promise.all([getAdminSession(), searchParams]);
  const start = partAsked(typeof part === 'string' ? part : null);
  const now = new Date().getTime();
  if (!session || !process.env.DATABASE_URL) return <StaffLog first={null} people={[]} start={null} shared={false} now={now} />;
  const { getDb } = await import('@/lib/db/client');
  const db = getDb() as unknown as DrizzleDb;
  const [first, people] = await Promise.all([readStaffLog(db, { part: start }), staffLogPeople(db)]);
  return <StaffLog key={start ?? 'all'} first={first} people={people} start={start} shared={session.shared} now={now} />;
}
