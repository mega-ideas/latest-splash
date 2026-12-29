/**
 * Taking a person off a team must never lock the business wallet (Sky, 29 Dec 2026).
 *
 * The wallet is signed by the passkeys that were put in it, and a request is
 * signed on the site by somebody who is still in the business. With two owners
 * both must sign, so removing one of them before the signers are changed leaves
 * a wallet nobody can use, and Splashz holds no key to open it. The three ways
 * off a team (an owner removes a person, an owner approves a request to leave,
 * Splashz staff take a person out) all ask here first.
 *
 *   The wallet      the newest one the business registered or confirmed. The
 *                   people who can sign are those still in the business, with
 *                   any role (a Viewer who holds a key still signs), whose
 *                   passkey today is the key the wallet holds, and who have not
 *                   reported that key lost.
 *   An old wallet   after a change of signers its USDC is moved by the OLD
 *                   signers. While it holds money, its signers are needed too.
 *                   Less than one USDC is not counted: anyone can send a cent
 *                   there, and a cent must not keep a person on the team.
 *   Backup keys     are not counted. They never pay (lib/wallet/key-plan.ts).
 *
 * Only a removal that takes the wallet from "can be signed" to "cannot" is
 * refused. One that is locked already is not made worse. Changing a role is
 * never refused here: the person still signs, so an owner can always limit
 * somebody at once by making them a Viewer.
 */
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm';

import { memberships, passkeyCredentials, walletSigningRequests, walletSigningSigners } from '../db/schema.ts';
import { keyReportedLost } from './key-reported-lost.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export const WALLET_LOCK_SENTENCE = 'The business wallet still needs this person’s signature. If they leave now, no money can leave the wallet. Add another owner, then finish Change who signs on the Wallet page, and try again. To limit them today, change their role to Viewer.';
export const OLD_WALLET_LOCK_SENTENCE = 'Your old wallet still holds money, and moving it needs this person’s signature. Sign the move on the Wallet page first, then try again.';
export const OLD_WALLET_UNREAD_SENTENCE = 'Your old wallet needs this person’s signature, and we could not check whether it still holds money. Nothing was changed. Try again in a moment.';

/** An old wallet with less than this (1 USDC) keeps nobody on the team. */
export const OLD_WALLET_MIN_MINOR = 1_000_000n;

export type WalletLock = { code: 'locks_wallet' | 'locks_old_wallet' | 'old_wallet_unread'; error: string };
/** The USDC an address holds, in minor units. Throws when the chain cannot be read. */
export type ReadWalletUsdc = (address: string) => Promise<bigint>;

/** Whether a wallet's stored key (its scheme byte in front) is this saved passkey (the 33 bytes alone). */
export function isWalletKey(walletKey: string, passkey: string): boolean {
  try {
    return toBase64(fromBase64(walletKey).slice(1)) === passkey;
  } catch {
    return false;
  }
}

type Setup = { address: string; threshold: number; signers: Array<{ userId: string; publicKey: string; weight: number }> };

/** Every wallet the business has had, the one in use first. */
async function walletsOf(db: DrizzleDb, orgId: string): Promise<Setup[]> {
  const requests = await db
    .select({ id: walletSigningRequests.id, address: walletSigningRequests.senderAddress, threshold: walletSigningRequests.threshold })
    .from(walletSigningRequests)
    .where(and(eq(walletSigningRequests.orgId, orgId), eq(walletSigningRequests.status, 'executed'), inArray(walletSigningRequests.purpose, ['register_wallet', 'confirm_wallet_rotation'])))
    .orderBy(desc(walletSigningRequests.createdAt));
  if (requests.length === 0) return [];
  const rows = await db
    .select({ requestId: walletSigningSigners.requestId, userId: walletSigningSigners.userId, publicKey: walletSigningSigners.publicKey, weight: walletSigningSigners.weight })
    .from(walletSigningSigners)
    .where(and(eq(walletSigningSigners.orgId, orgId), inArray(walletSigningSigners.requestId, requests.map((r) => r.id)), gt(walletSigningSigners.weight, 0)));
  const seen = new Set<string>();
  return requests
    .filter((r) => !seen.has(r.address) && Boolean(seen.add(r.address)))
    .map((r) => ({ address: r.address, threshold: r.threshold, signers: rows.filter((s) => s.requestId === r.id) }));
}

/** The wallets that can be signed for today and could not be without this person. */
async function walletsNeeding(db: DrizzleDb, orgId: string, userId: string): Promise<{ current: boolean; old: string[] }> {
  const wallets = await walletsOf(db, orgId);
  if (wallets.length === 0) return { current: false, old: [] };
  const keys = await db
    .select({ userId: memberships.userId, publicKey: passkeyCredentials.publicKey })
    .from(memberships)
    .innerJoin(passkeyCredentials, eq(passkeyCredentials.userId, memberships.userId))
    .where(and(eq(memberships.orgId, orgId), isNull(passkeyCredentials.revokedAt)));
  const needing: string[] = [];
  for (const w of wallets) {
    let all = 0;
    let without = 0;
    for (const s of w.signers) {
      if (!keys.some((k) => k.userId === s.userId && isWalletKey(s.publicKey, k.publicKey)) || (await keyReportedLost(db, s.userId, s.publicKey))) continue;
      all += s.weight;
      if (s.userId !== userId) without += s.weight;
    }
    if (all >= w.threshold && without < w.threshold) needing.push(w.address);
  }
  return { current: needing.includes(wallets[0].address), old: needing.filter((a) => a !== wallets[0].address) };
}

/**
 * What an old wallet says about this person leaving, read BEFORE the removal's
 * transaction so no lock is held while the chain answers. The chain is asked
 * only when an old wallet cannot be signed for without them.
 */
export async function oldWalletLock(db: DrizzleDb, orgId: string, userId: string, readUsdc?: ReadWalletUsdc): Promise<WalletLock | null> {
  const { old } = await walletsNeeding(db, orgId, userId);
  for (const address of old) {
    const held = readUsdc ? await readUsdc(address).catch(() => null) : null;
    if (held === null) return { code: 'old_wallet_unread', error: OLD_WALLET_UNREAD_SENTENCE };
    if (held >= OLD_WALLET_MIN_MINOR) return { code: 'locks_old_wallet', error: OLD_WALLET_LOCK_SENTENCE };
  }
  return null;
}

/** Whether the wallet in use could not be signed for without this person. Read inside the removal's transaction, after the owners are locked. */
export async function walletLock(tx: DrizzleDb, orgId: string, userId: string): Promise<WalletLock | null> {
  return (await walletsNeeding(tx, orgId, userId)).current ? { code: 'locks_wallet', error: WALLET_LOCK_SENTENCE } : null;
}

/** The live balance, in coins and in the address balance. */
export async function liveWalletUsdc(address: string): Promise<bigint> {
  const [{ suiClient }, { walletUsdcType }] = await Promise.all([import('@/lib/sui'), import('@/lib/server/wallet-deps')]);
  const { balance } = await suiClient.core.getBalance({ owner: address, coinType: walletUsdcType() });
  return BigInt(balance.coinBalance) + BigInt(balance.addressBalance);
}
