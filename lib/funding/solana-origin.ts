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

/**
 * One native SOL payment. SOL has no token account, so the token balances
 * above do not show it: the instructions are read instead, and only the
 * plain case is taken. The transaction must have exactly one signer (which
 * pays its fee), and the SOL must reach `recipient` by the System Program's
 * own `transfer` instructions at the top level, each from that signer. SOL
 * passed on by another program (a smart wallet, an exchange's batch, a
 * transfer inside another program's call) names no one wallet, and the money
 * stays held. The node's balance record must agree with what the
 * instructions say arrived.
 */
export type SolTransferReading =
  | { state: 'not_final' }
  | { state: 'failed' }
  | { state: 'not_direct'; reason: string }
  | { state: 'success'; from: string; received: bigint };

export function readSolTransfer(tx: unknown, recipient: string): SolTransferReading {
  if (!tx || typeof tx !== 'object') return { state: 'not_final' };
  const t = tx as {
    meta?: { err?: unknown; preBalances?: unknown; postBalances?: unknown } | null;
    transaction?: { message?: { accountKeys?: unknown; instructions?: unknown } };
  };
  if (!t.meta || typeof t.meta !== 'object') return { state: 'not_final' };
  if (t.meta.err !== null && t.meta.err !== undefined) return { state: 'failed' };
  const keys = Array.isArray(t.transaction?.message?.accountKeys) ? (t.transaction.message.accountKeys as unknown[]) : [];
  const parsedKeys = keys.map((k) => (k && typeof k === 'object' ? (k as { pubkey?: unknown; signer?: unknown }) : null));
  if (parsedKeys.length === 0 || parsedKeys.some((k) => !k || typeof k.pubkey !== 'string' || typeof k.signer !== 'boolean')) {
    return { state: 'not_direct', reason: 'The Solana node did not say who signed that transaction.' };
  }
  const signers = parsedKeys.filter((k) => k!.signer === true).map((k) => k!.pubkey as string);
  if (signers.length !== 1) return { state: 'not_direct', reason: 'More than one key signed that Solana transaction, so it names no one wallet.' };
  const [signer] = signers;
  let received = 0n;
  for (const raw of Array.isArray(t.transaction?.message?.instructions) ? (t.transaction.message.instructions as unknown[]) : []) {
    const ix = raw as { program?: unknown; parsed?: { type?: unknown; info?: { source?: unknown; destination?: unknown; lamports?: unknown } } } | null;
    if (!ix || ix.program !== 'system' || ix.parsed?.type !== 'transfer') continue;
    const info = ix.parsed.info;
    if (!info || info.destination !== recipient) continue;
    if (info.source !== signer) return { state: 'not_direct', reason: 'SOL reached this top-up’s address from an account that did not sign.' };
    const l = info.lamports;
    const lamports = typeof l === 'number' && Number.isSafeInteger(l) ? BigInt(l) : typeof l === 'string' && /^\d{1,20}$/.test(l) ? BigInt(l) : null;
    if (lamports === null) return { state: 'not_direct', reason: 'The Solana node gave no amount for that transfer.' };
    received += lamports;
  }
  if (received <= 0n) return { state: 'not_direct', reason: 'That Solana transaction paid no SOL straight to this top-up’s address.' };
  const at = parsedKeys.findIndex((k) => k!.pubkey === recipient);
  const pre = Array.isArray(t.meta.preBalances) ? t.meta.preBalances[at] : undefined;
  const post = Array.isArray(t.meta.postBalances) ? t.meta.postBalances[at] : undefined;
  if (at < 0 || typeof pre !== 'number' || typeof post !== 'number' || BigInt(post) - BigInt(pre) < received) {
    return { state: 'not_direct', reason: 'The Solana node’s balances do not agree with that transfer.' };
  }
  return { state: 'success', from: signer, received };
}
