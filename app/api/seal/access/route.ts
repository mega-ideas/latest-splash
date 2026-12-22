import { NextResponse } from 'next/server';
import { z } from 'zod';

import { requireCustomerRequest } from '@/lib/server/customer-auth';
import { readJsonBody } from '@/lib/server/http';
import { RATE_LIMITS, clientIp, enforceRateLimit } from '@/lib/server/rate-limit';
import { sealAdapter } from '@/lib/server/seal';
import { businessMayOpen } from '@/lib/server/seal-access';
import { requireSessionAccount } from '@/lib/server/session-account';

const schema = z.object({ policyId: z.string().min(1), identity: z.string().min(1).optional() });

/** Whether the caller's own business may open a sealed file. Asking about anyone else is always answered no (lib/server/seal-access.ts). */
export async function POST(request: Request) {
  const auth = await requireCustomerRequest(request);
  if (auth.response) return auth.response;
  const accountCheck = await requireSessionAccount(auth.session);
  if (accountCheck.response) return accountCheck.response;

  // An access decision is a key-server round trip: bounded per network.
  const limited = await enforceRateLimit({ rule: RATE_LIMITS.sealAccessIp, key: clientIp(request) });
  if (limited) return limited;

  const parsed = schema.safeParse(await readJsonBody(request));
  if (!parsed.success) return NextResponse.json({ error: 'policyId is required' }, { status: 400 });
  return NextResponse.json({ granted: await businessMayOpen(sealAdapter, accountCheck.account.orgId, parsed.data) });
}
