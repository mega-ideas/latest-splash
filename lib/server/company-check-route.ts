/**
 * The front of the company check's customer routes: a signed-in OWNER of the
 * business named by the SESSION. The case holds directors' ID numbers, so
 * nobody else on the team reads or changes it.
 */
import 'server-only';

import { NextResponse } from 'next/server';

import { KybKeyError } from './kyb-crypto';
import type { CheckDeps, CheckFailure } from './company-check';
import { liveCompanyCheck } from './company-check-deps';
import { enforceRateLimit, type RateLimitRule } from './rate-limit';
import { NO_STORE, walletSession } from './wallet-route';

export type OwnerRoute = { deps: CheckDeps; orgId: string; userId: string; email: string };

export async function companyOwnerRoute(request: Request, rule?: RateLimitRule): Promise<{ route: OwnerRoute; response: null } | { route: null; response: Response }> {
  const gate = await walletSession(request);
  if (gate.response) return { route: null, response: gate.response };
  const { orgId, authority } = gate.session;
  const stop = (error: string, status: number, code: string) => ({ route: null, response: NextResponse.json({ error, code }, { status, headers: NO_STORE }) });
  if (authority.role !== 'OWNER') return stop('Only an owner can see or change the company check.', 403, 'owner_only');
  if (rule) {
    const limited = await enforceRateLimit({ rule, key: authority.userId, message: 'Too many requests. Try again shortly.' });
    if (limited) return { route: null, response: limited };
  }
  const deps = await liveCompanyCheck();
  if (!deps) return stop('The company check is not available right now.', 503, 'unavailable');
  const email = await emailOf(deps, authority.userId);
  return { route: { deps, orgId, userId: authority.userId, email }, response: null };
}

async function emailOf(deps: CheckDeps, userId: string): Promise<string> {
  const { users } = await import('@/lib/db/schema');
  const { eq } = await import('drizzle-orm');
  const [row] = await deps.db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  return row?.email ?? '';
}

export function checkFailure(failure: CheckFailure): Response {
  return NextResponse.json({ error: failure.error, code: failure.code, ...(failure.fields ? { fields: failure.fields } : {}) }, { status: failure.status, headers: NO_STORE });
}

/** Runs a handler; a missing key or a database fault is one plain sentence, and no value it held is logged. */
export async function guarded(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    console.error('[company-check] request failed', { reason: error instanceof Error ? error.name : 'unknown' });
    const missingKey = error instanceof KybKeyError;
    return NextResponse.json(
      { error: missingKey ? 'Company documents cannot be stored right now. Contact support.' : 'Something went wrong on our side. Nothing was changed. Try again.' },
      { status: missingKey ? 503 : 500, headers: NO_STORE },
    );
  }
}
