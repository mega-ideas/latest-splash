import { NextResponse } from 'next/server';

import { setBusinessPaused } from '@/lib/server/company-check';
import { checkFailure, guarded } from '@/lib/server/company-check-route';
import { companyStaffRoute } from '@/lib/server/company-check-staff-route';
import { readJsonBody } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

/** { orgId, paused: boolean, reason } */
export async function POST(request: Request) {
  const { route, response } = await companyStaffRoute();
  if (response) return response;
  return guarded(async () => {
    const body = await readJsonBody(request);
    if (typeof body.paused !== 'boolean' || typeof body.orgId !== 'string') return NextResponse.json({ error: 'Say which business, and pause or unpause.' }, { status: 400 });
    const result = await setBusinessPaused(route.deps, route.staff, { orgId: body.orgId, paused: body.paused, reason: typeof body.reason === 'string' ? body.reason : '' });
    return result.ok ? NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } }) : checkFailure(result);
  });
}
