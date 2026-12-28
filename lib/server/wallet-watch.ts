/**
 * The wallet watcher (Sky, 28 Dec 2026: "no unauthorized signature").
 *
 * A business wallet is signed for by its owners' passkeys, and those work on Splashz's own site only: they cannot be
 * opened in another wallet app or used by another website. So everything the wallet ever signs should be something its
 * owners approved here, and is on record before anybody is asked to sign it. This looks at what the wallet did sign and
 * matches the two. One with no match is the sign of a stolen session or a tampered page: every owner is told by email, the
 * radar turns red, and Splashz's own staff are alerted.
 *
 * It reads the chain and tells people. It blocks nothing, signs nothing and moves nothing. Each business is read alone,
 * and one that cannot be read is an error, never a clean result.
 */
import { and, eq, gt, inArray, isNull, or } from 'drizzle-orm';

import { resolveEmailTransport, type EmailMessage } from '../auth/email-transport.ts';
import { stablecoinOutflows, walletSigningRequests, walletUnknownSends, walletWatch } from '../db/schema.ts';
import { listBusinessesWithAccountsForStaff, listOrgOwners } from './near-threshold-store.ts';
import { sendOperatorAlert, type OperatorAlertSink } from './operator-alerts.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

export type WalletSend = { digest: string; timestampMs?: number | null };
export type WalletRead = { ok: true; wallet: string } | { ok: false; skip?: boolean; error: string };
export type WalletWatchResult =
  | { ok: true; businesses: number; matched: number; unknown: number; told: number; errors: Array<{ orgId: string; error: string }> }
  | { ok: false; reason: string };

/** How far back the first look at a business goes. */
export const WATCH_WINDOW_MS = 48 * 60 * 60 * 1000;
/** Every later look starts this long before the last finished one, however old that is: runs that were missed are caught up. */
export const LOOK_AGAIN_MS = 60 * 60 * 1000;
/** How long an unknown one keeps the radar red. */
export const UNKNOWN_SHOWN_MS = 30 * 24 * 60 * 60 * 1000;

/** Which of these the business has on record: what its owners were asked to sign, and what its wallet lane sent. */
async function onRecord(db: DrizzleDb, orgId: string, digests: string[]): Promise<Set<string>> {
  const asked = await db
    .select({ asked: walletSigningRequests.txDigest, done: walletSigningRequests.executedDigest })
    .from(walletSigningRequests)
    .where(and(eq(walletSigningRequests.orgId, orgId), or(inArray(walletSigningRequests.txDigest, digests), inArray(walletSigningRequests.executedDigest, digests))));
  const sent = await db.select({ digest: stablecoinOutflows.txDigest }).from(stablecoinOutflows).where(and(eq(stablecoinOutflows.orgId, orgId), inArray(stablecoinOutflows.txDigest, digests)));
  return new Set([...asked.flatMap((r) => [r.asked, r.done]), ...sent.map((r) => r.digest)].filter((d): d is string => Boolean(d)));
}

export function unknownSendEmail(to: string, digest: string, appUrl: string): EmailMessage {
  const link = `${appUrl.replace(/\/+$/, '')}/dashboard/settings/security`;
  return {
    to,
    subject: 'Your wallet signed something that Splashz has no record of',
    text: [
      'We match everything your business wallet signs with what your owners approved on Splashz. One does not match.',
      `Transaction: ${digest}`,
      'If you do not know it, open Security, stop the account, and write to support@splashz.xyz straight away.',
      link,
      'We will never ask for your passkey, your password or a code.',
    ].join('\n\n'),
    link,
  };
}

export async function runWalletWatch(deps: {
  db: DrizzleDb;
  readWallet: (orgId: string) => Promise<WalletRead>;
  /** What this address signed since then. Throws when it cannot be read. */
  readSends: (wallet: string, sinceMs: number) => Promise<WalletSend[]>;
  now?: number;
  orgs?: string[];
  appUrl?: string;
  sendEmail?: (message: EmailMessage) => Promise<unknown>;
  alert?: OperatorAlertSink;
}): Promise<WalletWatchResult> {
  const { db } = deps;
  const now = deps.now ?? Date.now();
  const appUrl = deps.appUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
  const sendEmail = deps.sendEmail ?? ((m: EmailMessage) => resolveEmailTransport().sendMessage(m));
  const alert = deps.alert ?? sendOperatorAlert;
  const result = { businesses: 0, matched: 0, unknown: 0, told: 0, errors: [] as Array<{ orgId: string; error: string }> };

  let orgs: string[];
  try {
    orgs = deps.orgs ?? (await listBusinessesWithAccountsForStaff(db));
  } catch (error) {
    return { ok: false, reason: `the list of businesses could not be read: ${error instanceof Error ? error.message : String(error)}` };
  }

  for (const orgId of orgs) {
    try {
      const read = await deps.readWallet(orgId);
      if (!read.ok) {
        if (!read.skip) result.errors.push({ orgId, error: read.error });
        continue;
      }
      result.businesses += 1;
      const [last] = await db.select({ wallet: walletWatch.wallet, at: walletWatch.lookedAt }).from(walletWatch).where(eq(walletWatch.orgId, orgId));
      const since = last?.wallet === read.wallet ? last.at.getTime() - LOOK_AGAIN_MS : now - WATCH_WINDOW_MS;
      const sends = await deps.readSends(read.wallet, since);
      if (sends.length > 0) {
        const known = await onRecord(db, orgId, sends.map((s) => s.digest));
        const unknown = sends.filter((s) => !known.has(s.digest));
        result.matched += sends.length - unknown.length;
        for (const send of unknown) {
          const [fresh] = await db
            .insert(walletUnknownSends)
            .values({ orgId, digest: send.digest, wallet: read.wallet, sentAt: send.timestampMs ? new Date(send.timestampMs) : null, foundAt: new Date(now) })
            .onConflictDoNothing()
            .returning({ digest: walletUnknownSends.digest });
          if (fresh) {
            result.unknown += 1;
            await alert({ kind: 'wallet_unknown_send', severity: 'critical', orgId, wallet: read.wallet, digest: send.digest });
          }
        }
      }
      // Told now, and again on the next run while nobody could be reached.
      const untold = await db.select({ digest: walletUnknownSends.digest }).from(walletUnknownSends).where(and(eq(walletUnknownSends.orgId, orgId), isNull(walletUnknownSends.toldAt), gt(walletUnknownSends.foundAt, new Date(now - UNKNOWN_SHOWN_MS))));
      if (untold.length > 0) {
        const owners = await listOrgOwners(db, orgId);
        for (const { digest } of untold) {
          const reached = (await Promise.allSettled(owners.map((o) => sendEmail(unknownSendEmail(o.email, digest, appUrl))))).filter((r) => r.status === 'fulfilled').length;
          if (reached === 0) {
            result.errors.push({ orgId, error: 'no owner could be told about an unknown payment' });
            continue;
          }
          result.told += reached;
          await db.update(walletUnknownSends).set({ toldAt: new Date(now) }).where(and(eq(walletUnknownSends.orgId, orgId), eq(walletUnknownSends.digest, digest)));
        }
      }
      // Written last: the time says a look was finished.
      await db.insert(walletWatch).values({ orgId, wallet: read.wallet, lookedAt: new Date(now) }).onConflictDoUpdate({ target: walletWatch.orgId, set: { wallet: read.wallet, lookedAt: new Date(now) } });
    } catch (error) {
      result.errors.push({ orgId, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { ok: true, ...result };
}
