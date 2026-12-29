/**
 * "Continue setup": open again the wallet step that should have followed one
 * that executed (20 Dec 2026). When a step executes, `onExecuted` opens the
 * next one (`continueWalletSteps`); if that was refused (the sponsor was
 * down, the chain did not answer) the business sat between steps with nothing
 * to sign. lib/server/wallet-deps.ts now logs it; this lets an owner run it
 * again from the Wallet page.
 *
 * Nothing here decides who signs or what is signed. The step is built by
 * `continueWalletSteps` from the keys and weights the server stored on the
 * executed request (never from the page), every request still goes through
 * `openSigningRequest`'s checks and simulation, and its dedupe key refuses a
 * second open request. Running it twice opens at most one.
 */
import 'server-only';

import { continueWalletSteps, walletRegistration, type WalletContext, type WalletMembers } from '@/lib/server/business-wallet';
import { stalledWalletStep } from '@/lib/wallet/wallet-steps';
import type { SigningFailure } from '@/lib/server/wallet-signing';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';
import { listSigningRequests, type SigningPurpose } from '@/lib/server/wallet-signing-store';

export { stalledWalletStep } from '@/lib/wallet/wallet-steps';

/** The steps that make or change the wallet. Payments since are not looked at. */
const WALLET_STEPS: readonly SigningPurpose[] = ['nominate_wallet', 'register_wallet', 'rotate_wallet', 'confirm_wallet_rotation', 'cancel_wallet_rotation', 'rotation_transfer'];

const NOTHING: SigningFailure = { ok: false, status: 409, code: 'nothing_to_continue', error: 'Your wallet setup is not waiting on a missing step, so there is nothing to continue.' };

/** The org's last executed wallet step whose follow-up is missing, by purpose, or null. */
export async function stalledStepOf(db: DrizzleDb, orgId: string): Promise<{ id: string; purpose: string; next: string } | null> {
  const stalled = stalledWalletStep(await listSigningRequests(db, orgId, undefined, WALLET_STEPS));
  return stalled ? { id: stalled.request.id, purpose: stalled.request.purpose, next: stalled.next } : null;
}

/**
 * The missing step an owner is shown. After a change of signers the last step
 * is moving the old wallet's USDC, which is not asked for when the old wallet
 * is empty: that is finished, not missing. So it is only named while the old
 * wallet is seen to hold USDC (also when someone still pays the old address).
 */
export async function missingStepOf(ctx: Pick<WalletContext, 'readUsdc'>, db: DrizzleDb, orgId: string): Promise<{ purpose: string; next: string } | null> {
  const stalled = stalledWalletStep(await listSigningRequests(db, orgId, undefined, WALLET_STEPS));
  if (!stalled) return null;
  if (stalled.next === 'rotation_transfer') {
    const from = (stalled.request.nextStep as { from: WalletMembers }).from;
    const held = await ctx.readUsdc?.(walletRegistration(from).address).catch(() => null);
    if (!held || held.addressBalanceMinor + held.coinMinor <= 0n) return null;
  }
  return { purpose: stalled.request.purpose, next: stalled.next };
}

/** Open the missing follow-up of the org's last executed wallet step. Refused when none is missing. */
export async function resumeWalletSteps(ctx: WalletContext, db: DrizzleDb, orgId: string) {
  const stalled = stalledWalletStep(await listSigningRequests(db, orgId, undefined, WALLET_STEPS));
  if (!stalled) return NOTHING;
  return (await continueWalletSteps(ctx, stalled.request)) ?? NOTHING;
}
