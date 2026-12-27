/**
 * Saved wallets: what the money-in code asks before it goes on.
 *
 *   savedWalletsOnly   is this business's rule on? Every business starts with
 *                      it on, and nothing in the product turns it off. A row
 *                      that cannot be read counts as on.
 *   savedWalletAt      the business's own row for an address, whatever its state
 *   needSavedWallet    that row when it is saved and proven, or why not
 *
 * Adding, proving, approving and removing them is lib/server/saved-wallets.ts.
 */
import { eq } from 'drizzle-orm';

import { organizations } from '../db/schema.ts';
import { isEvmOriginChain } from '../funding/near-origins.ts';
import { walletIdentity, type SourceChain } from '../funding/wallet-funding.ts';
import { FUNDING_CHAINS, type CctpPeerChain } from '../payments/cctp.ts';
import * as store from './wallet-funding-store.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

type Refusal = { ok: false; status: number; code: string; error: string };

export async function savedWalletsOnly(db: DrizzleDb, orgId: string): Promise<boolean> {
  const [org] = await db.select({ on: organizations.savedWalletsOnly }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
  return org?.on !== false;
}

/** Whose signature proves a wallet on this chain. One EVM wallet is the same wallet on every EVM chain. */
export function walletFamily(chain: string | null | undefined): SourceChain | null {
  const c = (chain ?? '').trim().toUpperCase();
  if (c === 'SUI' || c === 'TRON' || c === 'SOLANA' || c === 'EVM') return c;
  if (isEvmOriginChain(c)) return 'EVM';
  const format = FUNDING_CHAINS[c as CctpPeerChain]?.addressFormat;
  return format === 'EVM' ? 'EVM' : format === 'SOLANA' ? 'SOLANA' : null;
}

/** The business's row for this address, live or removed. Null when it never saved it, or it is not an address. */
export async function savedWalletAt(db: DrizzleDb, orgId: string, chain: string | null | undefined, address: string | null | undefined): Promise<store.SourceRow | null> {
  const family = walletFamily(chain);
  if (!family || !address) return null;
  let fingerprint: string;
  try {
    fingerprint = walletIdentity(family, address).fingerprint;
  } catch {
    return null;
  }
  return store.sourceByFingerprint(db, orgId, 'wallet', fingerprint);
}

/** Why a wallet cannot be used for money in, or null when it is saved and proven. */
export function savedWalletProblem(source: store.SourceRow | null): Refusal | null {
  if (!source || source.kind !== 'wallet' || source.status === 'revoked') {
    return { ok: false, status: 409, code: 'saved_wallet_required', error: 'Save this wallet first. Splashz only takes money from wallets you saved and proved are yours.' };
  }
  if (source.status === 'rejected') return { ok: false, status: 409, code: 'source_closed', error: 'That wallet was not accepted, so it cannot be used.' };
  if (source.status !== 'verified') return { ok: false, status: 409, code: 'wallet_not_proven', error: 'Prove this wallet first: sign the message with it under Saved wallets.' };
  return null;
}

/** The saved, proven wallet at this address, or the refusal to show. Only asks when the rule is on. */
export async function needSavedWallet(db: DrizzleDb, orgId: string, chain: string | null | undefined, address: string | null | undefined): Promise<{ ok: true; source: store.SourceRow | null } | Refusal> {
  const source = await savedWalletAt(db, orgId, chain, address);
  const problem = savedWalletProblem(source);
  if (problem && (await savedWalletsOnly(db, orgId))) return problem;
  return { ok: true, source: problem ? null : source };
}
