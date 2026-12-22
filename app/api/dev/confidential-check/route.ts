import { randomBytes } from 'node:crypto';

import { fromBase64 } from '@mysten/sui/utils';

import { resolveAuthorityForSession } from '@/lib/auth/authority';
import { findCredential, relyingPartyId } from '@/lib/auth/passkey';
import { confidentialCheckGet, confidentialCheckPost, type CheckDeps } from '@/lib/server/confidential-check';
import { requireCustomerRequest } from '@/lib/server/customer-auth';
import { NEAR_DEFAULT_RPC_URL } from '@/lib/server/funding-receiving';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The confidential check, developer only: 404 in production and to anyone
 * whose email is not in CONFIDENTIAL_CHECK_ALLOWED_EMAILS. The rules and the
 * calls to NEAR are in lib/server/confidential-check.ts.
 */
function depsFor(request: Request): CheckDeps {
  const env = process.env;
  const rpc = (env.NEAR_RPC_URL ?? '').trim();
  return {
    env,
    fetcher: fetch,
    now: () => new Date(),
    random: (n) => randomBytes(n),
    rpcUrl: /^https:\/\/[^\s]+$/.test(rpc) ? rpc : NEAR_DEFAULT_RPC_URL,
    async user() {
      const auth = await requireCustomerRequest(request);
      if (auth.response) return null;
      const authority = await resolveAuthorityForSession(auth.session);
      return { email: auth.session.email, userId: authority.userId };
    },
    async passkey(userId) {
      const { getDb } = await import('@/lib/db/client');
      const rpId = relyingPartyId(env);
      const credential = await findCredential(getDb() as never, { userId, rpId });
      return credential ? { publicKey: fromBase64(credential.publicKey), rpId } : null;
    },
  };
}

export function GET(request: Request) {
  return confidentialCheckGet(depsFor(request));
}

export function POST(request: Request) {
  return confidentialCheckPost(request, depsFor(request));
}
