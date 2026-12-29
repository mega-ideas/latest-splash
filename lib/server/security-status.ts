/**
 * The facts behind the security radar (lib/security/status.ts words them).
 *
 * Read for one person in one business, both from the session. Each time shown is one somebody recorded when a check ran:
 * the sanctions lists' own refresh rows, the contract watcher's last look, this wallet's last read. A row that is not
 * there is a check that has not run here, and is said as that. Nothing is written.
 *
 * The reads go one after another on purpose: the local dev database takes one connection.
 */
import { and, count, eq, gt, inArray, isNull, max, min, sql } from 'drizzle-orm';

import {
  fundingSources,
  governanceWatchState,
  lostKeyRequests,
  memberships,
  orgSettings,
  organizations,
  passkeyCredentials,
  sanctionsListRefreshes,
  spendRuleAlerts,
  users,
  walletBackupKeys,
  walletDepositSync,
  walletUnknownSends,
  walletWatch,
  walletIdentities,
} from '../db/schema.ts';
import type { SecurityFacts } from '../security/status.ts';
import { openResetsOfBusiness } from './code-resets.ts';
import { codesAvailable, codesOn } from './sign-in-codes.ts';
import { UNKNOWN_SHOWN_MS } from './wallet-watch.ts';
import type { DrizzleDb } from './wallet-signing-store.ts';

const iso = (at: Date | string | null | undefined): string | null => (at ? new Date(at).toISOString() : null);

export async function readSecurityFacts(
  db: DrizzleDb,
  input: { orgId: string; userId: string; owner: boolean; rpId: string; now?: Date; /** The contract here knows backup keys. */ backupKeys?: boolean },
): Promise<SecurityFacts> {
  const now = input.now ?? new Date();
  const { owner } = input;

  const [lists] = await db.select({ at: min(sanctionsListRefreshes.refreshedAt) }).from(sanctionsListRefreshes);
  const [contracts] = await db.select({ at: max(governanceWatchState.observedAt) }).from(governanceWatchState);
  const [deposits] = await db.select({ at: max(walletDepositSync.syncedAt) }).from(walletDepositSync).where(eq(walletDepositSync.orgId, input.orgId));
  const [org] = await db.select({ account: organizations.suiBusinessAccountId }).from(organizations).where(eq(organizations.id, input.orgId)).limit(1);
  const [signatures] = await db.select({ at: walletWatch.lookedAt }).from(walletWatch).where(eq(walletWatch.orgId, input.orgId)).limit(1);
  const [unknown] = await db.select({ n: count() }).from(walletUnknownSends).where(and(eq(walletUnknownSends.orgId, input.orgId), gt(walletUnknownSends.foundAt, new Date(now.getTime() - UNKNOWN_SHOWN_MS))));
  // The alerts are an owner's to read, as on the Spending rules tab.
  const [alerts] = owner
    ? await db.select({ n: count() }).from(spendRuleAlerts).where(and(eq(spendRuleAlerts.orgId, input.orgId), gt(spendRuleAlerts.activeUntil, now)))
    : [null];

  const [lost] = owner
    ? await db.select({ n: count() }).from(lostKeyRequests).where(and(eq(lostKeyRequests.orgId, input.orgId), inArray(lostKeyRequests.status, ['checking', 'approving', 'ready', 'changing'])))
    : [null];
  // One with somebody else is the step. A spare helps only a sole owner, and the keys card asks them for it.
  const [backups] = input.backupKeys
    ? await db.select({ n: count() }).from(walletBackupKeys).where(and(eq(walletBackupKeys.orgId, input.orgId), eq(walletBackupKeys.kind, 'holder'), isNull(walletBackupKeys.retiredAt)))
    : [null];

  const [passkey] = await db
    .select({ backup: passkeyCredentials.backup })
    .from(passkeyCredentials)
    .where(and(eq(passkeyCredentials.userId, input.userId), eq(passkeyCredentials.rpId, input.rpId), isNull(passkeyCredentials.revokedAt)))
    .limit(1);
  const [me] = await db.select({ password: sql<boolean>`${users.passwordHash} is not null` }).from(users).where(eq(users.id, input.userId)).limit(1);
  const identities = await db.select({ iss: walletIdentities.oauthIss }).from(walletIdentities).where(eq(walletIdentities.userId, input.userId));

  // Null where this site cannot keep a code app's secret: it is not offered then.
  const codes = codesAvailable() ? await codesOn(db, input.userId) : null;

  const [approvers] = await db.select({ n: count() }).from(memberships).where(and(eq(memberships.orgId, input.orgId), inArray(memberships.role, ['admin', 'checker'])));
  const [wallets] = await db
    .select({ n: count() })
    .from(fundingSources)
    .where(and(eq(fundingSources.orgId, input.orgId), eq(fundingSources.kind, 'wallet'), eq(fundingSources.status, 'verified'), isNull(fundingSources.revokedAt)));
  const [limits] = await db.select({ org: orgSettings.orgId }).from(orgSettings).where(eq(orgSettings.orgId, input.orgId)).limit(1);

  const isGoogle = (iss: string) => iss.includes('accounts.google.com');
  return {
    owner,
    now: now.toISOString(),
    watch: {
      sanctionsAt: iso(lists?.at),
      contractsAt: iso(contracts?.at),
      depositsAt: iso(deposits?.at),
      hasWallet: Boolean(org?.account?.trim()),
      signaturesAt: iso(signatures?.at),
      unknownSends: unknown?.n ?? 0,
      openAlerts: owner ? (alerts?.n ?? 0) : null,
      lostKeys: owner ? (lost?.n ?? 0) : null,
      codeResets: owner ? await openResetsOfBusiness(db, input.orgId, now) : null,
    },
    me: {
      passkey: { set: Boolean(passkey), backup: passkey?.backup ?? null },
      signIn: { password: Boolean(me?.password), google: identities.some((i) => isGoogle(i.iss)), microsoft: identities.some((i) => !isGoogle(i.iss)) },
      codes,
    },
    business: {
      approvers: approvers?.n ?? 0,
      savedWallets: wallets?.n ?? 0,
      limitsSet: Boolean(limits),
      // Opens with the contract that knows backup keys (business_account::add_backup_signer).
      backupKeys: input.backupKeys ? (backups?.n ?? 0) : null,
    },
  };
}
