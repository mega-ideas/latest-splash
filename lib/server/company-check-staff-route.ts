/** The front of the company check's staff routes: a signed-in staff member. */
import 'server-only';

import { NextResponse } from 'next/server';

import { getAdminSession } from './admin-auth';
import type { CheckDeps, Staff } from './company-check';
import { liveCompanyCheck } from './company-check-deps';

export async function companyStaffRoute(): Promise<{ route: { deps: CheckDeps; staff: Staff }; response: null } | { route: null; response: Response }> {
  const stop = (error: string, status: number) => ({ route: null, response: NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } }) });
  const session = await getAdminSession();
  if (!session) return stop('Staff authentication required', 401);
  // Identity documents and a risk decision: compliance and operations only.
  if (session.role === 'support') return stop('Your staff role cannot open company checks.', 403);
  const deps = await liveCompanyCheck();
  if (!deps) return stop('The database is not configured', 503);
  return { route: { deps, staff: { id: session.id, email: session.email, name: session.name, shared: session.shared } }, response: null };
}
