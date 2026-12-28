/**
 * Whether the contract this deployment uses knows backup keys, for places that
 * must not read the chain on every request (the security radar loads with every
 * page). The answer belongs to the published package, not to one business, so it
 * is read from the first account asked about: a yes is kept for good, because an
 * upgrade never takes a field away, and a no is asked again after ten minutes.
 */
import 'server-only';

const ASK_AGAIN_MS = 10 * 60_000;
let known: { yes: boolean; at: number } | null = null;

export async function contractKnowsBackupKeys(accountId: string | null, now = Date.now()): Promise<boolean> {
  if (known && (known.yes || now - known.at < ASK_AGAIN_MS)) return known.yes;
  if (!accountId || !/^0x[0-9a-fA-F]{64}$/.test(accountId.trim())) return false;
  try {
    const { readBusinessAccount } = await import('@/lib/server/wallet-deps');
    const account = await readBusinessAccount(accountId.trim());
    known = { yes: account?.backupSigners !== undefined, at: now };
  } catch {
    // The chain did not answer. Say nothing about backup keys rather than ask for one that cannot be made.
    known = { yes: false, at: now };
  }
  return known.yes;
}
