/**
 * What both ways money leaves for a wallet of the business's own have in
 * common (saved wallets, 0106): a withdrawal to a saved wallet
 * (own-wallet-withdrawals.ts) and a held deposit going back to where it came
 * from (deposit-returns.ts).
 *
 * The same questions are asked when the request is opened and again before
 * every signature, because hours can pass between the two.
 */
import { normalizeSuiAddress } from '@mysten/sui/utils';

import type { KytProvider } from '../compliance/kyt.ts';
import type { LimitValues } from '../limits/rules.ts';
import type { WalletTxDescription } from '../wallet/wallet-tx-describe.ts';
import type { WalletContext } from './business-wallet.ts';
import { recipientScreeningGate, screenRecipient } from './kyt-screenings.ts';
import { signingRequestFor, type DrizzleDb, type SigningPurpose, type StoredRequest } from './wallet-signing-store.ts';

export type OutRefusal = { ok: false; status: number; code: string; error: string } & Record<string, unknown>;
export type SignRefusal = { code: string; error: string };

export const refuseOut = (status: number, code: string, error: string, extra: Record<string, unknown> = {}): OutRefusal => ({ ok: false, status, code, error, ...extra });

export type TransferOutDeps = {
  db: DrizzleDb;
  orgId: string;
  now: () => Date;
  ctx: WalletContext;
  kyt: KytProvider;
  maxAgeMs?: number;
  /** The company check (lib/server/company-gate.ts companyMayMoveMoney). */
  company: () => Promise<{ ok: true } | { ok: false; reason: string }>;
  limits: () => Promise<LimitValues>;
  /** Addresses Splashz controls: no business sends its money there this way. */
  splashAddresses: readonly string[];
};

/**
 * May this business send money at all: its company check stands, and nobody
 * stopped its account (0107). The account contract refuses a payment from a
 * stopped account by itself; a plain transfer never touches that contract, so
 * the stop is read here instead. A stop that cannot be read counts as one.
 */
export async function companyProblem(deps: TransferOutDeps): Promise<OutRefusal | null> {
  const verdict = await deps.company();
  if (!verdict.ok) return refuseOut(403, 'kyb_not_active', verdict.reason);
  const account = await deps.ctx.readAccount().catch(() => null);
  if (!account || account.frozen === undefined) return refuseOut(503, 'account_unreadable', 'Your business account could not be read, so nothing is sent. Try again shortly.');
  if (account.adminFrozen) return refuseOut(409, 'held_by_splashz', 'Splashz stopped this account, so nothing can be sent from it. Contact support.');
  if (account.frozen) return refuseOut(409, 'account_stopped', 'An owner stopped the business account, so nothing can be sent from it. Your owners lift the stop first.');
  return null;
}

/** Ask the screening provider about this address now, keep the answer, and let only a clear one through. */
export async function screenNow(deps: TransferOutDeps, address: string, requestedBy: string): Promise<OutRefusal | null> {
  try {
    const asked = await screenRecipient({ db: deps.db, kyt: deps.kyt, orgId: deps.orgId, now: deps.now }, { kind: 'wallet_recipient', chain: 'SUI', address, requestedBy });
    if (!asked.ok) return refuseOut(409, asked.code, 'This address cannot be screened, so nothing is sent to it.');
  } catch {
    return refuseOut(503, 'screening_unavailable', 'Screening did not answer, so nothing was made. Try again shortly.');
  }
  return screenedClear(deps, address, requestedBy);
}

/** The newest answer on file must be clear and fresh; an old one is asked again. */
export async function screenedClear(deps: TransferOutDeps, address: string, requestedBy: string): Promise<OutRefusal | null> {
  const refused = await recipientScreeningGate({ db: deps.db, orgId: deps.orgId, now: deps.now(), kyt: deps.kyt, ...(deps.maxAgeMs ? { maxAgeMs: deps.maxAgeMs } : {}), requestedBy }, address);
  if (!refused) return null;
  if (refused.code === 'recipient_blocked') return refuseOut(403, 'address_blocked', 'Screening refused this address, so nothing can be sent to it.');
  if (refused.code === 'recipient_in_review') return refuseOut(409, 'address_in_review', 'Screening asked for a closer look at this address. A person checks it before anything is sent to it.');
  return refuseOut(409, 'address_not_screened', 'Screening gave no clear answer for this address yet, so nothing is sent to it. Try again shortly.');
}

/** What the request's own bytes send, and to whom: the one transfer that is not back to the wallet itself. */
export function sentBy(request: Pick<StoredRequest, 'summary' | 'senderAddress'>): { recipient: string; amountMinor: bigint } | null {
  const d = (request.summary as { description?: WalletTxDescription } | null)?.description;
  const out = (d?.actions ?? []).flatMap((a) => (a.type === 'send_funds' && normalizeSuiAddress(a.recipient) !== normalizeSuiAddress(request.senderAddress) ? [a] : []));
  if (out.length !== 1 || out[0].amountMinor === null) return null;
  return { recipient: normalizeSuiAddress(out[0].recipient), amountMinor: BigInt(out[0].amountMinor) };
}

/** Another request for the very same thing already went to the network: signing this one would send it twice. */
export async function alreadySent(db: DrizzleDb, request: Pick<StoredRequest, 'id' | 'orgId' | 'purpose' | 'dedupeKey'>): Promise<SignRefusal | null> {
  const first = await signingRequestFor(db, request.orgId, request.purpose as SigningPurpose, request.dedupeKey);
  if (first && first.id !== request.id && ['executed', 'submitting', 'unknown'].includes(first.status)) {
    return { code: 'already_sent', error: 'This was already sent with another request, so it is not signed again.' };
  }
  return null;
}

/** The request must be signed by the wallet the business account names on chain now. */
export async function fromCurrentWallet(deps: TransferOutDeps, request: Pick<StoredRequest, 'senderAddress'>): Promise<SignRefusal | null> {
  let wallet: string | null;
  try {
    wallet = (await deps.ctx.readAccount()).wallet;
  } catch {
    return { code: 'account_unreadable', error: 'Your business account could not be read, so this is not signed. Try again shortly.' };
  }
  if (!wallet || normalizeSuiAddress(wallet) !== normalizeSuiAddress(request.senderAddress)) {
    return { code: 'wallet_changed', error: 'Your Splashz wallet changed since this was made, so it is not signed. Start again.' };
  }
  return null;
}

export const asSignRefusal = (r: OutRefusal): SignRefusal => ({ code: r.code, error: r.error });
