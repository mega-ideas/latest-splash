import { isBackupSigner } from '@/lib/wallet/key-plan';
import { refuseMoneySignature } from '@/lib/server/company-gate';
import { readJsonBody } from '@/lib/server/http';
import { RATE_LIMITS, enforceRateLimit } from '@/lib/server/rate-limit';
import { asResponse, refusal, walletSigningRoute } from '@/lib/server/wallet-route';
import { submitPartialSignature } from '@/lib/server/wallet-signing';

export const dynamic = 'force-dynamic';

/**
 * One signer's partial signature over the request's exact bytes, with the
 * digest they reviewed. Checked against the stored bytes and the signer's own
 * key; at the threshold the server combines, simulates, sponsors and submits.
 *
 * `signer` names a backup key that signs on this computer, handed over by the
 * person who keeps it. Only an owner may bring one, the signature must be that
 * key's own, and it counts only where a lost key is being replaced
 * (lib/server/wallet-signing.ts mayCount).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await walletSigningRoute(request);
  if (gate.response) return gate.response;
  const limited = await enforceRateLimit({ rule: RATE_LIMITS.stablecoinSubmitUser, key: gate.route.authority.userId });
  if (limited) return limited;
  const { id } = await params;
  const unchecked = await refuseMoneySignature(gate.route.signing.db, gate.route.orgId, id);
  if (unchecked) return unchecked;
  const body = await readJsonBody(request);
  const { authority } = gate.route;
  const backup = typeof body.signer === 'string' && isBackupSigner(body.signer) ? body.signer : null;
  if (backup && authority.role !== 'OWNER') return refusal(403, 'Only an owner can sign with a backup key.');
  const result = await submitPartialSignature(gate.route.signing, {
    orgId: gate.route.orgId,
    userId: backup ?? authority.userId,
    viewer: authority.userId,
    id,
    signature: String(body.signature ?? ''),
    digest: String(body.digest ?? ''),
  });
  return asResponse(result, result.ok ? { request: result.request } : undefined);
}
