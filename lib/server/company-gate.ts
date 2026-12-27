/**
 * The one check a money route makes about the company check: may this business
 * move money. Call it with the business id from the SESSION, never from the
 * request.
 *
 *   const refused = await refuseUnlessCompanyApproved(orgId);
 *   if (refused) return refused;
 *
 * With no check switched on (local development) it passes, except for a
 * business staff have paused. With it on, only an ACTIVE business passes, and a
 * business that cannot be read is treated as not checked.
 */
import { canMoveMoney, kybGateReason, type KybLifecycleState } from '../compliance/kyb-state.ts';
import { kybGateEnabled, readOrgKybState } from '../compliance/org-kyb.ts';
import { readSigningRequest, type DrizzleDb, type SigningPurpose } from './wallet-signing-store.ts';

export type CompanyVerdict = { ok: true } | { ok: false; state: KybLifecycleState; reason: string };

export async function companyMayMoveMoney(orgId: string): Promise<CompanyVerdict> {
  const on = kybGateEnabled();
  let state: KybLifecycleState;
  try {
    state = await readOrgKybState(orgId);
  } catch (error) {
    if (on) throw error;
    return { ok: true };
  }
  // A pause by staff holds whether or not the check is switched on.
  if (state !== 'SUSPENDED' && (!on || canMoveMoney(state))) return { ok: true };
  return { ok: false, state, reason: kybGateReason(state) };
}

/** Null when the business may move money, else the 403 to send. */
export async function refuseUnlessCompanyApproved(orgId: string): Promise<Response | null> {
  const verdict = await companyMayMoveMoney(orgId);
  if (verdict.ok) return null;
  return Response.json(
    { error: verdict.reason, code: 'kyb_not_active', kybState: verdict.state },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  );
}

/**
 * Signing requests that send or convert money. Opening the account, naming
 * wallets, rotating a key and changing spending rules (which includes taking
 * one back) stay open: none of them pays anybody.
 */
export const MONEY_PURPOSES: ReadonlySet<SigningPurpose> = new Set<SigningPurpose>([
  'wallet_payment', 'wallet_batch', 'migration_transfer', 'spend_approval', 'staff_rule_payment',
  'withdrawal', 'partner_test_deposit', 'partner_payout', 'held_conversion', 'near_bsc_payout',
  'own_wallet_withdrawal', 'deposit_return',
]);

/** A signature that would let money move is refused like the request that made it. */
export async function refuseMoneySignature(db: DrizzleDb, orgId: string, requestId: string): Promise<Response | null> {
  const request = await readSigningRequest(db, orgId, requestId);
  return request && MONEY_PURPOSES.has(request.purpose) ? refuseUnlessCompanyApproved(orgId) : null;
}
