import { NextResponse } from 'next/server';

import { companyCheckView, saveCompanyDraft, submitCompanyCheck } from '@/lib/server/company-check';
import { checkFailure, companyOwnerRoute, guarded } from '@/lib/server/company-check-route';
import { readJsonBody } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { NO_STORE } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

/** The business's own company check. Owners only; the business comes from the session. */
export async function GET(request: Request) {
  const { route, response } = await companyOwnerRoute(request);
  if (response) return response;
  // Sumsub is offered only when both of its settings are there.
  const sumsub = Boolean(process.env.SUMSUB_APP_TOKEN && process.env.SUMSUB_SECRET_KEY);
  return guarded(async () => NextResponse.json({ ...(await companyCheckView(route.deps, route.orgId)), sumsub }, { headers: NO_STORE }));
}

/** Save a draft: { form } */
export async function PUT(request: Request) {
  const { route, response } = await companyOwnerRoute(request, RATE_LIMITS.companyCheckUser);
  if (response) return response;
  return guarded(async () => {
    const body = await readJsonBody(request);
    const result = await saveCompanyDraft(route.deps, { orgId: route.orgId, form: body.form });
    return result.ok ? NextResponse.json({ ok: true }, { headers: NO_STORE }) : checkFailure(result);
  });
}

/** Send it to Splashz: { form } */
export async function POST(request: Request) {
  const { route, response } = await companyOwnerRoute(request, RATE_LIMITS.companyCheckUser);
  if (response) return response;
  return guarded(async () => {
    const body = await readJsonBody(request);
    const result = await submitCompanyCheck(route.deps, { orgId: route.orgId, userId: route.userId, email: route.email, form: body.form });
    return result.ok ? NextResponse.json({ ok: true }, { headers: NO_STORE }) : checkFailure(result);
  });
}
