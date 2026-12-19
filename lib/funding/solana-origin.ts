/**
 * Who paid a token to an address in one Solana transaction. No I/O, and no
 * Solana package: the caller fetches the transaction from a Solana RPC node
 * (`getTransaction`, encoding `jsonParsed`, commitment `finalized`) and hands
 * the result in.
 *
 * A token transfer on Solana moves between token accounts, and one can be
 * made by several kinds of instruction, some of them inside another
 * program's call. So the instructions are not read. The node's own record of
 * every token account's balance before and after the transaction is: who
 * holds less of the token afterwards paid, and who holds more received.
 * Each record names the account's owner, which is the wallet.
 *
 * `null` from the node at commitment `finalized` means "not final yet" (or no
 * such transaction), never "failed".
 */

/** USDC and USDT on Solana mainnet: the mints NEAR Intents' own token list names (GET /v0/tokens, 2026-12-19). */
export const SOLANA_MINTS = {
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
} as const;

export type SolanaPaymentReading =
  /** The node has no finalized transaction by that signature yet. Ask again. */
  | { state: 'not_final' }
  /** Final, and it failed: nothing moved. */
  | { state: 'failed' }
  /** Final and successful. `received` is what the recipient gained; `payers` every wallet that holds less of the token than before. */
  | { state: 'success'; received: bigint; payers: Array<{ owner: string; amount: bigint }> };

type Balance = { accountIndex?: unknown; mint?: unknown; owner?: unknown; uiTokenAmount?: { amount?: unknown } };

function amountOf(b: Balance): bigint | null {
  const a = b.uiTokenAmount?.amount;
  return typeof a === 'string' && /^\d{1,30}$/.test(a) ? BigInt(a) : null;
}

/**
 * What `recipient` received of `mint` in this transaction, and from whom.
 * `recipient` is a wallet (the owner of the token account credited) or the
 * token account itself.
 */
export function readSplPayment(tx: unknown, mint: string, recipient: string): SolanaPaymentReading {
  if (!tx || typeof tx !== 'object') return { state: 'not_final' };
  const t = tx as { meta?: { err?: unknown; preTokenBalances?: unknown; postTokenBalances?: unknown } | null; transaction?: { message?: { accountKeys?: unknown } } };
  if (!t.meta || typeof t.meta !== 'object') return { state: 'not_final' };
  if (t.meta.err !== null && t.meta.err !== undefined) return { state: 'failed' };
  const keys = Array.isArray(t.transaction?.message?.accountKeys) ? t.transaction.message.accountKeys : [];
  const keyAt = (i: number): string | null => {
    const k = keys[i] as unknown;
    if (typeof k === 'string') return k;
    const p = (k as { pubkey?: unknown } | undefined)?.pubkey;
    return typeof p === 'string' ? p : null;
  };
  // Per token account of this mint: balance before, balance after, owner.
  const accounts = new Map<number, { before: bigint; after: bigint; owner: string | null }>();
  const take = (list: unknown, side: 'before' | 'after') => {
    if (!Array.isArray(list)) return;
    for (const entry of list as Balance[]) {
      if (!entry || entry.mint !== mint || typeof entry.accountIndex !== 'number') continue;
      const amount = amountOf(entry);
      if (amount === null) continue;
      const row = accounts.get(entry.accountIndex) ?? { before: 0n, after: 0n, owner: null };
      row[side] = amount;
      if (typeof entry.owner === 'string') row.owner = entry.owner;
      accounts.set(entry.accountIndex, row);
    }
  };
  take(t.meta.preTokenBalances, 'before');
  take(t.meta.postTokenBalances, 'after');
  let received = 0n;
  const paid = new Map<string, bigint>();
  for (const [index, row] of accounts) {
    const delta = row.after - row.before;
    if (delta === 0n) continue;
    const isRecipient = row.owner === recipient || keyAt(index) === recipient;
    if (isRecipient) {
      received += delta;
      continue;
    }
    if (delta < 0n) {
      // A token account whose owner the node did not name cannot be anyone's proven wallet.
      const owner = row.owner ?? `account:${keyAt(index) ?? index}`;
      paid.set(owner, (paid.get(owner) ?? 0n) - delta);
    }
  }
  return { state: 'success', received, payers: [...paid].map(([owner, amount]) => ({ owner, amount })) };
}
