import { and, desc, eq } from 'drizzle-orm';
import type { PgDatabase } from 'drizzle-orm/pg-core';

import { memberships, organizations, users } from '../db/schema.ts';
import type * as schemaModule from '../db/schema.ts';
import { GrantRefusedError, grantMembership } from '../auth/authority.ts';
import type { AccountRow, MembershipRole } from '../membership-roles.ts';
import { releaseUnusedOwnWorkspace } from './own-workspace.ts';
import { oldWalletLock, walletLock, type ReadWalletUsdc, type WalletLock } from './wallet-lock.ts';

/**
 * Reading and writing memberships for the staff console.
 *
 * Phase 3 removed every implicit grant: signup creates a user with no
 * membership, and `resolveAuthorityForSession` fails closed for anyone without
 * one. That is correct, and it left a real gap — `grantMembership()` existed
 * with no caller, so the only way to give a new account access was to open a
 * SQL client. A control nobody can operate gets worked around.
 *
 * This is the operator surface for it. It does not introduce a second grant
 * path: it calls the same `grantMembership` the tests assert against, so there
 * is still exactly one function that can create a membership.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DrizzleDb = PgDatabase<any, typeof schemaModule, any>;

/**
 * Roles, their meanings and the row shape live in `lib/membership-roles.ts`,
 * which imports nothing. They are re-exported here so a caller that already
 * has this module does not need a second import — but the console imports
 * them from the pure module, because this one reaches `pg`.
 */
export {
  MEMBERSHIP_ROLES,
  ROLE_MEANING,
  APPROVING_ROLES,
  isMembershipRole,
  canApprove,
} from '../membership-roles.ts';
export type { MembershipRole, AccountRow } from '../membership-roles.ts';

/**
 * Every account and its membership, newest first.
 *
 * A left join, not an inner one: accounts WITHOUT a membership are the ones an
 * operator is here to act on, and an inner join would hide exactly those.
 */
export async function listAccounts(db: DrizzleDb, limit = 200): Promise<AccountRow[]> {
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      name: users.name,
      createdAt: users.createdAt,
      passwordHash: users.passwordHash,
      emailVerifiedAt: users.emailVerifiedAt,
      orgId: memberships.orgId,
      role: memberships.role,
      grantedBy: memberships.grantedBy,
      grantedAt: memberships.createdAt,
    })
    .from(users)
    .leftJoin(memberships, eq(memberships.userId, users.id))
    .orderBy(desc(users.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    userId: row.userId,
    email: row.email,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
    // Never the hash itself — only whether one exists.
    hasPassword: Boolean(row.passwordHash),
    emailVerified: Boolean(row.emailVerifiedAt),
    membership:
      row.orgId && row.role
        ? {
            orgId: row.orgId,
            role: row.role as MembershipRole,
            grantedBy: row.grantedBy,
            // The left join makes every membership column nullable to the
            // type system even though a row with an orgId always has one.
            grantedAt: (row.grantedAt ?? row.createdAt).toISOString(),
          }
        : null,
  }));
}

export async function listOrganizations(db: DrizzleDb): Promise<Array<{ id: string; name: string }>> {
  return db.select({ id: organizations.id, name: organizations.name }).from(organizations).orderBy(organizations.id);
}

export class MembershipAdminError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = 'MembershipAdminError';
    this.code = code;
  }
}

/**
 * Grant a role to an existing account.
 *
 * The account must already exist. This deliberately cannot create one: an
 * operator typing an email into a grant form and having a user appear is how a
 * typo becomes a real account with real authority, and there would be no
 * password on it either way.
 */
export async function grantRole(
  db: DrizzleDb,
  input: { email: string; orgId: string; role: MembershipRole; grantedBy: string },
): Promise<void> {
  const email = input.email.trim().toLowerCase();

  const existing = await db
    .select({ id: users.id, emailVerifiedAt: users.emailVerifiedAt })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  if (existing.length === 0) {
    throw new MembershipAdminError(
      `no account exists for ${email}. They must sign up before they can be granted access.`,
      'no_account',
    );
  }
  if (!existing[0].emailVerifiedAt) {
    // X5. An account nobody has proven is not evidence of who holds it: an
    // attacker who registered this address first would receive the grant.
    throw new MembershipAdminError(
      `${email} has not verified their email address. Ask them to open the verification link (they can request a new one from the sign-in page) before granting access.`,
      'unverified_email',
    );
  }

  // Their own workspace from sign-up, if nothing was done in it, gives way to the team staff add them to.
  await releaseUnusedOwnWorkspace(db as never, existing[0].id);

  const current = await db
    .select({ orgId: memberships.orgId })
    .from(memberships)
    .where(eq(memberships.userId, existing[0].id))
    .limit(1);
  if (current.length > 0) {
    throw new MembershipAdminError(
      `${email} already has a membership. Revoke it before granting a different one.`,
      'already_member',
    );
  }

  // The same function the fail-closed tests assert against. One grant path.
  // It re-checks verification itself; a refusal from it is surfaced in the
  // console's own vocabulary rather than leaking as a 500.
  let granted: { created: boolean; userId: string };
  try {
    granted = await grantMembership(db, {
      email,
      orgId: input.orgId,
      role: input.role,
      grantedBy: input.grantedBy,
    });
  } catch (error) {
    if (error instanceof GrantRefusedError) throw new MembershipAdminError(error.message, error.code);
    throw error;
  }
  // On the business's own trail, under the operator's name: the owners see that Splash support added someone.
  if (granted.created) {
    const { recordAuthorityEvent } = await import('./wallet-authority.ts');
    const by = input.grantedBy.startsWith('operator:') ? input.grantedBy : `operator:${input.grantedBy}`;
    await recordAuthorityEvent(db as never, { orgId: input.orgId, actorUserId: by, action: 'member_added', subjectUserId: granted.userId, detail: { role: input.role } });
  }
}

/**
 * Remove a membership.
 *
 * A hard delete, unlike a revoked passkey. A membership is current authority,
 * not evidence: an approval that already happened is anchored with the
 * approver's address and its own record, and it does not depend on this row
 * still existing. Leaving a tombstone here would mean a revoked member still
 * appears in the org's member list.
 *
 * Removing a membership offboards the member from the business wallet's
 * authority (lib/server/wallet-authority.ts offboardMember): an appointment
 * as person in charge is revoked, their usable migration sign-offs are
 * voided, and their passkey addresses are recorded so a spending rule they
 * still hold on chain shows as orphaned until the owners take it back. A
 * role change is a removal and a new grant, so it offboards too. `by` is who
 * removed it, for the audit trail (`operator:<email>` from the console).
 */
export async function revokeRole(
  db: DrizzleDb,
  input: { email: string; by?: string; now?: () => Date; readUsdc?: ReadWalletUsdc },
): Promise<{ offboarded: Array<{ orgId: string; addresses: string[] }> }> {
  const email = input.email.trim().toLowerCase();
  const rows = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (rows.length === 0) throw new MembershipAdminError(`no account exists for ${email}`, 'no_account');
  const userId = rows[0].id;
  const { offboardMember, passkeyAddressesOf } = await import('./wallet-authority.ts');
  // A removal here must not lock a customer's wallet either (lib/server/wallet-lock.ts). An old wallet's balance is read before the transaction.
  const memberOf = await db.select({ orgId: memberships.orgId }).from(memberships).where(eq(memberships.userId, userId));
  const oldWallets = new Map<string, WalletLock | null>();
  for (const m of memberOf) oldWallets.set(m.orgId, await oldWalletLock(db as never, m.orgId, userId, input.readUsdc));

  // One transaction: the removal and the offboarding are kept together or not at all, and a business never loses its last owner.
  return db.transaction(async (txn) => {
    const tx = txn as unknown as DrizzleDb;
    const held = await tx.select({ orgId: memberships.orgId, role: memberships.role }).from(memberships).where(eq(memberships.userId, userId));
    for (const m of held) {
      // Lock the business's owners, as the team change does, so a removal here and an owner's change there cannot both leave none.
      const owners = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.orgId, m.orgId), eq(memberships.role, 'admin')))
        .orderBy(memberships.id)
        .for('update');
      if (m.role === 'admin' && !owners.some((o) => o.userId !== userId)) {
        throw new MembershipAdminError(
          `${email} is the only owner of ${m.orgId}. Make someone else an owner first, then remove this person.`,
          'last_owner',
        );
      }
      const lock = (await walletLock(tx as never, m.orgId, userId)) ?? oldWallets.get(m.orgId);
      if (lock) throw new MembershipAdminError(`${email} was not removed. ${lock.error}`, lock.code);
    }
    await tx.delete(memberships).where(eq(memberships.userId, userId));
    const addresses = await passkeyAddressesOf(tx as never, userId);
    const offboarded: Array<{ orgId: string; addresses: string[] }> = [];
    for (const m of held) {
      const done = await offboardMember(tx as never, { orgId: m.orgId, userId, by: input.by ?? 'operator:unknown', addresses, now: input.now });
      offboarded.push({ orgId: m.orgId, addresses: done.addresses });
    }
    return { offboarded };
  });
}
