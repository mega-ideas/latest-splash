import { NextResponse } from 'next/server';

import { approveOrgKybOnChain, riskScoreForTier } from '@/lib/compliance/org-kyb';
import { decideCompanyCheck, readCompanyCheck, type Decision } from '@/lib/server/company-check';
import { checkFailure, guarded } from '@/lib/server/company-check-route';
import { companyStaffRoute } from '@/lib/server/company-check-staff-route';
import { readJsonBody } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const DECISIONS: readonly string[] = ['approve', 'reject', 'more'];

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { route, response } = await companyStaffRoute();
  if (response) return response;
  const { id } = await params;
  return guarded(async () => {
    const found = await readCompanyCheck(route.deps, id);
    return found ? NextResponse.json({ case: found }, { headers: NO_STORE }) : NextResponse.json({ error: 'That case is not there.' }, { status: 404, headers: NO_STORE });
  });
}

/** { decision: 'approve' | 'reject' | 'more', reason? } */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { route, response } = await companyStaffRoute();
  if (response) return response;
  const { id } = await params;
  return guarded(async () => {
    const body = await readJsonBody(request);
    const decision = String(body.decision ?? '');
    if (!DECISIONS.includes(decision)) return NextResponse.json({ error: 'Choose approve, reject or ask for more.' }, { status: 400, headers: NO_STORE });
    const result = await decideCompanyCheck(route.deps, route.staff, { checkId: id, decision: decision as Decision, reason: typeof body.reason === 'string' ? body.reason : '' });
    if (!result.ok) return checkFailure(result);
    // A business that already opened its account is verified on Sui now. One that
    // has not opens it next, and that step activates it (business-account-opening.ts).
    if (decision === 'approve' && result.accountId) {
      try {
        await approveOrgKybOnChain({ orgId: result.orgId, riskScore: riskScoreForTier(null) });
      } catch (error) {
        console.error('[company-check] approved, and the account could not be verified yet', { orgId: result.orgId, reason: error instanceof Error ? error.name : 'unknown' });
        return NextResponse.json({ ok: true, warning: 'Approved. The account could not be verified yet, so money cannot move until the owner tries again from Setup.' }, { headers: NO_STORE });
      }
    }
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  });
}
