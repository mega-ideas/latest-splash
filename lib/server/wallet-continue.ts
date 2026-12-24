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

import { continueWalletSteps, type WalletContext } from '@/lib/server/business-wallet';
import { stalledWalletStep } from '@/lib/wallet/wallet-steps';
import type { SigningFailure } from '@/lib/server/wallet-signing';
import type { DrizzleDb } from '@/lib/server/wallet-signing-store';
import { listSigningRequests } from '@/lib/server/wallet-signing-store';

export { stalledWalletStep } from '@/lib/wallet/wallet-steps';

const NOTHING: SigningFailure = { ok: false, status: 409, code: 'nothing_to_continue', error: 'Your wallet setup is not waiting on a missing step, so there is nothing to continue.' };

/** The org's last executed wallet step whose follow-up is missing, by purpose, or null. */
export async function stalledStepOf(db: DrizzleDb, orgId: string): Promise<{ id: string; purpose: string; next: string } | null> {
  const stalled = stalledWalletStep(await listSigningRequests(db, orgId));
  return stalled ? { id: stalled.request.id, purpose: stalled.request.purpose, next: stalled.next } : null;
}

/** Open the missing follow-up of the org's last executed wallet step. Refused when none is missing. */
export async function resumeWalletSteps(ctx: WalletContext, db: DrizzleDb, orgId: string) {
  const stalled = stalledWalletStep(await listSigningRequests(db, orgId));
  if (!stalled) return NOTHING;
  return (await continueWalletSteps(ctx, stalled.request)) ?? NOTHING;
}
