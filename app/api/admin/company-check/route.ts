import { NextResponse } from 'next/server';

import { listCompanyChecks, listPausable } from '@/lib/server/company-check';
import { guarded } from '@/lib/server/company-check-route';
import { companyStaffRoute } from '@/lib/server/company-check-staff-route';

export const dynamic = 'force-dynamic';

/** Cases sent to Splashz, and the businesses that can be paused or unpaused. */
export async function GET() {
  const { route, response } = await companyStaffRoute();
  if (response) return response;
  return guarded(async () =>
    NextResponse.json({ cases: await listCompanyChecks(route.deps.db), businesses: await listPausable(route.deps.db) }, { headers: { 'Cache-Control': 'no-store' } }),
  );
}
