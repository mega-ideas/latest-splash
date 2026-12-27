/**
 * Saved wallets: the rules, with no I/O (lib/server/saved-wallets.ts runs them).
 *
 * A business adds money only from, and sends its own money out only to, wallets
 * it saved and proved it holds (a signature over Splashz's message).
 *
 *   money in    from the moment the wallet is proven.
 *   money out   Sui wallets only. One owner asks, another owner approves where
 *               the business has more than one, and it starts 24 hours after
 *               that, the same wait as a higher limit (lib/limits/rules.ts).
 *               Every owner is told, and any owner can stop it.
 *
 * So an account someone took over cannot send the money to a new wallet at
 * once: it needs an owner's passkey, a second owner where there is one, and a
 * day in which every owner has been told.
 */
import { LIMIT_NOTICE_MS } from '../limits/rules.ts';

/** How long after approval money may first be sent to a saved wallet. */
export const WITHDRAW_WAIT_MS = LIMIT_NOTICE_MS;

/** The least that can be sent to a saved wallet, and the least held deposit that can be sent back: 1 USDC. Below it, it is dust. */
export const OWN_WITHDRAWAL_MIN_MINOR = 1_000_000n;
export const RETURN_MIN_MINOR = 1_000_000n;

/** The networks money can be sent out to a saved wallet on. USDC on Sui is what is built. */
export const MONEY_OUT_CHAINS: readonly string[] = ['SUI'];

// ─── Look-alike addresses ───────────────────────────────────────────────────

/** How many characters at each end decide a look-alike. A screen shows more than this at each end. */
const ENDS = 3;

function ends(address: string): { shape: string; head: string; tail: string } {
  const hex = /^0x/i.test(address);
  const body = (hex ? address.slice(2) : address).toLowerCase();
  // A Tron address always starts with T, so its first letter says nothing.
  const from = !hex && address.startsWith('T') && address.length === 34 ? 1 : 0;
  return { shape: hex ? `hex${body.length}` : 'base58', head: body.slice(from, from + ENDS), tail: body.slice(-ENDS) };
}

/**
 * People check the first and last characters of an address, so a thief makes
 * one where those match and the middle does not. The known address this one
 * imitates, or null. The very same address is not a look-alike.
 */
export function lookAlikeOf<T extends { address: string }>(address: string, known: readonly T[]): T | null {
  const a = ends(address);
  const same = (x: string) => (a.shape === 'base58' ? x === address : x.toLowerCase() === address.toLowerCase());
  return known.find((k) => {
    if (same(k.address)) return false;
    const b = ends(k.address);
    return a.shape === b.shape && a.head === b.head && a.tail === b.tail;
  }) ?? null;
}

// ─── Money out: where a saved wallet stands ─────────────────────────────────

/**
 * unproven     the wallet has not signed yet
 * not_here     this network cannot receive money from Splashz
 * off          money in only
 * needs_owner  an owner asked; another owner approves
 * waiting      approved, and the 24 hours are running
 * ready        money can be sent to it
 */
export type MoneyOutState = 'unproven' | 'not_here' | 'off' | 'needs_owner' | 'waiting' | 'ready';

export type SavedWalletFacts = {
  kind: string;
  status: string;
  chain: string | null;
  canWithdraw: boolean;
  withdrawFrom: Date | null;
  withdrawRequestedBy: string | null;
};

export function moneyOutState(s: SavedWalletFacts, now: Date): MoneyOutState {
  if (s.kind !== 'wallet' || s.status !== 'verified') return 'unproven';
  if (!MONEY_OUT_CHAINS.includes(s.chain ?? '')) return 'not_here';
  if (s.canWithdraw) return s.withdrawFrom && s.withdrawFrom.getTime() <= now.getTime() ? 'ready' : 'waiting';
  return s.withdrawRequestedBy ? 'needs_owner' : 'off';
}

/**
 * What one owner's press does for money out. `owners` are the business's
 * owners now, so a request by someone who is no longer one counts for nothing.
 */
export function moneyOutStep(s: SavedWalletFacts, userId: string, owners: readonly string[]): 'ask' | 'approve' | 'already_asked' | 'already_on' {
  if (s.canWithdraw) return 'already_on';
  if (owners.length <= 1) return 'approve';
  const asker = s.withdrawRequestedBy && owners.includes(s.withdrawRequestedBy) ? s.withdrawRequestedBy : null;
  if (!asker) return 'ask';
  return asker === userId ? 'already_asked' : 'approve';
}

// ─── How a wallet was proven ────────────────────────────────────────────────

export type ProofKind = 'key' | 'multisig' | 'zklogin' | 'passkey' | 'personal_sign' | 'ed25519';

/** The kind of Sui signature, by its first byte (Sui's signature scheme flags). */
const SUI_FLAGS: Record<number, ProofKind> = { 0: 'key', 1: 'key', 2: 'key', 3: 'multisig', 5: 'zklogin', 6: 'passkey' };

export function proofKindOf(chain: string, firstByte: number | null): ProofKind | null {
  if (chain === 'SOLANA') return 'ed25519';
  if (chain === 'EVM' || chain === 'TRON') return 'personal_sign';
  return firstByte === null ? null : SUI_FLAGS[firstByte] ?? null;
}

/** Said when a wallet gives a signature Splashz cannot check: a contract wallet on Ethereum and chains like it, or on Tron. */
export const CONTRACT_WALLET_TEXT = 'Splashz cannot check a signature from this kind of wallet. A shared contract wallet such as Safe cannot be saved. Use a wallet one person signs with, such as MetaMask, or a Sui wallet.';

// ─── Sending held money back ────────────────────────────────────────────────

/** The holds that are a check by a person at Splashz. Until that is over the money stays where it is. */
const UNDER_REVIEW: readonly string[] = ['delivery_short', 'funds_review', 'screening_review', 'review_refused'];

export type HeldFacts = {
  status: string;
  asset: string;
  channel: string;
  originChain: string | null;
  originAddress: string | null;
  amountMinor: bigint;
  holdReasons: readonly string[];
};

/**
 * Why this deposit cannot be sent back by the owners, or null when it can.
 * Only plain USDC that came over Sui from an address the chain names. Money
 * from a blocked wallet is never sent back: only Splashz staff look at it.
 */
export function returnProblem(d: HeldFacts): { status: number; code: string; error: string } | null {
  const no = (code: string, error: string, status = 409) => ({ status, code, error });
  if (d.status === 'blocked') return no('blocked', 'Screening blocked this money. It is never sent back. Only Splashz staff look at it.', 403);
  if (d.status === 'returned') return no('already_returned', 'This money was already sent back.');
  if (d.status !== 'held') return no('not_held', 'This money is not on hold. You can use it.');
  if (d.asset !== 'USDC') return no('not_usdc', 'Only USDC can be sent back from here.');
  if (d.holdReasons.some((r) => UNDER_REVIEW.includes(r))) return no('under_review', 'A person at Splashz is checking this money. It stays where it is until that is done.');
  if (d.channel !== 'wallet' || d.originChain !== 'SUI' || !d.originAddress) return no('other_network', 'This money came over another network, so it cannot be sent back from here. Save and prove the wallet it came from to use it.');
  if (d.holdReasons.includes('mint_unattributable')) return no('sender_unknown', 'Who sent this cannot be told for certain, so it is not sent back. Contact support.');
  if (d.amountMinor < RETURN_MIN_MINOR) return no('amount_too_small', 'This is too small to send back.');
  return null;
}
