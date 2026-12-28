import { NextResponse } from 'next/server';

import { removeCompanyDocument } from '@/lib/server/company-check';
import { checkFailure, companyOwnerRoute, guarded } from '@/lib/server/company-check-route';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { NO_STORE } from '@/lib/server/wallet-route';

export const dynamic = 'force-dynamic';

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { route, response } = await companyOwnerRoute(request, RATE_LIMITS.companyCheckUser);
  if (response) return response;
  const { id } = await params;
  return guarded(async () => {
    const result = await removeCompanyDocument(route.deps, { orgId: route.orgId, documentId: id });
    return result.ok ? NextResponse.json({ ok: true }, { headers: NO_STORE }) : checkFailure(result);
  });
}
